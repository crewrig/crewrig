// Black-box tests of scripts/rules-split-ab.ts. Each child gets an explicit environment: CI is deleted
// for --dry-run cases and set to "true" for the refusal case; a claude stub on PATH fails the test if spawned.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.resolve(here, "..", "rules-split-ab.ts");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ab-runner-test-"));
const sentinel = path.join(tmp, "claude-was-spawned");
fs.mkdirSync(path.join(tmp, "bin"));
fs.writeFileSync(
  path.join(tmp, "bin", "claude"),
  `#!/bin/sh\necho spawned > '${sentinel}'\nexit 99\n`,
  { mode: 0o755 },
);
const toolsFile = path.join(tmp, "60-tools.md");
const memoryFile = path.join(tmp, "60-memory.md");
fs.writeFileSync(toolsFile, "# tools\n");
fs.writeFileSync(memoryFile, "# memory\n");
const rules = ["--arm-a-rule", toolsFile, "--arm-b-rule", toolsFile, "--arm-b-rule", memoryFile];

function run(args: string[], env: Record<string, string | undefined>) {
  const e: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${path.join(tmp, "bin")}${path.delimiter}${process.env.PATH}`,
    ...env,
  };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", runner, ...args],
    {
      encoding: "utf8",
      env: e as NodeJS.ProcessEnv,
      timeout: 30000,
    },
  );
}

describe("rules-split-ab runner", () => {
  test("--dry-run lists the plan and spawns nothing (CI unset)", () => {
    fs.rmSync(sentinel, { force: true });
    const r = run(["--dry-run", ...rules], { CI: undefined });
    assert.equal(r.status, 0, r.stderr);
    for (let n = 1; n <= 8; n++) assert.match(r.stdout, new RegExp(`scenario ${n}\\b`));
    assert.match(r.stdout, /arm A/);
    assert.match(r.stdout, /arm B/);
    // #2614: the alias is asked for; the id that answers is recorded per attempt
    assert.match(r.stdout, /model sonnet\b/);
    assert.doesNotMatch(r.stdout, /claude-sonnet-5-5/);
    assert.match(r.stdout, /--max-budget-usd 0\.6/);
    assert.match(r.stdout, /cap 12/);
    assert.equal(fs.existsSync(sentinel), false);
  });

  test("--dry-run is not affected by CI", () => {
    fs.rmSync(sentinel, { force: true });
    const r = run(["--dry-run", ...rules], { CI: "true" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(sentinel), false);
  });

  test("the dry-run passes --settings for scenario 2 only", () => {
    const r = run(["--dry-run", ...rules, "--worker-settings", "/w/worker.settings.json"], {
      CI: undefined,
    });
    const lines = r.stdout.split("\n").filter((l) => l.includes("--settings"));
    assert.ok(lines.length > 0);
    assert.ok(lines.every((l) => /scenario 2\b/.test(l)));
  });

  test("--auth-home real prints the isolation flags on every scenario; an unknown mode is exit 2", () => {
    const r = run(["--dry-run", ...rules, "--auth-home", "real"], { CI: undefined });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /auth: real HOME kept/);
    assert.doesNotMatch(r.stdout, /HOME=<scratch>\/home/);
    const lines = r.stdout.split("\n").filter((l) => l.startsWith("scenario "));
    assert.equal(lines.length, 16);
    assert.ok(
      lines.every((l) => l.includes("--setting-sources project,local") && l.includes("--settings")),
    );
    assert.equal(run(["--dry-run", ...rules, "--auth-home", "x"], { CI: undefined }).status, 2);
  });

  test("a paid run refuses a non-empty --out unless resuming, and spawns nothing", () => {
    fs.rmSync(sentinel, { force: true });
    const out = fs.mkdtempSync(path.join(tmp, "out-"));
    fs.writeFileSync(path.join(out, "old.txt"), "x");
    const r = run([...rules, "--out", out], { CI: undefined });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not empty/);
    assert.equal(fs.existsSync(sentinel), false);
    assert.equal(run(["--dry-run", ...rules, "--arms", "C"], { CI: undefined }).status, 2);
  });

  test("--scenarios narrows the plan", () => {
    const r = run(["--dry-run", ...rules, "--scenarios", "1,8"], { CI: undefined });
    assert.match(r.stdout, /scenario 1\b/);
    assert.match(r.stdout, /scenario 8\b/);
    assert.doesNotMatch(r.stdout, /scenario 2\b/);
  });

  test("a paid run under CI is refused with exit 3 and claude is never spawned", () => {
    fs.rmSync(sentinel, { force: true });
    const r = run([...rules, "--out", path.join(tmp, "out")], { CI: "true" });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /CI/);
    assert.equal(fs.existsSync(sentinel), false);
  });

  test("an unknown scenario is a usage error (exit 2)", () => {
    const r = run(["--dry-run", ...rules, "--scenarios", "9"], { CI: undefined });
    assert.equal(r.status, 2);
  });

  test("a missing rule file is a usage error (exit 2)", () => {
    const r = run(
      ["--dry-run", "--arm-a-rule", path.join(tmp, "nope.md"), "--arm-b-rule", toolsFile],
      { CI: undefined },
    );
    assert.equal(r.status, 2);
    assert.match(r.stderr, /nope\.md/);
  });

  test("--cap sets the cap (default 12), --approved-cap stays an alias, both together are refused", () => {
    const d = run(["--dry-run", ...rules, "--cap", "2.4"], { CI: undefined });
    assert.equal(d.status, 0, d.stderr);
    assert.match(d.stdout, /cap 2\.4 USD/);
    assert.match(run(["--dry-run", ...rules], { CI: undefined }).stdout, /cap 12 USD/);
    assert.equal(run(["--dry-run", ...rules, "--cap", "0"], { CI: undefined }).status, 2);
    assert.equal(
      run(["--dry-run", ...rules, "--cap", "2", "--approved-cap", "3"], { CI: undefined }).status,
      2,
    );
  });

  test("the plan lists only the selected arms, and states the projection seed", () => {
    const r = run(["--dry-run", ...rules, "--scenarios", "5", "--arms", "A", "--runs", "6"], {
      CI: undefined,
    });
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.split("\n").filter((l) => l.startsWith("scenario "));
    assert.equal(lines.length, 1);
    assert.match(lines[0] as string, /scenario 5 arm A/);
    assert.match(r.stdout, /6 runs per arm/);
    assert.match(r.stdout, /0\.113/);
  });

  test("--runs above 5 needs a single arm, and is at most 6", () => {
    assert.equal(run(["--dry-run", ...rules, "--runs", "6"], { CI: undefined }).status, 2);
    assert.equal(
      run(["--dry-run", ...rules, "--arms", "A", "--runs", "7"], { CI: undefined }).status,
      2,
    );
    assert.equal(
      run(["--dry-run", ...rules, "--arms", "A", "--runs", "6"], { CI: undefined }).status,
      0,
    );
  });

  test("an unknown option is a usage error (exit 2)", () => {
    assert.equal(run(["--bogus"], { CI: undefined }).status, 2);
  });
});

describe("a family refusal in a paid run keeps the ledger and the report (#2614)", () => {
  test("a wrong-family answer exits 4 with ledger.json and report.md on disk, the refused cost spent, and the id in the reason", () => {
    // a claude stub that answers with an Opus id and a 0.2 USD result event: the paid call the runner must refuse
    const bin = path.join(tmp, "bin-opus");
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, "claude"),
      `#!/bin/sh\necho '{"type":"assistant","message":{"id":"m1","model":"claude-opus-5","content":[{"type":"text","text":"hi"}]}}'\necho '{"type":"result","subtype":"success","is_error":false,"result":"ok","total_cost_usd":0.2}'\n`,
      { mode: 0o755 },
    );
    const out = path.join(tmp, "out-refused");
    const r = run([...rules, "--out", out, "--scenarios", "1"], {
      CI: undefined,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    });
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /s1-A1-try1.*claude-opus-5/);
    const ledger = JSON.parse(fs.readFileSync(path.join(out, "ledger.json"), "utf8")) as {
      spent: number;
      records: Array<{
        refused?: boolean;
        status: string;
        attempts: Array<{ model: string | null }>;
      }>;
    };
    assert.equal(ledger.spent, 0.2);
    assert.equal(ledger.records.length, 1);
    assert.equal(ledger.records[0]?.refused, true);
    assert.equal(ledger.records[0]?.status, "invalid");
    assert.equal(ledger.records[0]?.attempts[0]?.model, "claude-opus-5");
    assert.match(
      fs.readFileSync(path.join(out, "report.md"), "utf8"),
      /Run stopped:.*claude-opus-5/,
    );
  });
});
