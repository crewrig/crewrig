// Spec 0283 R5/R6: the path gate, ci-cache-guard --capability/--print-key and the ci-job action.
// Fixtures live in mkdtemp directories only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { cacheKey } from "../lib/ci-cache-guard/key.ts";
import { decide } from "../lib/ci-paths-gate/gate.ts";
import { writeReferenceDir } from "./lib/ci-reference-fixtures.ts";

const ok = (out: string) => async () => out;
const G = { "pull-request": ["a/**"], push: ["a/**"] };

test("pull_request: match and no match", async () => {
  assert.equal((await decide("x", "pull_request", "", G, ok("a/f\nb/g\n"))).changed, true);
  assert.equal((await decide("x", "pull_request", "", G, ok("b/g\n"))).changed, false);
});
test("no base and missing before fail open with a reason", async () => {
  const d = await decide("x", "push", "0".repeat(40), G, ok(""));
  assert.deepEqual([d.changed, d.failOpen], [true, "no base commit"]);
  const fail = async (a: string[]) => {
    if (a[0] === "diff" || a[0] === "fetch") throw new Error("boom");
    if (a[0] === "rev-parse") return "other";
    throw new Error("missing");
  };
  const d2 = await decide("x", "push", "abc123", G, fail);
  assert.equal(d2.changed, true);
  assert.match(d2.failOpen ?? "", /not fetchable/);
});
test("schedule and no paths are always true; unsupported glob throws", async () => {
  assert.equal((await decide("x", "schedule", "", G)).changed, true);
  assert.equal((await decide("x", "workflow_dispatch", "", G)).changed, true);
  assert.equal((await decide("x", "pull_request", "", {}, ok("z"))).changed, true);
  await assert.rejects(decide("x", "pull_request", "", { "pull-request": ["a/{b,c}"] }, ok("z")));
});

const REF = `capabilities:
  - id: demo
    name: "Demo"
    trigger:
      - on: pull-request
        branches: [main]
    portability: portable
    paths:
      - "a/**"
    cache:
      env: [FOO]
    command:
      - echo hi
`;
function repo(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "gate-"));
  fs.mkdirSync(path.join(d, "ci"));
  fs.mkdirSync(path.join(d, "a"));
  writeReferenceDir(d, REF);
  fs.writeFileSync(path.join(d, "a/f.txt"), "hello");
  return d;
}
// The gate reads GITHUB_OUTPUT and the event variables; a CI runner sets them, so scrub every
// GITHUB_* and GATE_* variable to keep the stdout assertions hermetic on any host.
const hermeticEnv = (env: Record<string, string>): NodeJS.ProcessEnv => {
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^(GITHUB_|GATE_)/.test(k)) delete base[k];
  return { ...base, ...env };
};
const cli = (script: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", path.resolve(script), ...args],
    { cwd, encoding: "utf8", env: { ...hermeticEnv(env), REPO_DIR: cwd } },
  );

test("cli: any other event runs the job, unsupported glob exit 2, retired shadow flag", () => {
  const d = repo();
  for (const event of ["schedule", "workflow_dispatch"]) {
    const a = cli("scripts/ci-paths-gate.ts", ["--capability", "demo", "--event", event], d);
    assert.match(a.stdout, /changed=true/, event);
  }
  const b = cli(
    "scripts/ci-paths-gate.ts",
    ["--capability", "demo", "--event", "schedule", "--filter-result", "true"],
    d,
  );
  assert.equal(b.status, 2);
  writeReferenceDir(d, REF.replace('"a/**"', '"a/{b,c}"'));
  const c = cli("scripts/ci-paths-gate.ts", ["--capability", "demo", "--event", "pull_request"], d);
  assert.equal(c.status, 2);
});

