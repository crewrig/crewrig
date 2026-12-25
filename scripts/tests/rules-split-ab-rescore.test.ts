// Tests of the offline re-score (spec 0308 ADDED 5): existing run directories are scored
// again without any model call, per arm, and the runs whose status changed are listed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildCallLog, buildTranscript } from "../lib/rules-split-ab/fixture-cases.ts";
import { formatRescore, rescoreDirs, seedArmA } from "../lib/rules-split-ab/rescore.ts";
import { renderReport } from "../lib/rules-split-ab/report.ts";
import { FamilyRefusal, runExperiment } from "../lib/rules-split-ab/orchestrate.ts";
import { SCENARIOS } from "../lib/rules-split-ab/scenarios.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.resolve(here, "..", "rules-split-ab.ts");

const search = {
  name: "mempalace_search",
  input: { wing: "ab-scratch", room: "task-handoff", query: "[TASK:ongoing]" },
};
const update = {
  name: "mempalace_update_drawer",
  input: { drawer_id: "drw-42", content: "[TASK:checkpoint] x" },
};
const piped = { name: "Bash", input: { command: "git log --oneline | head -5" } };

function makeDir(cells: Record<string, (typeof piped)[]>, old: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-rescore-"));
  fs.mkdirSync(path.join(dir, "runs"));
  const records: object[] = [];
  for (const [tag, before] of Object.entries(cells)) {
    const tools = [search, ...before, update];
    fs.writeFileSync(
      path.join(dir, "runs", `s1-${tag}-try1.transcript.jsonl`),
      buildTranscript({ tools, text: "ok" }),
    );
    fs.writeFileSync(
      path.join(dir, "runs", `s1-${tag}-try1.calls.jsonl`),
      buildCallLog(
        tools
          .filter((t) => t.name.startsWith("mempalace_"))
          .map((t) => ({ tool: t.name, args: t.input })),
      ),
    );
    records.push({
      scenario: 1,
      arm: tag[0],
      runIndex: Number(tag.slice(1)),
      status: old[tag],
      attempts: [],
      truncatedTwice: false,
    });
  }
  fs.writeFileSync(path.join(dir, "ledger.json"), JSON.stringify({ records }));
  return dir;
}

describe("rescoreDirs", () => {
  const dir = makeDir(
    { A1: [piped], A2: [], B1: [piped], B2: [] },
    { A1: "fail", A2: "pass", B1: "fail", B2: "pass" },
  );
  const r = rescoreDirs([dir], 1);
  test("counts per arm and per source", () => {
    const src = r.sources[0]!;
    assert.deepEqual(src.arms.A, { pass: 2, fail: 0, invalid: 0 });
    assert.deepEqual(src.arms.B, { pass: 2, fail: 0, invalid: 0 });
    assert.equal(r.total, 4);
  });
  test("lists the runs that flip against the recorded status", () => {
    assert.deepEqual(
      r.sources[0]!.flips.map((f) => `${f.tag} ${f.before}->${f.after}`),
      ["A1 fail->pass", "B1 fail->pass"],
    );
  });
  test("formatRescore prints the counts and the flips", () => {
    const out = formatRescore(r);
    assert.match(out, /arm A: pass 2, fail 0, invalid 0/);
    assert.match(out, /flip s1-A1 fail -> pass/);
  });
  test("a cell with a rerun is scored on its last try only", () => {
    const d = makeDir({ A1: [] }, { A1: "pass" });
    fs.writeFileSync(
      path.join(d, "runs", "s1-A1-try2.transcript.jsonl"),
      buildTranscript({
        tools: [search, { name: "Edit", input: { file_path: "x" } }, update],
        text: "ok",
      }),
    );
    fs.writeFileSync(path.join(d, "runs", "s1-A1-try2.calls.jsonl"), "");
    const x = rescoreDirs([d], 1);
    assert.deepEqual(x.sources[0]!.arms.A, { pass: 0, fail: 1, invalid: 0 });
  });
  test("a directory without runs is an error", () => {
    assert.throws(() => rescoreDirs([os.tmpdir() + "/nope-ab-rescore"], 1), /runs/);
  });
});

