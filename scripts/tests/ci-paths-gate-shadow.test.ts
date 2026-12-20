// Spec 0325 R1, R5: the shadow block of `ci-paths-gate.ts --all --json`. On pull_request the JSON carries a
// `shadow` block beside `selected`; on any other event it does not; the shadow never changes `selected` or
// $GITHUB_OUTPUT; a timeout or a throw sets `shadow.error` and the script still exits 0.
// Fixtures live in mkdtemp git repositories (test-select-fixtures.ts).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { shadowBlock, shadowTimeoutMs } from "../lib/ci-paths-gate/shadow.ts";
import { baseFiles, commitChange, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "ci-paths-gate.ts");
const IDS = ["lin-a", "lin-b", "lin-c", "windows-a", "bare"];

interface Doc {
  selected: string;
  event: string;
  failOpen?: string;
  decisions: Record<string, boolean>;
  shadow?: {
    decisions: Record<string, boolean>;
    files: Record<string, string[] | "all">;
    reasons: Record<string, string[]>;
    gaps: Record<string, number>;
    error?: string;
  };
}
interface Run {
  status: number | null;
  stdout: string;
  doc: Doc;
  output: string;
}

/** A repository whose head commit changes `change`, with the gate run for `event` against it. */
function fixture(
  change: Record<string, string> = { "docs/readme.md": "v2\n" },
  base = baseFiles(),
) {
  const dir = makeRepo(base);
  commitChange(dir, change);
  return dir;
}
function runGate(dir: string, event: string, env: Record<string, string> = {}, before = ""): Run {
  const out = path.join(dir, `.gh-output-${event}-${Math.random().toString(36).slice(2)}`);
  const args = [
    "--all",
    "--json",
    "--event",
    event,
    ...(before === "" ? [] : ["--before", before]),
  ];
  const base = plainEnv();
  for (const k of Object.keys(base)) if (/^(GITHUB_|GATE_|TEST_SELECT_)/.test(k)) delete base[k];
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, ...args],
    { cwd: dir, encoding: "utf8", env: { ...base, ...env, REPO_DIR: dir, GITHUB_OUTPUT: out } },
  );
  const output = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  return { status: r.status, stdout: r.stdout, doc: JSON.parse(r.stdout) as Doc, output };
}

test("pull_request: the shadow block decides every capability with an entry, a windows-* one included", () => {
  const dir = fixture({ "scripts/lib/a.ts": 'import "./shared.ts";\nexport const a = 2;\n' });

  const r = runGate(dir, "pull_request");

  assert.equal(r.status, 0);
  assert.ok(r.doc.shadow, "a shadow block");
  assert.equal(r.doc.shadow.error, undefined);
  assert.deepEqual(Object.keys(r.doc.shadow.decisions).sort(), [...IDS].sort());
  assert.equal(r.doc.shadow.decisions["windows-a"], false);
  assert.equal(r.doc.shadow.decisions["lin-a"], true);
  assert.deepEqual(r.doc.shadow.reasons["lin-a"], ["closure"]);
  assert.deepEqual(
    Object.keys(r.doc.shadow.files),
    ["lin-a"],
    "files for the selected capabilities only",
  );
  assert.equal(typeof r.doc.shadow.gaps["lin-a"], "number", "gaps is a count");
});

test("pull_request: a windows-* capability is selected by its own closure", () => {
  const dir = fixture({ "scripts/lib/w.ts": 'import "./shared.ts";\nexport const w = 2;\n' });

  const r = runGate(dir, "pull_request");

  assert.equal(r.doc.shadow?.decisions["windows-a"], true);
  assert.equal(r.doc.shadow?.decisions["lin-a"], false);
});

test("push, merge_group and schedule carry no shadow block, and the timeout setting does not touch them", () => {
  const dir = fixture();
  const before = spawnSync("git", ["rev-parse", "HEAD^1"], {
    cwd: dir,
    encoding: "utf8",
    env: plainEnv(),
  }).stdout.trim();

  for (const [event, b] of [
    ["push", before],
    ["merge_group", ""],
    ["schedule", ""],
  ] as const) {
    const plain = runGate(dir, event, {}, b);
    const tiny = runGate(dir, event, { TEST_SELECT_TIMEOUT_MS: "1" }, b);

    assert.equal(plain.status, 0, event);
    assert.ok(!("shadow" in plain.doc), event);
    assert.deepEqual(Object.keys(plain.doc).sort(), ["decisions", "event", "selected"], event);
    assert.equal(tiny.stdout, plain.stdout, `${event}: identical output`);
    assert.equal(tiny.output, plain.output, `${event}: identical $GITHUB_OUTPUT`);
  }
});

