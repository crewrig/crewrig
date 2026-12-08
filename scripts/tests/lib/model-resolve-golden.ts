// model-resolve-golden.ts — the stored shell outcomes of the model-resolve conformance suites
// (spec 0262 R17). scripts/lib/model-resolve.sh was deleted in row I2; its `Outcome` per case, and
// the merge directory it left behind, are stored under scripts/tests/fixtures/model-resolve-oracle/.
//
// A case group is addressed by `<file>/<group>`. `<file>` names the JSON golden
// (`resolve-<file>.json.golden`); inside it each group holds `outcomes` (by case label) and `files`
// (the merge directory the shell wrote, relative path to text). Replay writes those files back into
// the case's `mergeDir`, only when that directory lies under the OS temporary directory and the file
// is absent. Reconcile (MODEL_RESOLVE_GOLDEN_REGEN=1, any OS) rewrites only what the TypeScript
// twin changes, by the rules of reconcileGroup; model-resolve-golden-regen.ts drives it.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { note, reconciling } from "./golden-reconcile.ts";
import { checkCase, documentedRow, type Documented } from "./shell-resolve-compare.ts";
import type { Outcome, ResolveCase } from "./shell-resolve-harness.ts";

export const GOLDEN_DIR = path.resolve(
  import.meta.dirname,
  "..",
  "fixtures",
  "model-resolve-oracle",
);

interface Group {
  outcomes: Record<string, Outcome>;
  files: Record<string, string>;
}
type Store = Record<string, Group>;

const fileOf = (id: string, dir: string = GOLDEN_DIR): string =>
  path.join(dir, `resolve-${id.slice(0, id.indexOf("/"))}.json.golden`);
const groupOf = (id: string): string => id.slice(id.indexOf("/") + 1);

function load(file: string): Store {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Store) : {};
}

