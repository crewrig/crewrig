// setup-golden-regen.ts — storage and comparison of the setup golden fixtures (spec 0256
// requirement 7, plan v2 step A5). One directory per case, `fixtures/setup-golden/<cli>/<id>/`,
// holding `status.golden`, `stdout.golden`, `stderr.golden` and `tree.json.golden`; EVERY stored
// file ends in `.golden` (the ratchet counts tracked scripts). Compare mode (the default) fails a
// case whose run differs from the stored files after the tagged deviations, or whose question
// sequence differs. The regen (`SETUP_GOLDEN_REGEN=1`) RECONCILES instead of re-recording: it runs
// the same comparison, writes nothing for a passing case and rewrites only the failing files, in
// the stored format, under `SETUP_GOLDEN_OUT` when set, else the fixtures directory. It refuses a
// case whose stored fzf records would have to change (setup-golden-reconcile.ts has the rules).
// Re-exports the capture API so a consumer needs one import.
// API: goldenDir, serialize, writeGolden, readGolden, checkGolden, compareGolden, reconcileGolden,
// assertRegenWritesNothing, unifiedDiff, isRegen.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { REPO } from "./build-fixture-tree.ts";
import { failuresOf, reconcileFiles, renderTree } from "./setup-golden-reconcile.ts";
import { comparable } from "./setup-golden-deviations.ts";
import { QUESTIONS_FILE } from "./setup-golden-questions.ts";
import type { CaseResult } from "./setup-golden-run.ts";
import { GOLDEN_FILES } from "./setup-golden-types.ts";
import type { Cli, GoldenCase, GoldenName, GoldenText } from "./setup-golden-types.ts";

export { runCase } from "./setup-golden-run.ts";
export type { CaseResult } from "./setup-golden-run.ts";
export { normalize, treeOf } from "./setup-golden-tree.ts";
export { GOLDEN_FILES } from "./setup-golden-types.ts";
export type { GoldenName, GoldenText } from "./setup-golden-types.ts";

/** Where compare mode reads the fixtures: `SETUP_GOLDEN_DIR` when set, else the committed directory. */
export const FIXTURES_DIR =
  process.env["SETUP_GOLDEN_DIR"] ?? path.join(REPO, "scripts/tests/fixtures/setup-golden");

export const isRegen = (): boolean => process.env["SETUP_GOLDEN_REGEN"] === "1";

/** `<base>/<cli>/<id>`; `base` defaults to the fixtures directory. */
export const goldenDir = (cli: Cli, id: string, base: string = FIXTURES_DIR): string =>
  path.join(base, cli, id);

/** The text of the four stored files; the tree is one entry per line so a diff reads line by line. */
export function serialize(result: CaseResult): GoldenText {
  return {
    status: `${result.status === null ? "null" : result.status}\n`,
    stdout: result.stdout,
    stderr: result.stderr,
    "tree.json": renderTree({
      tree: result.tree,
      bakCount: result.bakCount,
      fzf: result.fzfRecords,
      curl: result.curlRecords,
    }),
  };
}

/** Write the case's golden files under `base` (default: `SETUP_GOLDEN_OUT`, else the fixtures directory). */
export function writeGolden(
  cli: Cli,
  id: string,
  result: CaseResult,
  base: string = process.env["SETUP_GOLDEN_OUT"] ?? FIXTURES_DIR,
): string {
  const dir = goldenDir(cli, id, base);
  fs.mkdirSync(dir, { recursive: true });
  const text = serialize(result);
  for (const name of GOLDEN_FILES) fs.writeFileSync(path.join(dir, `${name}.golden`), text[name]);
  return dir;
}

/** The committed golden files of a case; throws naming the missing file and the regen command. */
export function readGolden(cli: Cli, id: string, base: string = FIXTURES_DIR): GoldenText {
  const dir = goldenDir(cli, id, base);
  const read = (name: GoldenName): string => {
    const file = path.join(dir, `${name}.golden`);
    if (!fs.existsSync(file)) {
      throw new Error(`golden file missing: ${file} (generate it with SETUP_GOLDEN_REGEN=1)`);
    }
    return fs.readFileSync(file, "utf8");
  };
  return {
    status: read("status"),
    stdout: read("stdout"),
    stderr: read("stderr"),
    "tree.json": read("tree.json"),
  };
}

/** Line diff in unified style (no hunk headers): `-` expected, `+` actual, at most `max` lines. */
export function unifiedDiff(expected: string, actual: string, max = 60): string {
  const a = expected.split("\n");
  const b = actual.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) {
    tail++;
  }
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const out: string[] = [`@@ line ${head + 1} @@`];
  if (x.length * y.length > 4_000_000) {
    out.push(...x.map((l) => `-${l}`), ...y.map((l) => `+${l}`));
  } else {
    const lcs: number[][] = Array.from({ length: x.length + 1 }, () =>
      new Array<number>(y.length + 1).fill(0),
    );
    const at = (i: number, j: number): number => lcs[i]?.[j] ?? 0;
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        const row = lcs[i];
        if (row !== undefined)
          row[j] = x[i] === y[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        i++;
        j++;
      } else if (j >= y.length || (i < x.length && at(i + 1, j) >= at(i, j + 1))) {
        out.push(`-${x[i++]}`);
      } else {
        out.push(`+${y[j++]}`);
      }
    }
  }
  return out.length > max
    ? [...out.slice(0, max), `... ${out.length - max} more lines`].join("\n")
    : out.join("\n");
}

