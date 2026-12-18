// replay-decide.ts — the shadow decision of the failing capability of one replay row, on its head tree (spec 0325
// R11(b)). The delivered shadow runs on a tree where every opaque site is declared (R3, the guard), so an undeclared
// site of a historical tree is an artifact of the missing declaration, not a reason to select. Three stages, each on
// the head tree with the current library, opaque sites ignored; the first that selects a capability classifies it:
//   B0: no declaration at all. A selection by a non-declaration reason (fail-safe, definition, closure, unresolvable
//       import, no-entry glob) is `selected`: the delivered shadow selects it without any declaration.
//   B1: + the `reads` globs and `select.reads` of the current branch. A selection is `fixed by declaration`.
//   B2: + the `loads` edges of the current branch. A selection is `fixed by declaration`.
// Nothing selects it: the row takes its manual outcome (replay.ts resolveManual), or fails --check. Each stage runs on
// the full graph (the spec outcome) and on the strict graph (the diagnostic column; replay-graph.ts).

import { readCapabilities, readReference } from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import { globToRegExp } from "../glob-engine.ts";
import { loadTaskfileTree } from "../taskfile-tree.ts";
import { definitionChanged } from "./base.ts";
import { decideShadow, type CapSpec, type Decision, type Reason } from "./decide.ts";
import { entriesOf } from "./entries.ts";
import type { Graph } from "./graph.ts";
import { isFailSafePath } from "./machinery.ts";
import { overlayGraph, readTextIn, type CurrentDecls } from "./replay-decl.ts";
import { replayGraphs } from "./replay-graph.ts";
import { strictOf, type StrictVerdict, type Verdict } from "./replay.ts";

export { currentDecls, type CurrentDecls } from "./replay-decl.ts";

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

/** The inputs of one failing row's family on its head tree. */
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

/** The verdict of each capability of a failing family: the spec outcome, and the strict diagnostic. */
export interface FamilyVerdicts {
  ids: string[];
  verdicts: Map<string, Verdict>;
  strict: Map<string, StrictVerdict>;
}

type Tree = ReturnType<typeof loadTaskfileTree>;
type Stage = { graph: Graph; decisions: Record<string, Decision> };
interface Common {
  changed: string[];
  failSafe: boolean;
  definition: Set<string>;
}
interface Ctx {
  changed: readonly string[];
  decl: CurrentDecls;
  definition: ReadonlySet<string>;
}
interface Plan {
  ids: string[];
  family: CapSpec[];
  withCurrent: CapSpec[];
  common: Common;
  ctx: Ctx;
}

/** The verdict of each capability of a failing family on the head tree of a row. */
export function familyDecisions(input: FamilyInput): FamilyVerdicts {
  const read = (f: string): string | undefined => readTextIn(input.headDir, f);
  const graphs = replayGraphs(input.headFiles, read);
  const doc = readReference(input.headDir).doc;
  const selects = readSelectFields(doc);
  const tree = loadTaskfileTree(input.headDir);
  const specs: CapSpec[] = readCapabilities(doc).map((c) => {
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
  // A family is one capability of this head tree, or its split members. The current select of a single capability
  // whose family was split later is the union of the members' selects; any other capability takes its own.
  const members = SPLIT_FAMILY[input.family] ?? [];
  const single = specs.some((s) => s.id === input.family);
  const ids: string[] = single
    ? [input.family]
    : [...(members.length > 0 ? members : [input.family])];
  const family = specs.filter((s) => ids.includes(s.id));
  const currentReads = (id: string): readonly string[] | undefined => {
    if (single && members.length > 0) {
      const union = members.flatMap((m) => input.decl.select.get(m) ?? []);
      return union.length > 0 ? union : undefined;
    }
    return input.decl.select.get(id);
  };
  const withCurrent: CapSpec[] = family.map((s) => ({
    ...s,
    reads: currentReads(s.id) ?? s.reads,
  }));
  const common = commonOf(input, specs, tree, read);
  const plan: Plan = {
    ids,
    family,
    withCurrent,
    common,
    ctx: { changed: input.changed, decl: input.decl, definition: common.definition },
  };
  const verdicts = classifyAll(graphs.all, plan);
  const strict = new Map<string, StrictVerdict>();
  for (const [id, v] of classifyAll(graphs.strict, plan)) strict.set(id, strictOf(v));
  return { ids, verdicts, strict };
}

/** The changed-file facts of a row: the fail-safe and the definition of each capability (a failing base reads as one). */
function commonOf(
  input: FamilyInput,
  specs: CapSpec[],
  tree: Tree,
  read: (file: string) => string | undefined,
): Common {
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
  return { changed: [...input.changed], failSafe, definition };
}

/** The verdict of each capability of the plan on one graph: the three stages, the first that selects classifies it. */
function classifyAll(raw: Graph, plan: Plan): Map<string, Verdict> {
  const decl = plan.ctx.decl;
  const g0 = overlayGraph(raw, decl, { withReads: false, withLoads: false });
  const g1 = overlayGraph(raw, decl, { withReads: true, withLoads: false });
  const g2 = overlayGraph(raw, decl, { withReads: true, withLoads: true });
  const stages = {
    b0: { graph: g0, decisions: decideShadow({ ...plan.common, graph: g0, caps: plan.family }) },
    b1: {
      graph: g1,
      decisions: decideShadow({ ...plan.common, graph: g1, caps: plan.withCurrent }),
    },
    b2: {
      graph: g2,
      decisions: decideShadow({ ...plan.common, graph: g2, caps: plan.withCurrent }),
    },
  };
  const out = new Map<string, Verdict>();
  for (const id of plan.ids) {
    const headCap = plan.family.find((s) => s.id === id);
    const curCap = plan.withCurrent.find((s) => s.id === id);
    out.set(
      id,
      headCap === undefined || curCap === undefined
        ? { outcome: "unclassified", evidence: `${id} is not a capability of the head tree` }
        : classify(headCap, curCap, stages, plan.ctx),
    );
  }
  return out;
}

/**
 * The verdict of one capability. B0 decided on the head tree's capability; B1 and B2 on the current one, whose `reads`
 * carry the select of the current branch, so their evidence names the glob that caught the file.
 */
function classify(
  head: CapSpec,
  cur: CapSpec,
  stages: { b0: Stage; b1: Stage; b2: Stage },
  ctx: Ctx,
): Verdict {
  const b0 = stages.b0.decisions[head.id];
  const b1 = stages.b1.decisions[head.id];
  const b2 = stages.b2.decisions[head.id];
  if (b0?.selected === true && b0.reasons.some((r) => NON_DECLARATION.has(r))) {
    return { outcome: "selected", evidence: evidence(b0, head, stages.b0.graph, ctx) };
  }
  if (b1?.selected === true) {
    return {
      outcome: "fixed by declaration",
      evidence: `declared reads or select: ${evidence(b1, cur, stages.b1.graph, ctx)}`,
    };
  }
  if (b2?.selected === true) {
    return {
      outcome: "fixed by declaration",
      evidence: `declared loads: ${loadsEvidence(cur, stages.b2.graph, ctx)}`,
    };
  }
  return { outcome: "unclassified", evidence: `no decision selects ${head.id}` };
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