test("selected and $GITHUB_OUTPUT are byte-identical with the shadow, without it (timeout) and after a throw", () => {
  const dir = fixture();
  const withShadow = runGate(dir, "pull_request");
  const cut = runGate(dir, "pull_request", { TEST_SELECT_TIMEOUT_MS: "1" });
  const broken = fixture(
    { "docs/readme.md": "v2\n" },
    { ...baseFiles(), "scripts/lib/shared.ts": "// test-select: loads\nawait import(x);\n" },
  );
  const thrown = runGate(broken, "pull_request");

  assert.equal(withShadow.doc.shadow?.error, undefined);
  assert.equal(cut.doc.shadow?.error, "timeout");
  assert.equal(withShadow.doc.selected, ",bare,");
  assert.equal(cut.doc.selected, withShadow.doc.selected);
  assert.equal(thrown.doc.selected, withShadow.doc.selected);
  assert.equal(cut.output, withShadow.output);
  assert.equal(thrown.output, withShadow.output);
  assert.equal(withShadow.output, "selected=,bare,\n");
  assert.deepEqual(cut.doc.decisions, withShadow.doc.decisions);
});

test("R17: selected stays the glob decision when the shadow differs, and $GITHUB_OUTPUT carries it", () => {
  const dir = fixture({ "scripts/lib/a.ts": 'import "./shared.ts";\nexport const a = 2;\n' });

  const r = runGate(dir, "pull_request");

  assert.equal(r.status, 0);
  assert.equal(r.doc.shadow?.decisions["lin-a"], true, "the closure selects lin-a");
  assert.equal(r.doc.decisions["lin-a"], false, "the glob does not");
  assert.equal(r.doc.selected, ",");
  assert.equal(r.output, "selected=,\n");
});

test("a timeout sets shadow.error to timeout with an empty block, exit 0, selected unchanged", () => {
  const r = runGate(fixture(), "pull_request", { TEST_SELECT_TIMEOUT_MS: "1" });

  assert.equal(r.status, 0);
  assert.deepEqual(r.doc.shadow, {
    decisions: {},
    files: {},
    reasons: {},
    gaps: {},
    error: "timeout",
  });
  assert.equal(r.doc.selected, ",bare,");
});

test("a throw of the builder selects every capability with the reason fail-safe, sets shadow.error, exit 0", () => {
  const broken = fixture(undefined, {
    ...baseFiles(),
    "scripts/lib/shared.ts": "// test-select: loads\nawait import(x);\n",
  });

  const r = runGate(broken, "pull_request");

  assert.equal(r.status, 0);
  assert.match(r.doc.shadow?.error ?? "", /names no glob/);
  assert.deepEqual(Object.keys(r.doc.shadow?.decisions ?? {}).sort(), [...IDS].sort());
  for (const id of IDS) {
    assert.equal(r.doc.shadow?.decisions[id], true, id);
    assert.ok(r.doc.shadow?.reasons[id]?.includes("fail-safe"), id);
  }
  assert.equal(r.doc.selected, ",bare,");
});

test("TEST_SELECT_TIMEOUT_MS: a positive integer, else the default", () => {
  assert.equal(shadowTimeoutMs({ TEST_SELECT_TIMEOUT_MS: "250" }), 250);
  for (const bad of ["", "0", "-5", "1.5", "abc"])
    assert.equal(shadowTimeoutMs({ TEST_SELECT_TIMEOUT_MS: bad }), 10_000, bad);
  assert.equal(shadowTimeoutMs({}), 10_000);
});

/** A worker file in a mkdtemp directory, and the shadow block it yields. */
async function stub(source: string, timeoutMs = 300) {
  const dir = makeRepo({ "w.mjs": source });
  return shadowBlock({
    repo: dir,
    event: "push",
    before: "",
    timeoutMs,
    workerFile: path.join(dir, "w.mjs"),
  });
}

test("a worker that blocks forever is cut at the timeout", async () => {
  const t0 = Date.now();

  const block = await stub("while (true) {}\n");

  assert.equal(block.error, "timeout");
  assert.deepEqual(block.decisions, {});
  assert.ok(Date.now() - t0 < 5000, "returned near the timeout, not after the worker");
});

test("a worker that throws, reports an error or exits yields shadow.error, never a rejection", async () => {
  const thrown = await stub("throw new Error('boom\\nsecond line');\n");
  const reported = await stub(
    "import { parentPort } from 'node:worker_threads'; parentPort.postMessage({ ok: false, error: 'bad input' });\n",
  );
  const exited = await stub("process.exit(3);\n");

  assert.equal(thrown.error, "boom");
  assert.equal(reported.error, "bad input");
  assert.equal(exited.error, "worker exited with code 3");
});
