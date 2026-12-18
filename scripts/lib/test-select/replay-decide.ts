// replay-decide.ts — the shadow decision of the failing capability of one replay row, on its head tree (spec 0325
// R11(b)). The delivered shadow runs on a tree where every opaque site is declared (R3, the guard), so an undeclared
// site of a historical tree is an artifact of the missing declaration, not a reason to select. Three stages, each on
// the head tree with the current library, opaque sites ignored; the first that selects a capability classifies it:
//   B0: no declaration at all. A selection by a non-declaration reason (fail-safe, definition, closure, unresolvable
//       import, no-entry glob) is `selected`: the delivered shadow selects it without any declaration.
//   B1: + the `reads` globs and `select.reads` of the current branch. A selection is `fixed by declaration`: a reads
//       glob or a select entry catches the failing step.
//   B2: + the `loads` edges of the current branch. A selection is `fixed by declaration`: a loads edge catches it.
// Nothing selects it: the caller needs a committed manual outcome.

import fs from "node:fs";
import path from "node:path";

import { globToRegExp } from "../glob-engine.ts";
import { readCapabilities, readReference } from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import { loadTaskfileTree } from "../taskfile-tree.ts";
import { definitionChanged } from "./base.ts";
import { decideShadow, type CapSpec, type Decision, type Reason } from "./decide.ts";
import { entriesOf } from "./entries.ts";
import { buildGraph, type FileFacts, type Graph } from "./graph.ts";
import { isFailSafePath } from "./machinery.ts";
import type { Verdict } from "./replay.ts";
import { scanSource } from "./scan.ts";

/** The reasons that select without a declaration (B0). */
const NON_DECLARATION: ReadonlySet<Reason> = new Set<Reason>([
  "fail-safe",
  "definition",
  "closure",
  "unresolvable",
  "no-entry",
]);

/** A failing family whose capability was split later: the head tree may hold the single one or the three. */
export const SPLIT_FAMILY: Readonly<Record<string, readonly string[]>> = {
  "golden-regen": ["golden-regen-base", "golden-regen-setup", "golden-regen-skills"],
};

const SOURCE = /\.(?:ts|mts|cts|js|mjs|cjs)$/;

/** What the current branch declares: its file-level `reads` and `loads`, and the `select.reads` of each capability. */
export interface CurrentDecls {
  files: readonly string[];
  reads: ReadonlyMap<string, readonly string[]>;
  loads: ReadonlyMap<string, readonly string[]>;
  /** The `select.reads` of each capability of the current branch; undefined when it carries no `select`. */
  select: ReadonlyMap<string, readonly string[] | undefined>;
}

const readText = (dir: string, file: string): string | undefined => {
  try {
    return fs.readFileSync(path.join(dir, file), "utf8");
  } catch {
    return undefined;
  }
};

/** The declarations of the current branch, read from its tree through the scanner of the shadow decision. */
export function currentDecls(
  files: readonly string[],
  read: (file: string) => string | undefined,
  select: ReadonlyMap<string, { reads: string[] } | undefined>,
): CurrentDecls {
  const reads = new Map<string, string[]>();
  const loads = new Map<string, string[]>();
  for (const f of files) {
    if (!SOURCE.test(f)) continue;
    const text = read(f);
    if (text === undefined) continue;
    try {
      const s = scanSource(text);
      if (s.reads.length > 0) reads.set(f, s.reads);
      if (s.loads.length > 0) loads.set(f, s.loads);
    } catch {
      // A malformed declaration is the guard's finding (check-test-select), not an overlay.
    }
  }
  const sel = new Map<string, readonly string[] | undefined>();
  for (const [id, rec] of select) sel.set(id, rec?.reads);
  return { files, reads, loads, select: sel };
}

/**
 * The graph with the current branch's declarations added: its file-level `reads` when `withReads`, its `loads` edges
 * when `withLoads`. Opaque sites are ignored in every stage (the delivered tree declares them all, R3).
 */