test("cache guard: --print-key equals the --key-files hash and --capability resolves the lists", () => {
  const d = repo();
  const direct = cacheKey({ keyFiles: "a/**", keyEnv: "FOO", args: [], cwd: d, env: { FOO: "1" } });
  const p = cli(
    "scripts/ci-cache-guard.ts",
    ["--key-files", "a/**", "--key-env", "FOO", "--print-key"],
    d,
    { FOO: "1" },
  );
  assert.equal(p.stdout.trim(), direct);
  const c = cli("scripts/ci-cache-guard.ts", ["--capability", "demo", "--print-key"], d, {
    FOO: "1",
  });
  assert.equal(c.stdout.trim(), direct);
  const m = cli(
    "scripts/ci-cache-guard.ts",
    ["--capability", "demo", "--key-files", "x", "--print-key"],
    d,
  );
  assert.equal(m.status, 2);
});

test("ci-job action: inputs, step order, gated cancel step, no || true", () => {
  const t = fs.readFileSync(".github/actions/ci-job/action.yml", "utf8");
  for (const i of ["id:", "node:", "install:", "gate:", "task:", "cache:"])
    assert.ok(t.includes(`\n  ${i}`), i);
  assert.ok(!t.includes("shadow"), "shadow mode is retired");
  const order = [
    "actions/setup-node",
    "ci-paths-gate.ts",
    "setup-task",
    "npm ci",
    "node-floor-guard",
    'task "ci:',
    "cancel-on-failure",
  ];
  let at = -1;
  for (const o of order) {
    const n = t.indexOf(o, at + 1);
    assert.ok(n > at, `${o} out of order`);
    at = n;
  }
  assert.match(
    t,
    /node-version: \$\{\{ inputs\.node \}\}\n\s+cache: \$\{\{ inputs\.install != 'none' && 'npm' \|\| '' \}\}/,
    "setup-node caches npm unless install is none",
  );
  assert.match(
    t,
    /run == 'true' && failure\(\)\n\s+uses: \.\/\.github\/actions\/cancel-on-failure/,
  );
  assert.ok(!/\|\|\s*true/.test(t));
});

test("ci-job action: no expression inside a run script, one production install (i2-F1, i2-F2)", () => {
  const t = fs.readFileSync(".github/actions/ci-job/action.yml", "utf8");
  // i2-F2: every inputs.*/steps.* value reaches a `run:` through env:, never interpolated.
  const lines = t.split("\n");
  for (const [i, line] of lines.entries()) {
    const m = /^(\s*)run: (\|)?(.*)$/.exec(line);
    if (!m) continue;
    const indent = (m[1] ?? "").length;
    const body = [m[3] ?? ""];
    if (m[2]) {
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j] ?? "";
        if (l.trim() !== "" && l.length - l.trimStart().length <= indent) break;
        body.push(l);
      }
    }
    assert.ok(!body.join("\n").includes("${{"), `expression interpolated in run at line ${i + 1}`);
  }
  // i2-F1: the pre-gate production install is the only one; omit-dev adds no second install.
  const prod = t.match(/run: npm ci --omit=dev --workspaces=false/g) ?? [];
  assert.equal(prod.length, 1, "exactly one production install");
  assert.ok(
    t.indexOf("npm ci --omit=dev") < t.indexOf("ci-paths-gate.ts"),
    "the production install precedes the gate",
  );
});

