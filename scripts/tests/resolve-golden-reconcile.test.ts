// resolve-golden-reconcile.test.ts — the reconcile of the golden stores (spec 0262 R17; #2139), on
// synthetic outcomes and temporary stores, on any OS: nothing here runs a shell or `yq`.
//   B (restore): a corrupted stored entry that the twin still matches is rewritten byte-identical, and
//     the entries that pass are not touched.
//   C (refusal): a documented row whose case drifts, an absent group that would store merge documents
//     (the organisation and mutation shapes), an absent group under a documented row, and a frozen key
//     with no twin value are refused, each naming its case, and nothing is written for them.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { frozen } from "./lib/component-resolve-golden.ts";
import { readLedger } from "./lib/golden-reconcile.ts";
import { reconcileGroup } from "./lib/model-resolve-golden.ts";
import { RESOLVE_DOCUMENTED } from "./lib/resolve-documented.ts";
import type { Outcome, ResolveCase } from "./lib/shell-resolve-harness.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "resolve-reconcile-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let made = 0;
/** A fresh directory under the OS temporary directory: a store, or a merge directory. */
const scratch = (name: string): string => {
  const dir = path.join(tmp, `${name}-${made++}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const outcome = (over: Partial<Outcome> = {}): Outcome => ({
  offeringId: "sonnet",
  nativeValue: "claude-sonnet",
  fmLines: ["model: sonnet"],
  prose: "",
  diagLines: [],
  handle: "<MERGE>/model-mappings/claude.yml",
  stderr: [],
  derivedBefore: 0,
  derivedAfter: 0,
  ...over,
});
const caseOf = (label: string, mergeDir?: string): ResolveCase => ({
  label,
  repoDir: tmp,
  agent: "probe",
  source: path.join(tmp, "probe.md"),
  target: "claude",
  ...(mergeDir === undefined ? {} : { mergeDir }),
});
const json = (value: unknown): string => `${JSON.stringify(value, null, 1)}\n`;
const readText = (file: string): string => fs.readFileSync(file, "utf8");
/** The shell's bash `[` diagnostic for an overflowing `context` (the documented row's clause). */
const BASH_INTEGER = "/w/model-resolve.sh: line 9: [: x: integer expression expected";

/** Set or unset one environment variable. */
function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

/** Run `fn` in reconcile mode (with a ledger directory, when given), then restore the environment. */
function reconciling<T>(fn: () => T, ledger?: string): T {
  const [mode, saved] = [
    process.env["MODEL_RESOLVE_GOLDEN_REGEN"],
    process.env["GOLDEN_RECONCILE_LEDGER"],
  ];
  setEnv("MODEL_RESOLVE_GOLDEN_REGEN", "1");
  setEnv("GOLDEN_RECONCILE_LEDGER", ledger);
  try {
    return fn();
  } finally {
    setEnv("MODEL_RESOLVE_GOLDEN_REGEN", mode);
    setEnv("GOLDEN_RECONCILE_LEDGER", saved);
  }
}

describe("resolve goldens: reconcileGroup restores and refuses", () => {
  test("B: a corrupted plain entry comes back byte-identical, and the other entries are untouched", () => {
    const dir = scratch("restore");
    const cases = [caseOf("plain/claude"), caseOf("plain/gemini")];
    const twin = [outcome(), outcome({ offeringId: "opus" })];
    const file = path.join(dir, "resolve-conformance.json.golden");
    assert.deepEqual(reconcileGroup(cases, "conformance/restore", twin, [], dir), []);
    const original = readText(file);
    const stored = JSON.parse(original) as Record<string, { outcomes: Record<string, Outcome> }>;
    const group = stored["restore"] as { outcomes: Record<string, Outcome> };
    group.outcomes["plain/claude"] = { ...outcome(), offeringId: "corrupted" };
    fs.writeFileSync(file, json(stored));
    assert.deepEqual(reconcileGroup(cases, "conformance/restore", twin, [], dir), []);
    assert.equal(readText(file), original);
  });

  test("B: a plain entry the twin matches is kept byte-identical (no write at all)", () => {
    const dir = scratch("keep");
    const cases = [caseOf("plain/claude")];
    const twin = [outcome()];
    const file = path.join(dir, "resolve-conformance.json.golden");
    reconcileGroup(cases, "conformance/keep", twin, [], dir);
    const before = fs.statSync(file).mtimeMs;
    const text = readText(file);
    assert.deepEqual(reconcileGroup(cases, "conformance/keep", twin, [], dir), []);
    assert.equal(readText(file), text);
    assert.equal(fs.statSync(file).mtimeMs, before);
  });

  test("B: an absent plain group with an empty merge directory is created from the twin", () => {
    const dir = scratch("create");
    const merge = scratch("create-merge");
    const cases = [caseOf("plain/claude", merge)];
    assert.deepEqual(reconcileGroup(cases, "conformance/fresh", [outcome()], [], dir), []);
    const stored = JSON.parse(
      readText(path.join(dir, "resolve-conformance.json.golden")),
    ) as unknown;
    assert.deepEqual(stored, { fresh: { outcomes: { "plain/claude": outcome() }, files: {} } });
  });

  test("C: a documented row whose case drifts is refused, naming the case; the passing one is kept", () => {
    const dir = scratch("drift");
    const file = path.join(dir, "resolve-conformance.json.golden");
    const [drift, pass] = ["extra/x_context#2/claude", "extra/x_rank_nonnumeric#0/claude"];
    const cases = [caseOf(drift), caseOf(pass)];
    // both stored diagnostics are the documented bash `[` line; the drifted case changes `offeringId`
    fs.writeFileSync(
      file,
      json({
        drift: {
          outcomes: {
            [drift]: outcome({ offeringId: "opus", stderr: [BASH_INTEGER] }),
            [pass]: outcome({ stderr: [BASH_INTEGER] }),
          },
          files: {},
        },
      }),
    );
    const before = readText(file);
    const twin = [outcome({ offeringId: "sonnet" }), outcome()];
    const refusals = reconcileGroup(cases, "conformance/drift", twin, RESOLVE_DOCUMENTED, dir);
    assert.equal(refusals.length, 1, refusals.join("\n"));
    assert.match(
      refusals[0] ?? "",
      /conformance\/drift: extra\/x_context#2\/claude: documented row/,
    );
    assert.equal(readText(file), before);
  });

  test("C: an absent group under a documented row is refused and nothing is written", () => {
    const dir = scratch("absent-row");
    const refusals = reconcileGroup(
      [caseOf("extra/x_context#2/claude")],
      "conformance/absent-row",
      [outcome()],
      RESOLVE_DOCUMENTED,
      dir,
    );
    assert.equal(refusals.length, 1);
    assert.match(refusals[0] ?? "", /the group is absent/);
    assert.equal(fs.existsSync(path.join(dir, "resolve-conformance.json.golden")), false);
  });

  test("C: an absent organisation or mutation group whose twin writes merge documents is refused", () => {
    for (const id of ["org/xo_new", "mutation/O2_replace"]) {
      const dir = scratch("merge");
      const merge = scratch("merge-twin");
      fs.mkdirSync(path.join(merge, "0123abcd"));
      fs.writeFileSync(path.join(merge, "0123abcd", "claude.yml"), "core: {}\n");
      fs.writeFileSync(path.join(merge, ".merges"), "mapping-merge\tclaude\n");
      const refusals = reconcileGroup([caseOf("xo/claude", merge)], id, [outcome()], [], dir);
      assert.equal(refusals.length, 1, id);
      assert.equal(
        refusals[0],
        `${id}: xo/claude: would store merge documents: the shell's yq output has no TypeScript form`,
      );
      const file = id.startsWith("org/")
        ? "resolve-org.json.golden"
        : "resolve-mutation.json.golden";
      assert.equal(fs.existsSync(path.join(dir, file)), false, id);
    }
  });

  test("C: a refusal is recorded in the ledger with its case and reason", () => {
    const dir = scratch("ledger");
    const ledger = scratch("ledger-dir");
    const file = path.join(dir, "resolve-conformance.json.golden");
    fs.writeFileSync(
      file,
      json({
        ledger: {
          outcomes: {
            "extra/x_context#2/claude": outcome({ offeringId: "opus", stderr: [BASH_INTEGER] }),
          },
          files: {},
        },
      }),
    );
    const refusals = reconciling(
      () =>
        reconcileGroup(
          [caseOf("extra/x_context#2/claude")],
          "conformance/ledger",
          [outcome()],
          RESOLVE_DOCUMENTED,
          dir,
        ),
      ledger,
    );
    assert.equal(refusals.length, 1);
    const entries = readLedger(ledger);
    assert.deepEqual(
      entries.filter((e) => e[0] === "REFUSE").map((e) => [e[1], e[2]]),
      [[file, "extra/x_context#2/claude"]],
    );
  });
});