export function overlayGraph(
  raw: Graph,
  decl: CurrentDecls,
  opts: { withReads: boolean; withLoads: boolean },
): Graph {
  const memo = new Map<string, FileFacts>();
  const closures = new Map<string, ReadonlySet<string>>();
  const expand = (glob: string): string[] => {
    const re = globToRegExp(glob);
    return raw.files.filter((f) => re.test(f));
  };
  const facts = (file: string): FileFacts => {
    const hit = memo.get(file);
    if (hit !== undefined) return hit;
    const base = raw.facts(file);
    const edges = new Set(base.edges);
    if (opts.withLoads)
      for (const g of decl.loads.get(file) ?? []) for (const t of expand(g)) edges.add(t);
    const out: FileFacts = {
      edges,
      undeclared: [],
      unresolved: base.unresolved,
      reads: opts.withReads ? [...(decl.reads.get(file) ?? [])] : [],
    };
    memo.set(file, out);
    return out;
  };
  const closure = (entry: string): ReadonlySet<string> => {
    const hit = closures.get(entry);
    if (hit !== undefined) return hit;
    const seen = new Set<string>([entry]);
    const queue = [entry];
    for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
      for (const g of facts(f).edges) {
        if (!seen.has(g)) {
          seen.add(g);
          queue.push(g);
        }
      }
    }
    closures.set(entry, seen);
    return seen;
  };
  return { index: raw.index, files: raw.files, facts, closure };
}

export interface FamilyInput {
  /** The repository, for the base reads of definitionChanged (the main checkout). */
  repo: string;
  /** The base commit of the row (replay.ts baseOf). */
  base: string;
  /** The changed files base..head. */
  changed: readonly string[];
  /** The head tree, extracted, and its tracked files. */
  headDir: string;
  headFiles: readonly string[];
  /** The failing family as the row names it. */
  family: string;
  decl: CurrentDecls;
}

/** The capability ids a family stands for on a head tree, and the verdict of each. */
export interface FamilyVerdicts {
  ids: string[];
  verdicts: Map<string, Verdict>;
}

/** The verdict of each capability of a failing family on the head tree of a row. */
export function familyDecisions(input: FamilyInput): FamilyVerdicts {
  const read = (f: string): string | undefined => readText(input.headDir, f);
  const raw = buildGraph(input.headFiles, read);
  const doc = readReference(input.headDir).doc;
  const selects = readSelectFields(doc);
  const tree = loadTaskfileTree(input.headDir);
  const caps = readCapabilities(doc);
  const specs: CapSpec[] = caps.map((c) => {
    const pr = c.triggers
      .filter((t) => t.paths.length > 0)
      .findLast((t) => t.kind === "pull-request");
    return {
      id: c.id,
      entries: entriesOf(tree, c.id, input.headFiles),
      paths: pr?.paths ?? [],
      reads: selects.get(c.id)?.reads,
    };
  });
  // A family that is one capability on this head tree; otherwise its split members. The current select of a single
  // capability is the union of the members' selects.
  const single = specs.some((s) => s.id === input.family);
  const ids: string[] = single
    ? [input.family]
    : [...(SPLIT_FAMILY[input.family] ?? [input.family])];
  const family = specs.filter((s) => ids.includes(s.id));
  const currentReads = (id: string): readonly string[] | undefined => {
    if (!single) return input.decl.select.get(id);
    const members = SPLIT_FAMILY[input.family] ?? [];
    const union = members.flatMap((m) => input.decl.select.get(m) ?? []);
    return union.length > 0 ? union : undefined;
  };
  const withCurrent: CapSpec[] = family.map((s) => ({
    ...s,
    reads: currentReads(s.id) ?? s.reads,
  }));

  let failSafe = input.changed.some(isFailSafePath);
  let definition = new Set<string>();
  if (!failSafe) {
    try {
      definition = definitionChanged({
        repo: input.repo,
        changed: [...input.changed],
        caps: specs,
        head: tree,
        readHead: read,
        base: input.base,
      });
    } catch {
      failSafe = true;
    }
  }
  const common = { changed: [...input.changed], failSafe, definition };
  const g0 = overlayGraph(raw, input.decl, { withReads: false, withLoads: false });
  const g1 = overlayGraph(raw, input.decl, { withReads: true, withLoads: false });
  const g2 = overlayGraph(raw, input.decl, { withReads: true, withLoads: true });
  const stages = {
    b0: { graph: g0, decisions: decideShadow({ ...common, graph: g0, caps: family }) },
    b1: { graph: g1, decisions: decideShadow({ ...common, graph: g1, caps: withCurrent }) },
    b2: { graph: g2, decisions: decideShadow({ ...common, graph: g2, caps: withCurrent }) },
  };
  const ctx: Ctx = { changed: input.changed, decl: input.decl, definition };
  const verdicts = new Map<string, Verdict>();
  for (const id of ids) {
    const cap = family.find((s) => s.id === id);
    verdicts.set(
      id,
      cap === undefined
        ? { outcome: "unclassified", evidence: `${id} is not a capability of the head tree` }
        : classify(cap, stages, ctx),
    );
  }
  return { ids, verdicts };
}

