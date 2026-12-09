// setup-golden-reconcile.test.ts — the regen of the setup golden fixtures (setup-golden-reconcile.ts,
// issue #2139 PR 3): a passing case writes nothing; a drifted file is rewritten alone, in the stored
// format; the stored fzf records and the tag-(s) launcher rows are kept; a changed question sequence
// and a missing tree.json.golden are refused, naming the case. Every value is built by hand on
// temporary directories: no setup runs, so this runs on any OS.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import {
  compareGolden,
  goldenDir,
  reconcileGolden,
  serialize,
  writeGolden,
} from "./lib/setup-golden-regen.ts";
import type { CaseResult } from "./lib/setup-golden-regen.ts";
import type { GoldenCase } from "./lib/setup-golden-types.ts";
import type { FzfRecord } from "./lib/setup-stubs.ts";
import type { TreeEntry } from "./lib/setup-golden-tree.ts";

const temps: string[] = [];
const tmp = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "golden-reconcile-"));
  temps.push(dir);
  return dir;
};
after(() => temps.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const plain: GoldenCase = { id: "cell", cli: "claude", note: "a unit cell" };
const tagS: GoldenCase = {
  id: "cell-s",
  cli: "claude",
  note: "a cell opted in to tag s",
  deviations: ["s"],
};

// The header of `validation.backend` in the observed prompt inventory, so the question check maps it.
const asked: FzfRecord = {
  header:
    "Validation backend? (internal = built-in AskUserQuestion prompt; plannotator = rich browser review, opt-in)",
  options: ["internal", "plannotator"],
  answer: "internal",
  unscripted: false,
  cancelled: false,
};
const rule: TreeEntry = {
  path: "<HOME>/.claude/rules/10-level.md",
  kind: "file",
  mode: "0644",
  sha256: "1",
};
const launcherSh: TreeEntry = {
  path: "<HOME>/.crewrig/mcp-daemon-launcher.sh",
  kind: "file",
  mode: "0755",
  sha256: "a",
};
const launcherTs: TreeEntry = {
  ...launcherSh,
  path: "<HOME>/.crewrig/mcp-daemon-launcher.ts",
  sha256: "b",
};

/** The stored case: one question, shell-format stdout (no echo lines). */
const stored: CaseResult = {
  status: 0,
  stdout: "Setup\nready\n",
  stderr: "",
  tree: [rule],
  bakCount: { "<HOME>/.claude/rules/10-level.md": 1 },
  fzfRecords: [asked],
  curlRecords: [],
};

/** The TypeScript run of the stored case: the echo line of its answer, and no fzf menu. */
const ran = (patch: Partial<CaseResult> = {}): CaseResult => ({
  ...stored,
  fzfRecords: [],
  stdout: "Setup\n[answer] validation.backend=internal\nready\n",
  ...patch,
});

/** A fresh store holding `result` for `c`; returns the store directory. */
function store(c: GoldenCase, result: CaseResult): string {
  const base = tmp();
  writeGolden(c.cli, c.id, result, base);
  return base;
}

const dirOf = (base: string, c: GoldenCase): string => goldenDir(c.cli, c.id, base);
const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), "utf8");
/** The `tree` value of a stored tree.json, read without trusting the parse (no member access on `any`). */
const treeRows = (text: string): unknown => {
  const parsed: unknown = JSON.parse(text);
  return typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "tree") : undefined;
};
const contents = (dir: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(dir)
      .sort()
      .map((file) => [file, read(dir, file)]),
  );