describe("component goldens: frozen keeps, rewrites with the twin value, and refuses without one", () => {
  const roots = { "<TMP>": tmp };
  const store = (dir: string): string => path.join(dir, "component-resolve.json.golden");

  test("a key whose stored value holds the twin value is kept byte-identical", () => {
    const dir = scratch("frozen-keep");
    reconciling(() => frozen("component-resolve", "keep", roots, { out: "a" }, dir));
    const text = readText(store(dir));
    const got = reconciling(() =>
      frozen<{ out: string }>("component-resolve", "keep", roots, { out: "a" }, dir),
    );
    assert.deepEqual(got, { out: "a" });
    assert.equal(readText(store(dir)), text);
  });

  test("B: a corrupted key is rewritten with the twin value, the other fields kept", () => {
    const dir = scratch("frozen-restore");
    reconciling(() => frozen("component-resolve", "restore", roots, { out: "a", err: "" }, dir));
    const original = readText(store(dir));
    fs.writeFileSync(store(dir), original.replace('"out": "a"', '"out": "corrupted"'));
    reconciling(() => frozen("component-resolve", "restore", roots, { out: "a" }, dir));
    assert.equal(readText(store(dir)), original);
  });

  test("a stored value that differs from the twin is rewritten with it, paths scrubbed", () => {
    const dir = scratch("frozen-rewrite");
    reconciling(() => frozen("component-resolve", "rewrite", roots, { out: `${tmp}/x` }, dir));
    assert.match(readText(store(dir)), /"out": "<TMP>\/x"/);
    const got = frozen<{ out: string }>("component-resolve", "rewrite", roots, undefined, dir);
    assert.deepEqual(got, { out: `${tmp}/x` });
  });

  test("C: a key with no twin value is refused when absent, naming the case; nothing is written", () => {
    const dir = scratch("frozen-refuse");
    assert.throws(
      () =>
        reconciling(() => frozen("component-resolve", "NON_OBJECT_SERVER", roots, undefined, dir)),
      /component-resolve: NON_OBJECT_SERVER: no stored value and no twin value/,
    );
    assert.equal(fs.existsSync(store(dir)), false);
  });

  test("C: a stored key without a twin value is returned as stored and not rewritten", () => {
    const dir = scratch("frozen-stored");
    reconciling(() => frozen("component-resolve", "stored", roots, { out: "a" }, dir));
    const text = readText(store(dir));
    const got = reconciling(() =>
      frozen<{ out: string }>("component-resolve", "stored", roots, undefined, dir),
    );
    assert.deepEqual(got, { out: "a" });
    assert.equal(readText(store(dir)), text);
  });

  test("a function expected receives the stored value and sets only what it returns", () => {
    const dir = scratch("frozen-fn");
    reconciling(() => frozen("component-resolve", "fn", roots, { out: "a", err: "x" }, dir));
    const text = readText(store(dir));
    const seen: unknown[] = [];
    const got = reconciling(() =>
      frozen<{ out: string; err: string }>(
        "component-resolve",
        "fn",
        roots,
        (stored) => {
          seen.push(stored);
          return { out: "a", err: stored?.err ?? "" };
        },
        dir,
      ),
    );
    assert.deepEqual(seen, [{ out: "a", err: "x" }]);
    assert.deepEqual(got, { out: "a", err: "x" });
    assert.equal(readText(store(dir)), text);
  });
});