interface Ctx {
  changed: readonly string[];
  decl: CurrentDecls;
  definition: ReadonlySet<string>;
}

type Stage = { graph: Graph; decisions: Record<string, Decision> };

function classify(cap: CapSpec, stages: { b0: Stage; b1: Stage; b2: Stage }, ctx: Ctx): Verdict {
  const b0 = stages.b0.decisions[cap.id];
  const b1 = stages.b1.decisions[cap.id];
  const b2 = stages.b2.decisions[cap.id];
  if (b0?.selected === true && b0.reasons.some((r) => NON_DECLARATION.has(r))) {
    return { outcome: "selected", evidence: evidence(b0, cap, stages.b0.graph, ctx) };
  }
  if (b1?.selected === true) {
    return {
      outcome: "fixed by declaration",
      evidence: `declared reads or select: ${evidence(b1, cap, stages.b1.graph, ctx)}`,
    };
  }
  if (b2?.selected === true) {
    return {
      outcome: "fixed by declaration",
      evidence: `declared loads: ${loadsEvidence(cap, stages.b2.graph, ctx)}`,
    };
  }
  return { outcome: "unclassified", evidence: `no decision selects ${cap.id}` };
}

/** The closure of each entry of a capability, with the entry. */
function closuresOf(cap: CapSpec, graph: Graph): { entry: string; closure: ReadonlySet<string> }[] {
  return cap.entries.map((entry) => ({ entry, closure: graph.closure(entry) }));
}

/** A short statement of why a decision selects a capability: one phrase per reason, the first hit of each. */
function evidence(d: Decision, cap: CapSpec, graph: Graph, ctx: Ctx): string {
  const closures = closuresOf(cap, graph);
  const phrases: string[] = [];
  for (const r of d.reasons) {
    if (r === "fail-safe")
      phrases.push(`fail-safe, ${ctx.changed.find(isFailSafePath) ?? "the diff"}`);
    else if (r === "definition") phrases.push(`definition of ${cap.id} changed`);
    else if (r === "closure") {
      for (const { entry, closure } of closures) {
        const hit = ctx.changed.find((f) => closure.has(f));
        if (hit !== undefined) {
          phrases.push(`closure, ${hit} reaches ${entry}`);
          break;
        }
      }
    } else if (r === "unresolvable") {
      for (const { closure } of closures) {
        for (const f of closure) {
          const bad = graph.facts(f).unresolved[0];
          if (bad !== undefined) {
            phrases.push(`unresolvable, ${f}:${bad.line} imports ${bad.spec}`);
            break;
          }
        }
      }
    } else if (r === "reads") {
      const globs = [...(cap.reads ?? [])];
      for (const { closure } of closures)
        for (const f of closure) globs.push(...graph.facts(f).reads);
      for (const g of globs) {
        const re = globToRegExp(g);
        const hit = ctx.changed.find((f) => re.test(f));
        if (hit !== undefined) {
          phrases.push(`reads, ${hit} matches ${g}`);
          break;
        }
      }
    } else if (r === "no-entry") {
      const re = cap.paths.map((g) => globToRegExp(g));
      const hit = ctx.changed.find((f) => re.some((x) => x.test(f)));
      phrases.push(`no entry, paths of ${cap.id} match ${hit ?? "(empty paths)"}`);
    }
  }
  return phrases.length > 0 ? phrases.join("; ") : `selected ${cap.id}`;
}

/** The loads edge that brings a changed file into a closure: the declaring file and its glob. */
function loadsEvidence(cap: CapSpec, graph: Graph, ctx: Ctx): string {
  for (const { closure } of closuresOf(cap, graph)) {
    for (const f of closure) {
      for (const g of ctx.decl.loads.get(f) ?? []) {
        const re = globToRegExp(g);
        const hit = ctx.changed.find((c) => re.test(c));
        if (hit !== undefined) return `${f} declares loads ${g}, which reaches ${hit}`;
      }
    }
  }
  return `a loads edge of ${cap.id}`;
}