describe("setup golden reconcile: the regen rewrites only what compare mode fails", () => {
  test("a passing case writes nothing, on the store or on an output directory", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const before = contents(dir);
    assert.deepEqual(reconcileGolden(plain, ran(), "ts", base), []);
    assert.deepEqual(reconcileGolden(plain, ran(), "ts", base, tmp()), []);
    assert.deepEqual(contents(dir), before);
    assert.doesNotThrow(() => compareGolden(plain, ran(), "ts", base));
  });

  test("a drifted stdout rewrites exactly one file, without [answer] lines, and passes compare mode", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const before = contents(dir);
    const drifted = ran({ stdout: "Setup\n[answer] validation.backend=internal\nchanged\n" });
    assert.deepEqual(reconcileGolden(plain, drifted, "ts", base), [
      path.join(dir, "stdout.golden"),
    ]);
    const now = contents(dir);
    assert.equal(read(dir, "stdout.golden"), "Setup\nchanged\n");
    assert.doesNotMatch(read(dir, "stdout.golden"), /\[answer\]/);
    assert.deepEqual(
      { ...now, "stdout.golden": before["stdout.golden"] },
      before,
      "only stdout.golden changed",
    );
    assert.doesNotThrow(() => compareGolden(plain, drifted, "ts", base));
  });

  test("a drifted tree rewrites tree.json in the stored layout and keeps the stored fzf records", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const drifted = ran({ bakCount: { "<HOME>/.claude/rules/10-level.md": 2 } });
    assert.deepEqual(reconcileGolden(plain, drifted, "ts", base), [
      path.join(dir, "tree.json.golden"),
    ]);
    assert.equal(
      read(dir, "tree.json.golden"),
      serialize({ ...drifted, fzfRecords: [asked] })["tree.json"],
      "the run's bakCount with the stored fzf",
    );
    assert.doesNotThrow(() => compareGolden(plain, drifted, "ts", base));
  });

  test("a tag-(s) cell keeps the stored launcher rows and the .sh launcher line", () => {
    const storedS: CaseResult = {
      ...stored,
      fzfRecords: [],
      stdout: "Setup\nInstalled launcher: <HOME>/.crewrig/mcp-daemon-launcher.sh\n",
      tree: [rule, launcherSh],
    };
    const base = store(tagS, storedS);
    const dir = dirOf(base, tagS);
    const run: CaseResult = {
      ...storedS,
      stdout: "Setup\nInstalled launcher: <HOME>/.crewrig/mcp-daemon-launcher.ts\n",
      tree: [{ ...rule, sha256: "2" }, launcherTs],
    };
    assert.deepEqual(reconcileGolden(tagS, run, "ts", base), [path.join(dir, "tree.json.golden")]);
    const text = read(dir, "tree.json.golden");
    assert.doesNotMatch(text, /mcp-daemon-launcher\.ts/);
    assert.deepEqual(treeRows(text), [{ ...rule, sha256: "2" }, launcherSh]);
    assert.doesNotThrow(() => compareGolden(tagS, run, "ts", base));
  });

  test("a changed question sequence is refused, naming the case, and nothing is written", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const before = contents(dir);
    const changed = ran({ stdout: "Setup\n[answer] validation.backend=plannotator\nchanged\n" });
    assert.throws(
      () => reconcileGolden(plain, changed, "ts", base),
      /golden refused for claude\/cell \[ts\]: the question sequence differs from the stored fzf records/,
    );
    assert.deepEqual(contents(dir), before);
  });

  test("a missing tree.json.golden is refused, naming the case, and nothing is written", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    fs.rmSync(path.join(dir, "tree.json.golden"));
    const before = contents(dir);
    assert.throws(
      () => reconcileGolden(plain, ran({ stdout: "Setup\nchanged\n" }), "ts", base),
      /golden refused for claude\/cell \[ts\]: tree\.json\.golden is missing/,
    );
    assert.deepEqual(contents(dir), before);
  });

  test("a corrupted stdout.golden of a plain case comes back byte-identical", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const file = path.join(dir, "stdout.golden");
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, "CORRUPT\n");
    const others = contents(dir);
    assert.deepEqual(reconcileGolden(plain, ran(), "ts", base), [file]);
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual({ ...contents(dir), "stdout.golden": "" }, { ...others, "stdout.golden": "" });
    assert.doesNotThrow(() => compareGolden(plain, ran(), "ts", base));
  });

  test("a deleted stdout.golden is rewritten from the run", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const original = read(dir, "stdout.golden");
    fs.rmSync(path.join(dir, "stdout.golden"));
    assert.deepEqual(reconcileGolden(plain, ran(), "ts", base), [path.join(dir, "stdout.golden")]);
    assert.equal(read(dir, "stdout.golden"), original);
  });

  test("an output directory receives the rewritten file and the store stays untouched", () => {
    const base = store(plain, stored);
    const dir = dirOf(base, plain);
    const before = contents(dir);
    const out = tmp();
    const drifted = ran({ stdout: "Setup\n[answer] validation.backend=internal\nchanged\n" });
    assert.deepEqual(reconcileGolden(plain, drifted, "ts", base, out), [
      path.join(dirOf(out, plain), "stdout.golden"),
    ]);
    assert.equal(read(dirOf(out, plain), "stdout.golden"), "Setup\nchanged\n");
    assert.deepEqual(contents(dir), before);
  });
});