function save(file: string, store: Store): void {
  // groups finish in any order (the suites run them concurrently): sort for a stable file
  const sorted = Object.fromEntries(Object.entries(store).sort(([x], [y]) => (x < y ? -1 : 1)));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(sorted, null, 1)}\n`);
}

/** Every regular file below `dir`, relative path to text (symlinks and non-files are skipped). */
function snapshot(dir: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(path.join(dir, rel))) return out;
  for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
    const sub = path.posix.join(rel, name);
    const st = fs.lstatSync(path.join(dir, sub));
    if (st.isDirectory()) Object.assign(out, snapshot(dir, sub));
    else if (st.isFile()) out[sub] = fs.readFileSync(path.join(dir, sub), "utf8");
  }
  return out;
}

/** The first case's merge directory, only when it exists under the OS temporary directory. */
function mergeDirOf(cases: readonly ResolveCase[]): string | undefined {
  const dir = cases.find((c) => c.mergeDir !== undefined)?.mergeDir;
  if (dir === undefined || !fs.existsSync(dir)) return undefined;
  const tmp = fs.realpathSync(os.tmpdir());
  return fs.realpathSync(dir).startsWith(`${tmp}${path.sep}`) ? dir : undefined;
}

/**
 * Write a group's stored merge-directory files below `dir`, never overwriting. Every key is
 * checked before the first write, so a key that leaves `dir` (host-safety rule, issue #1673;
 * review N1) throws and writes nothing.
 */
export function restoreFiles(dir: string, files: Record<string, string>): void {
  const targets = Object.entries(files).map(([rel, text]) => {
    const file = path.join(dir, ...rel.split("/"));
    if (path.relative(dir, file).split(path.sep)[0] === ".." || path.isAbsolute(rel))
      throw new Error(`golden key escapes the merge directory: ${rel}`);
    return [file, text] as const;
  });
  for (const [file, text] of targets) {
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

/** What a reconcile run replays for a case or group with no stored outcome: no twin value equals it. */
const stub = (label: string): Outcome => ({
  offeringId: `<no golden for ${label}>`,
  nativeValue: "",
  fmLines: [],
  prose: "",
  diagLines: [],
  handle: "",
  stderr: [`<no golden for ${label}>`],
  derivedBefore: 0,
  derivedAfter: 0,
});

/** The stored outcomes of a group, with its merge directory restored for the caller to inspect. */
export function replay(cases: readonly ResolveCase[], id: string): Outcome[] {
  note(["READ", fileOf(id), groupOf(id)]);
  const group = load(fileOf(id))[groupOf(id)];
  if (group === undefined && !reconciling())
    throw new Error(`no golden for ${id}; reconcile it with model-resolve-golden-regen.ts`);
  const dir = mergeDirOf(cases);
  if (dir !== undefined && group !== undefined) restoreFiles(dir, group.files);
  return cases.map((c) => {
    const outcome = group?.outcomes[c.label] as Outcome | undefined;
    if (outcome !== undefined) return structuredClone(outcome);
    if (reconciling()) return stub(c.label);
    throw new Error(`no golden outcome for ${id}: ${c.label}`);
  });
}

/** A group whose test this platform skips: the driver keeps its stored entry rather than prune it. */
export function keepUnread(id: string): void {
  note(["KEEP", fileOf(id), groupOf(id)]);
}

const MERGE_DOCUMENTS = "would store merge documents: the shell's yq output has no TypeScript form";

/**
 * Reconcile one group against the twin's outcomes, `twin[i]` for `cases[i]`, which the caller ran
 * into the merge directory the cases name. The rules apply per case in order, and the first match
 * wins:
 *  1. existing group, `checkCase` passes with `table`: keep (the entry stays byte-identical);
 *  2. existing group, the case fails, and no `Documented` row matches it: store the twin outcome;
 *  3. a `Documented` row matches the case and the case does not pass, or the group is absent: refuse;
 *  4. absent group whose twin merge directory holds any file: refuse the group (no write);
 *  5. absent group otherwise: store the twin outcomes and `files: {}`.
 * An absent group is written all or nothing. An existing group takes its writes case by case and
 * its `files` never change. Returns the refusals, each naming the group and the case.
 */
export function reconcileGroup(
  cases: readonly ResolveCase[],
  id: string,
  twin: readonly Outcome[],
  table: readonly Documented[],
  dir: string = GOLDEN_DIR,
): string[] {
  const file = fileOf(id, dir);
  const store = load(file);
  const name = groupOf(id);
  const group = store[name];
  const mergeDir = mergeDirOf(cases);
  const mergeFiles = mergeDir === undefined ? {} : snapshot(mergeDir);
  const refusals: string[] = [];
  const refuse = (label: string, reason: string): void => {
    refusals.push(`${id}: ${label}: ${reason}`);
    note(["REFUSE", file, label, reason]);
  };
  if (group === undefined && Object.keys(mergeFiles).length > 0) {
    for (const c of cases) refuse(c.label, MERGE_DOCUMENTS);
    return refusals;
  }
  const pending: Record<string, Outcome> = {};
  cases.forEach((c, i) => {
    const want = twin[i] as Outcome;
    const have = group?.outcomes[c.label] as Outcome | undefined;
    if (have !== undefined && checkCase(c, have, want, table).length === 0) {
      pending[c.label] = have;
      return;
    }
    const row = documentedRow(c.label, table);
    if (row !== undefined) {
      const absent = group === undefined ? "; the group is absent" : "";
      refuse(c.label, `documented row "${row.id}" matches and the case does not pass${absent}`);
      return;
    }
    pending[c.label] = want;
  });
  if (group === undefined && refusals.length > 0) return refusals;
  // an absent group takes every case; an existing one only the outcomes that differ from the store
  const changed = Object.entries(pending).filter(
    ([label, value]) =>
      group === undefined || JSON.stringify(group.outcomes[label]) !== JSON.stringify(value),
  );
  if (changed.length === 0) return refusals;
  const outcomes =
    group === undefined
      ? Object.fromEntries(changed)
      : { ...group.outcomes, ...Object.fromEntries(changed) };
  store[name] = { outcomes, files: group === undefined ? {} : group.files };
  save(file, store);
  for (const [label] of changed) note(["WRITE", file, `${name}/${label}`]);
  return refusals;
}