test("ci-job action: gate false leaves decide run=true and runs the production install once", () => {
  const t = fs.readFileSync(".github/actions/ci-job/action.yml", "utf8");
  assert.match(t, /\n {2}gate:\n[\s\S]*?default: "true"\n/);
  assert.match(t, /\n {2}install:\n[\s\S]*?default: omit-dev\n/);
  // The gate step is skipped only when the gate is off or the mode is setup (spec 0049 R33 modes); decide runs in
  // modes full and run, and always reads inputs.gate. A mode-run member reaches decide after a failed sibling.
  assert.match(
    t,
    /- id: gate\n\s+if: \$\{\{ !cancelled\(\) && \(inputs\.mode == 'run' \|\| success\(\)\) && inputs\.mode != 'setup' && inputs\.gate != 'false' \}\}\n/,
  );
  const i = t.indexOf("- id: decide\n");
  assert.ok(i > 0, "decide step exists");
  const step = t.slice(i, t.indexOf("\n    - ", i));
  assert.ok(
    /\n\s+if: \$\{\{ !cancelled\(\) && \(inputs\.mode == 'run' \|\| success\(\)\) && inputs\.mode != 'setup' \}\}\n/.test(
      step,
    ),
    "decide runs in modes full and run",
  );
  // Execute its script for both settings.
  const run = /run: \|\n((?:\s{8}.*\n?)+)/.exec(step)?.[1] ?? "";
  assert.ok(run.includes("run=true"));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "decide-"));
  const out = path.join(d, "out");
  const exec = (gate: string, changed: string): string => {
    fs.writeFileSync(out, "");
    const r = spawnSync("bash", ["-c", run], {
      env: { ...process.env, GATE_ENABLED: gate, GATE_CHANGED: changed, GITHUB_OUTPUT: out },
    });
    assert.equal(r.status, 0);
    return fs.readFileSync(out, "utf8").trim();
  };
  assert.equal(exec("false", ""), "run=true");
  assert.equal(exec("true", "false"), "run=false");
  assert.equal(exec("true", "true"), "run=true");
  // The single production install also covers the gate-off omit-dev job, and mode setup always runs it.
  assert.match(
    t,
    /- if: inputs\.mode == 'setup' \|\| \(inputs\.mode == 'full' && \(inputs\.gate != 'false' \|\| inputs\.install == 'omit-dev'\)\)\n\s+shell: bash\n\s+run: npm ci --omit=dev/,
  );
});

// Spec 0287 R6: cancel-on-failure finds its job when a called workflow prefixes the name.
const jqProbe = spawnSync("jq", ["--version"], { encoding: "utf8" });
test(
  "cancel-on-failure jq filter matches prefixed and matrix job names",
  { skip: jqProbe.status !== 0 },
  () => {
    const action = fs.readFileSync(".github/actions/cancel-on-failure/action.yml", "utf8");
    const m = /--jq '([^']+)'/.exec(action);
    assert.ok(m, "the action carries a --jq '...' expression");
    const expr = m[1] ?? "";
    const job = (name: string) => ({
      name,
      steps: [{ name: `step of ${name}`, conclusion: "failure" }],
    });
    const fixture = JSON.stringify({
      jobs: [
        job("x"),
        job("x (a)"),
        job("gate / x"),
        job("gate / x (m)"),
        job("gate / sibling"),
        job("xy"),
      ],
    });
    {
      for (const [target, want] of [
        ["x", "step of x"],
        ["sibling", "step of gate / sibling"],
      ] as const) {
        const r = spawnSync("jq", ["-r", expr], {
          input: fixture,
          encoding: "utf8",
          env: { ...process.env, GITHUB_JOB: target },
        });
        assert.equal(r.status, 0, `jq exits 0: ${r.stderr}`);
        assert.equal(r.stdout.trim(), want);
      }
      // Every shape of the target job `x` matches: first failing step wins, so probe each alone.
      for (const name of ["x", "x (a)", "gate / x", "gate / x (m)"]) {
        const r = spawnSync("jq", ["-r", expr], {
          input: JSON.stringify({ jobs: [job(name)] }),
          encoding: "utf8",
          env: { ...process.env, GITHUB_JOB: "x" },
        });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout.trim(), `step of ${name}`);
      }
      for (const name of ["xy", "gate / sibling", "ax"]) {
        const r = spawnSync("jq", ["-r", expr], {
          input: JSON.stringify({ jobs: [job(name)] }),
          encoding: "utf8",
          env: { ...process.env, GITHUB_JOB: "x" },
        });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout.trim(), "", `${name} must not match x`);
      }
    }
  },
);