/** Compare mode: throw an Error naming the case, the leg and a readable diff per failing file or question list. */
export function compareGolden(c: GoldenCase, result: CaseResult, leg: string, base?: string): void {
  const expected = readGolden(c.cli, c.id, base);
  const actual = serialize(result);
  const { files, questions } = failuresOf(c, expected, actual);
  const failures = files.map((name) => {
    const e = comparable(name, expected[name], c.deviations);
    const a = comparable(name, actual[name], c.deviations);
    return `--- ${c.cli}/${c.id}/${name}.golden (expected)\n+++ ${leg} leg (actual)\n${unifiedDiff(e, a)}`;
  });
  if (questions !== undefined) {
    const [eq, aq] = questions;
    failures.push(
      `--- ${c.cli}/${c.id} ${QUESTIONS_FILE} (the fzf records of tree.json.golden, expected)\n+++ ${leg} leg ([answer] echo lines, actual)\n${unifiedDiff(eq, aq)}`,
    );
  }
  if (failures.length > 0) {
    throw new Error(
      `golden mismatch for ${c.cli}/${c.id} [${leg}]: ${c.note}\n${failures.join("\n")}`,
    );
  }
}

/** The stored files of a case that exist under `base`; an absent file is left out (reconcile rewrites it). */
function readStored(cli: Cli, id: string, base: string): Partial<GoldenText> {
  const stored: Partial<Record<GoldenName, string>> = {};
  for (const name of GOLDEN_FILES) {
    const file = path.join(goldenDir(cli, id, base), `${name}.golden`);
    if (fs.existsSync(file)) stored[name] = fs.readFileSync(file, "utf8");
  }
  return stored;
}

/**
 * Regen mode for one case: reads the stored files under `base` and writes the failing ones under
 * `out` (default `base`), in the stored format. Returns the written paths; a passing case writes
 * nothing and returns []. Throws, naming the case, when the case is refused (setup-golden-reconcile.ts).
 */
export function reconcileGolden(
  c: GoldenCase,
  result: CaseResult,
  leg: string,
  base: string = FIXTURES_DIR,
  out: string = base,
): string[] {
  const rewritten = reconcileFiles(
    c,
    leg,
    result,
    serialize(result),
    readStored(c.cli, c.id, base),
  );
  const pending = GOLDEN_FILES.flatMap((name) => {
    const text = rewritten[name];
    return text === undefined ? [] : [{ name, text }];
  });
  if (pending.length === 0) return [];
  const dir = goldenDir(c.cli, c.id, out);
  fs.mkdirSync(dir, { recursive: true });
  return pending.map(({ name, text }) => {
    const file = path.join(dir, `${name}.golden`);
    fs.writeFileSync(file, text);
    return file;
  });
}

/**
 * Throws, naming the case and the files, when a regeneration of this capture would write anything.
 * It reconciles the capture against the stored files under `base` into an empty temporary directory,
 * which must stay empty; the directory is removed on both paths. The regeneration (`SETUP_GOLDEN_REGEN=1`)
 * decides its files by the same rule (failuresOf), so this is the check that a regeneration of the case
 * writes nothing, made without running the regeneration.
 */
export function assertRegenWritesNothing(
  c: GoldenCase,
  result: CaseResult,
  leg: string,
  base: string = FIXTURES_DIR,
): void {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "setup-golden-regen-"));
  try {
    const reported = reconcileGolden(c, result, leg, base, out);
    const written = fs
      .readdirSync(out, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
    const files = [...new Set([...reported.map((file) => path.basename(file)), ...written])].sort();
    if (files.length > 0) {
      throw new Error(
        `a regeneration of ${c.cli}/${c.id} [${leg}] would write ${files.join(", ")}`,
      );
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

/**
 * The golden check of one case on one leg: compare mode by default; with `SETUP_GOLDEN_REGEN=1`
 * the case is reconciled (reconcileGolden), reading `base` and writing `SETUP_GOLDEN_OUT` when set.
 */
export function checkGolden(c: GoldenCase, result: CaseResult, leg: string, base?: string): void {
  if (isRegen()) {
    reconcileGolden(
      c,
      result,
      leg,
      base ?? FIXTURES_DIR,
      process.env["SETUP_GOLDEN_OUT"] ?? base ?? FIXTURES_DIR,
    );
    return;
  }
  compareGolden(c, result, leg, base);
}