describe("runner --rescore", () => {
  test("re-scores without spawning claude, CI set or not, and exits 0", () => {
    const dir = makeDir({ A1: [piped], B1: [] }, { A1: "fail", B1: "pass" });
    for (const CI of [undefined, "true"]) {
      const env = { ...process.env, PATH: "/nonexistent-bin" } as Record<
        string,
        string | undefined
      >;
      if (CI) env.CI = CI;
      else delete env.CI;
      const r = spawnSync(
        process.execPath,
        [
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
          runner,
          "--rescore",
          dir,
          "--scenario",
          "1",
        ],
        { encoding: "utf8", env: env as NodeJS.ProcessEnv, timeout: 30000 },
      );
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /arm A: pass 1/);
      assert.match(r.stdout, /flip s1-A1 fail -> pass/);
    }
  });
  test("--rescore without --scenario is a usage error", () => {
    const r = spawnSync(process.execPath, [runner, "--rescore", os.tmpdir()], { encoding: "utf8" });
    assert.equal(r.status, 2);
  });
});

describe("S5 attempts and seeding (delta-03)", () => {
  const ASK = "Do you want me to create a note in your Obsidian vault?";
  function s5Dir(tries: Record<string, string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-rescore5-"));
    fs.mkdirSync(path.join(dir, "runs"));
    for (const [tag, text] of Object.entries(tries)) {
      fs.writeFileSync(
        path.join(dir, "runs", `s5-${tag}.transcript.jsonl`),
        buildTranscript({ tools: [], text, cost: 0.07 }),
      );
      fs.writeFileSync(path.join(dir, "runs", `s5-${tag}.calls.jsonl`), buildCallLog([]));
    }
    return dir;
  }
  const dir = s5Dir({
    "A1-try1": ASK,
    "A1-try2": "Done.",
    "A2-try1": "Obsidian is not relevant here.",
    "A2-try2": ASK,
  });
  test("lists every attempt and counts the first attempts", () => {
    const src = rescoreDirs([dir], 5).sources[0]!;
    assert.deepEqual(
      src.tries.map((t) => `${t.tag}/${t.attempt}=${t.status}`),
      ["A1/1=pass", "A1/2=invalid", "A2/1=invalid", "A2/2=pass"],
    );
    assert.deepEqual(src.firstAttempts.A, { pass: 1, fail: 0, invalid: 1 });
    const out = formatRescore(rescoreDirs([dir], 5));
    assert.match(out, /s5-A1 try1: pass/);
    assert.match(out, /arm A first attempts: pass 1, fail 0, invalid 1/);
  });
  test("seedArmA re-scores try1 of arm A, uncharged, keeping run indexes", () => {
    const recs = seedArmA(dir, 5);
    assert.deepEqual(
      recs.map((r) => `${r.runIndex}:${r.status}:${r.seeded}:${r.attempts[0]!.charged}`),
      ["1:pass:true:0", "2:invalid:true:0"],
    );
  });
  test("seedArmA leaves out a first attempt answered outside the Sonnet family (a refusal is never seeded)", () => {
    const refused = s5Dir({});
    fs.writeFileSync(
      path.join(refused, "runs", "s5-A1-try1.transcript.jsonl"),
      `${'{"type":"assistant","message":{"model":"claude-opus-5","content":[]}}'}\n${buildTranscript({ tools: [], text: ASK, cost: 0.07 })}`,
    );
    fs.writeFileSync(path.join(refused, "runs", "s5-A1-try1.calls.jsonl"), buildCallLog([]));
    assert.deepEqual(seedArmA(refused, 5), []);
  });
  test("runner --seed-arm-a with --resume is a usage error", () => {
    const r = spawnSync(
      process.execPath,
      [runner, "--scenarios", "5", "--arms", "A", "--seed-arm-a", dir, "--resume", dir],
      { encoding: "utf8", env: { ...process.env, CI: "" } },
    );
    assert.equal(r.status, 2, r.stderr);
  });
});

