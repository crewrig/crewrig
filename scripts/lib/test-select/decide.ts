// decide.ts — the shadow decision of every capability (spec 0325 R1, R4, R5, R6). Pure: the graph, the
// capability facts, the changed files and the definition attribution go in; decisions come out.
//
// Per capability, in this order: the fail-safe set (R5) selects it with all its entries; otherwise each
// entry is selected when a changed file is in its closure, when a changed file matches a `reads` glob of
// its closure or of the capability (R4), or when its closure holds an undeclared opaque site (R3) or a
// relative import that names no file (R2, local: it selects every capability whose closure holds the
// importing file, on every pull request). A capability whose own definition changed is selected (R6).
// The file list is the selected entries, and a selected capability with no selected entry lists all its
// entries (the invariant: selected with no selected entry runs all files). A capability with no entry keeps
// its glob decision (its `paths:` against the changed files) with the reason `no-entry`. A capability with
// no `select` carries the reason `unaudited`.

import { globToRegExp } from "../glob-engine.ts";
import { isFailSafePath } from "./machinery.ts";
import type { Graph } from "./graph.ts";

export type Reason =
  | "fail-safe"
  | "definition"
  | "closure"
  | "reads"
  | "opaque"
  | "unresolvable"
  | "unaudited"
  | "no-entry";

/** What the decision needs of one capability. */
export interface CapSpec {
  id: string;
  /** The entries: the repository files reached by `task ci:<id>` (entries.ts). */
  entries: readonly string[];
  /** The pull-request `paths:` globs: the glob decision of a capability with no entry. */
  paths: readonly string[];
  /** The `select.reads` globs; undefined when the capability carries no `select` (unaudited). */
  reads?: readonly string[];
}

export interface Decision {
  selected: boolean;
  /** The entries to run: the selected ones, or every entry when selected with none selected. */
  files: string[];
  reasons: Reason[];
}

export interface DecideInput {
  graph: Graph;
  caps: readonly CapSpec[];
  /** The changed files of the pull request (repository-relative). */
  changed: readonly string[];
  /** A changed file or a diff that cannot be computed makes the fail-safe set apply to every capability. */
  failSafe?: boolean;
  /** The ids whose own definition changed (R6, base.ts). */
  definition?: ReadonlySet<string>;
}

const matchesAny = (globs: readonly string[], files: readonly string[]): boolean => {
  const res = globs.map((g) => globToRegExp(g));
  return files.some((f) => res.some((re) => re.test(f)));
};

/** The reasons an entry is selected, empty when it is not. */
function entryReasons(input: DecideInput, cap: CapSpec, entry: string): Reason[] {
  const { graph, changed } = input;
  const closure = graph.closure(entry);
  const reasons: Reason[] = [];
  if (changed.some((f) => closure.has(f))) reasons.push("closure");
  const reads = [...(cap.reads ?? [])];
  for (const f of closure) reads.push(...graph.facts(f).reads);
  if (reads.length > 0 && matchesAny(reads, changed)) reasons.push("reads");
  let opaque = false;
  let unresolvable = false;
  for (const f of closure) {
    const facts = graph.facts(f);
    if (facts.undeclared.length > 0) opaque = true;
    if (facts.unresolved.length > 0) unresolvable = true;
  }
  if (opaque) reasons.push("opaque");
  if (unresolvable) reasons.push("unresolvable");
  return reasons;
}

/** The shadow decision of one capability. */
function decideCap(input: DecideInput, cap: CapSpec): Decision {
  const reasons = new Set<Reason>();
  const unaudited = cap.reads === undefined;
  if (input.failSafe === true) {
    reasons.add("fail-safe");
    if (unaudited) reasons.add("unaudited");
    return { selected: true, files: [...cap.entries], reasons: [...reasons] };
  }
  const selectedEntries: string[] = [];
  for (const entry of cap.entries) {
    const hits = entryReasons(input, cap, entry);
    if (hits.length === 0) continue;
    selectedEntries.push(entry);
    hits.forEach((r) => reasons.add(r));
  }
  const definition = input.definition?.has(cap.id) === true;
  if (definition) reasons.add("definition");
  let selected = selectedEntries.length > 0 || definition;
  if (cap.entries.length === 0) {
    reasons.add("no-entry");
    selected = definition || cap.paths.length === 0 || matchesAny(cap.paths, input.changed);
  }
  if (unaudited) reasons.add("unaudited");
  const files =
    selected && selectedEntries.length === 0 && cap.entries.length > 0
      ? [...cap.entries]
      : selectedEntries;
  return { selected, files: selected ? files : [], reasons: [...reasons] };
}

/** The shadow decision of every capability, keyed by id. */
export function decideShadow(input: DecideInput): Record<string, Decision> {
  if (input.changed.some(isFailSafePath)) input = { ...input, failSafe: true };
  const out: Record<string, Decision> = {};
  for (const cap of input.caps) out[cap.id] = decideCap(input, cap);
  return out;
}
