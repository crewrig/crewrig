// gap-analysis.ts — the analysis of the glob gap listing (#2431, spec 0325 R21): from the base of a repository (gap-run.ts) and
// the texts of its capability files, it reads the generated marks, plans every unit and finds what `--check`, `--write` and
// `--replan` act on. Pure: it reads no file and runs no process.

import type { Reference } from "../ci-parity/reference-read.ts";
import { readCapabilities } from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import type { TaskfileTree } from "../taskfile-tree.ts";
import { parse } from "../yq-accessors/index.ts";
import { entriesOf } from "./entries.ts";
import { closureOfEntries, type EdgeContext, type Override } from "./gap-classes.ts";
import { type MemberList, type UnitCheck, replanEdit, unitCheck, writeEdit } from "./gap-check.ts";
import { type CapInput, type CapPlan, type GapPlan, planGapGlobs } from "./gap-globs.ts";
import { type PathItem, editList, pathListOf } from "./gap-paths.ts";
import { renderLedger } from "./gap-render.ts";
import { accountScans, formatFinding, type ScanAccount, type ScanFacts } from "./gap-scans.ts";
import type { ScanTables } from "./gap-tables.ts";
import type { WholeTreeRead } from "./gap-whole.ts";
import { shardGroupOf } from "./gap-units.ts";

export const OVERRIDE_FILE = "docs/test-selection/edge-overrides.txt";
export const DECLARATIONS_FILE = "docs/test-selection/gap-declarations.json";

/** The `paths:` of a capability: those of its last pull-request trigger that has paths (worker.ts). */
function pullRequestPaths(c: { triggers: { kind: string; paths: readonly string[] }[] }): string[] {
  const pr = c.triggers
    .filter((t) => t.paths.length > 0)
    .findLast((t) => t.kind === "pull-request");
  return [...(pr?.paths ?? [])];
}

/** A capability file's text after its `capabilities:` line, as readReference joins them. */
export function bodyOf(text: string): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^capabilities:[ \t]*(#.*)?$/.test(l));
  const body = lines.slice(at + 1).join("\n");
  return body.endsWith("\n") ? body : `${body}\n`;
}

/** What does not change while the capability files are edited: the tracked files, the tree, the declarations, the reference. */
export interface Base {
  repo: string;
  ref: Reference;
  /** The capability files as read from disk, by repository path. */
  texts: ReadonlyMap<string, string>;
  files: string[];
  overrides: Override[];
  ctx: EdgeContext;
  tree: TaskfileTree;
  declared: unknown;
  tables: ScanTables;
  whole: WholeTreeRead[];
  facts: (file: string) => ScanFacts;
}

/**
 * One unit of the check: a capability, or a shard group (one unit whose members keep the same generated paths). `members`
 * are the capability ids, in group order; `check` holds each member's own findings and edit.
 */
export interface Unit {
  members: string[];
  label: string;
  plan: CapPlan;
  check: UnitCheck;
}

/** The analysis of one set of capability texts: the plan, the scan account, the findings and the units. */
export interface Analysis {
  lists: Map<string, PathItem[]>;
  caps: CapInput[];
  plan: GapPlan;
  scans: ScanAccount;
  /** The findings that are not about the generated paths. */
  findings: string[];
  units: Unit[];
  ledger: string;
}

/**
 * The analysis of the capability files `texts` (repository path to text). Every marked path must read back as the
 * pull-request paths of its capability, or the analysis throws: a mark is a comment, so the two can only differ on a
 * layout the reader does not take.
 */