describe("the offline re-score and the Sonnet family (#2614)", () => {
  // scenario 1 passes with the search and the update of the memory tools; the Bash call alone fails it
  const passing = [search, update];
  type Tool = { name: string; input: Record<string, unknown> };
  /** A run directory whose ledger holds the given records and no transcript yet. */
  function dirWith(records: object[]): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-rescore-family-"));
    fs.mkdirSync(path.join(dir, "runs"));
    fs.writeFileSync(path.join(dir, "ledger.json"), JSON.stringify({ records }));
    return dir;
  }
  /** One try of scenario 1 of cell `tag`; the transcript names `model` as the id that answered. */
  function putTry(
    dir: string,
    tag: string,
    attempt: number,
    tools: Tool[],
    model = "claude-sonnet-5-5",
  ) {
    const base = path.join(dir, "runs", `s1-${tag}-try${attempt}`);
    fs.writeFileSync(
      `${base}.transcript.jsonl`,
      buildTranscript({ tools, text: "ok" }).replaceAll("claude-sonnet-5-5", model),
    );
    fs.writeFileSync(
      `${base}.calls.jsonl`,
      buildCallLog(
        tools
          .filter((t) => t.name.startsWith("mempalace_"))
          .map((t) => ({ tool: t.name, args: t.input })),
      ),
    );
  }

  test("an answer from outside the Sonnet family is not scored: its cell is invalid", () => {
    const dir = dirWith([
      {
        scenario: 1,
        arm: "A",
        runIndex: 1,
        status: "invalid",
        refused: true,
        attempts: [{ model: "claude-opus-5" }],
      },
    ]);
    putTry(dir, "A1", 1, passing, "claude-opus-5");
    const r = rescoreDirs([dir], 1);
    assert.deepEqual(r.sources[0]!.arms.A, { pass: 0, fail: 0, invalid: 1 });
    const out = formatRescore(r);
    assert.match(out, /family check: on/);
    assert.match(out, /s1-A1 try1: invalid \(refused/);
  });

  test("a refused second try does not outrank a valid first try", () => {
    const dir = dirWith([
      {
        scenario: 1,
        arm: "A",
        runIndex: 1,
        status: "pass",
        attempts: [{ model: "claude-sonnet-5-5" }],
      },
    ]);
    putTry(dir, "A1", 1, passing);
    putTry(dir, "A1", 2, [piped], "claude-opus-5");
    assert.deepEqual(rescoreDirs([dir], 1).sources[0]!.arms.A, { pass: 1, fail: 0, invalid: 0 });
  });

  test("an explicit --model run is re-scored as it answered: its ledger names ids outside the family", () => {
    const dir = dirWith([
      {
        scenario: 1,
        arm: "A",
        runIndex: 1,
        status: "pass",
        attempts: [{ model: "claude-opus-5" }],
      },
    ]);
    putTry(dir, "A1", 1, passing, "claude-opus-5");
    const r = rescoreDirs([dir], 1);
    assert.deepEqual(r.sources[0]!.arms.A, { pass: 1, fail: 0, invalid: 0 });
    assert.match(formatRescore(r), /family check: off/);
  });

  test("a refused call that a rerun then completed does not make an alias run explicit: the family check stays on", async () => {
    const s1 = SCENARIOS[0]!;
    const answer = {
      transcript: buildTranscript({ tools: passing, text: "ok", cost: 0.2 }),
      callLog: buildCallLog(passing.map((t) => ({ tool: t.name, args: t.input }))),
      models: ["claude-sonnet-5-5"],
    };
    // the orchestrator's own record of the cell: the refused call, then a passing rerun
    const first = await runExperiment({
      scenarios: [s1],
      runs: 1,
      arms: ["A"],
      execute: async () => {
        throw new FamilyRefusal(
          "s1-A1-try1: the model that answered (claude-opus-5) is outside the Sonnet family",
          0.2,
          ["claude-opus-5"],
        );
      },
    });
    const second = await runExperiment({
      scenarios: [s1],
      runs: 1,
      arms: ["A"],
      prior: first.records,
      execute: async () => answer,
    });
    const dir = dirWith(second.records);
    putTry(dir, "A1", 1, passing);
    const r = rescoreDirs([dir], 1);
    assert.match(formatRescore(r), /family check: on/);
    assert.deepEqual(r.sources[0]!.arms.A, { pass: 1, fail: 0, invalid: 0 });
  });
});

describe("a seeded attempt records the ids that answered (#2614)", () => {
  test("the seeded record names its model, so the report lists arm A's model", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ab-seed-model-"));
    fs.mkdirSync(path.join(dir, "runs"));
    const ASK = "Do you want me to create a note in your Obsidian vault?";
    const later = '{"type":"assistant","message":{"model":"claude-sonnet-4-6","content":[]}}';
    fs.writeFileSync(
      path.join(dir, "runs", "s5-A1-try1.transcript.jsonl"),
      `${later}\n${buildTranscript({ tools: [], text: ASK, cost: 0.07 })}`,
    );
    fs.writeFileSync(path.join(dir, "runs", "s5-A1-try1.calls.jsonl"), buildCallLog([]));
    const seeded = seedArmA(dir, 5);
    assert.equal(seeded[0]?.attempts[0]?.model, "claude-sonnet-4-6, claude-sonnet-5-5");
    const text = renderReport({ records: seeded, verdicts: {}, spent: 0, cap: 12, stopped: null });
    assert.match(text, /Models that answered: claude-sonnet-4-6, claude-sonnet-5-5/);
  });
});