export function analyse(base: Base, texts: ReadonlyMap<string, string>): Analysis {
  const doc = parse(
    `capabilities:\n${base.ref.files.map((rel) => bodyOf(texts.get(rel) ?? "")).join("")}`,
  );
  const selects = readSelectFields(doc);
  const lists = new Map<string, PathItem[]>();
  const caps: CapInput[] = readCapabilities(doc).map((c) => {
    const rel = base.ref.fileOf.get(c.id) ?? "";
    const list = pathListOf(texts.get(rel) ?? "", c.id);
    const items = list?.items ?? [];
    const pr = pullRequestPaths(c);
    if (JSON.stringify(items.map((i) => i.glob)) !== JSON.stringify(pr))
      throw new Error(
        `${c.id}: the generated marks of ${rel} do not read back as its pull-request paths`,
      );
    if (list !== undefined) lists.set(c.id, items);
    return {
      id: c.id,
      paths: items.filter((i) => !i.marked).map((i) => i.glob),
      marked: items.filter((i) => i.marked).map((i) => i.glob),
      reads: [...(selects.get(c.id)?.reads ?? [])],
      entries: entriesOf(base.tree, c.id, base.files),
    };
  });
  const scans = accountScans({
    files: base.files,
    caps: caps.map((c) => ({
      id: c.id,
      paths: [...c.paths, ...c.marked],
      closure: closureOfEntries(base.ctx, c.entries).files,
    })),
    facts: base.facts,
    tables: base.tables,
  });
  const plan = planGapGlobs({ files: base.files, ctx: base.ctx, caps, scans });
  const used = new Set(base.ctx.overridesUsed());
  const findings = [
    ...scans.findings.map(formatFinding),
    ...base.overrides
      .filter((o) => !used.has(`${o.source} -> ${o.target}`))
      .map(
        (o) =>
          `${OVERRIDE_FILE}:${o.line}: ${o.source} -> ${o.target} meets no call window of the edge rule (a stale override)`,
      ),
    // A wildcard read is never widened into the paths: its capability lists the files it reads, or a closure file declares it.
    ...plan.wildcardReads.map(
      (w) =>
        `${w.id}: select.reads ${w.glob} is a wildcard: list the files read, or declare a class S scan (a // test-select: scans directive in a closure file, or a patternScans entry in ${DECLARATIONS_FILE})`,
    ),
  ];
  const planned = new Set(plan.caps.map((c) => c.id));
  const capById = new Map(caps.map((c) => [c.id, c]));
  const planById = new Map(plan.caps.map((c) => [c.id, c]));
  const units: Unit[] = [];
  const seen = new Set<unknown>();
  for (const cp of plan.caps) {
    // The members of a shard group share the unit's plan (its added, uncovered and needs), so the first planned member is
    // the one that stands for the unit here; each member's own list is read from its capability below.
    if (seen.has(cp.uncovered)) continue;
    seen.add(cp.uncovered);
    const members = (shardGroupOf(cp.id) ?? [cp.id]).filter((id) => planned.has(id));
    const label = members.length > 1 ? `${members.join(", ")} (shard group)` : cp.id;
    const lists: MemberList[] = members.map((id) => {
      const c = capById.get(id) as CapInput;
      return {
        id,
        file: base.ref.fileOf.get(id) ?? "",
        hand: c.paths,
        marked: c.marked,
        covered: (planById.get(id) as CapPlan).coveredByHand,
        skip: new Set(scans.uncovered.filter((f) => f.capability === id).map((f) => f.glob ?? "")),
      };
    });
    units.push({ members, label, plan: cp, check: unitCheck(cp, lists) });
  }
  const ledger = renderLedger(base.overrides, scans, base.whole);
  return { lists, caps, plan, scans, findings, units, ledger };
}

/** Fails when a capability named on the command line has no pull-request paths. */
export function checkNamed(a: Analysis, id: string | undefined): void {
  if (id === undefined) return;
  if (!a.lists.has(id)) throw new Error(`${id}: no capability with pull-request paths`);
}

/**
 * The capability texts with the edit of `--write` (the units with a finding) or of `--replan` (the units whose generated
 * paths differ from the full plan, of the named capability or of all) applied. Each list is read again after the edits
 * before it, so the lines of a file are the lines of its current text.
 */
export function editedTexts(
  base: Base,
  a: Analysis,
  req: { replan: boolean; capability?: string },
): { texts: Map<string, string>; picked: Unit[] } {
  const texts = new Map(base.texts);
  const picked: Unit[] = [];
  for (const u of a.units) {
    const wanted = req.replan
      ? u.check.differs && (req.capability === undefined || u.members.includes(req.capability))
      : u.check.dirty;
    if (!wanted) continue;
    picked.push(u);
    // Every member gets the sequence of the check (the same one for each member of the unit), and a member whose edit
    // leaves its text as it is is not written.
    for (const m of u.check.members) {
      const text = texts.get(m.file) ?? "";
      const list = pathListOf(text, m.id);
      if (list === undefined) throw new Error(`${m.id}: no pull-request paths to edit`);
      const edit = req.replan ? replanEdit(list, u.plan) : writeEdit(list, m.seq);
      const next = editList(text, m.id, edit);
      if (next === undefined) throw new Error(`${m.id}: not in ${m.file}`);
      if (next !== text) texts.set(m.file, next);
    }
  }
  return { texts, picked };
}
