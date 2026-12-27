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
import {
  checkId,
  laneCondition,
  selectedValue,
  selectionPredicate,
} from "../lib/ci-paths-gate/plan.ts";
import { readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { evalJobIf } from "../lib/ci-push/gha-if.ts";
import { parse } from "../lib/yq-accessors/index.ts";
import { writeReferenceDir } from "./lib/ci-reference-fixtures.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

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
// Spec 0287 R28 (issue #2475): a forced decision runs the job whatever its paths say; only an explicit force does.
test("force: a forced decision is changed whatever the paths say; without it the paths decide", async () => {
  const forced = await decide("x", "pull_request", "", G, ok("b/g\n"), { force: true });
  assert.deepEqual([forced.changed, forced.forced], [true, true]);
  const unforced = await decide("x", "pull_request", "", G, ok("b/g\n"), { force: false });
  assert.deepEqual([unforced.changed, unforced.forced ?? false], [false, false]);
  const absent = await decide("x", "pull_request", "", G, ok("b/g\n"));
  assert.deepEqual([absent.changed, absent.forced ?? false], [false, false]);
});
test("GATE_FORCE: only the value true forces the job, and a forced run says so", () => {
  const d = repo();
  for (const value of ["true", "false", "", "True", "1"]) {
    const r = cli("scripts/ci-paths-gate.ts", ["--capability", "demo", "--event", "schedule"], d, {
      GATE_FORCE: value,
    });
    assert.equal(r.status, 0, value);
    assert.match(r.stdout, /changed=true/, value);
    assert.equal(
      `${r.stdout}${r.stderr}`.includes("forced by tier or selection fallback"),
      value === "true",
      `GATE_FORCE=${value}`,
    );
  }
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
// GITHUB_*, GATE_* and GIT_* variable (a git hook exports GIT_DIR) to keep the assertions hermetic on any host.
const hermeticEnv = (env: Record<string, string>): NodeJS.ProcessEnv => {
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^(GITHUB_|GATE_|GIT_)/.test(k)) delete base[k];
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
  for (const event of ["schedule", "workflow_dispatch", "merge_group"]) {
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

// Spec 0287 R28: `--all --json` decides every capability once. Any error selects everything and exits 0.
const REF_ALL = `capabilities:
  - id: docs-only
    name: "Docs"
    trigger:
      - on: pull-request
        branches: [main]
    portability: portable
    paths:
      - "docs/**"
    command:
      - echo docs
  - id: code
    name: "Code"
    trigger:
      - on: pull-request
        branches: [main]
    portability: portable
    paths:
      - "src/**"
    command:
      - echo code
  - id: always
    name: "Always"
    trigger:
      - on: pull-request
        branches: [main]
    portability: portable
    command:
      - echo always
`;
const plainGitEnv = (): NodeJS.ProcessEnv => {
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (k.startsWith("GIT_")) delete base[k];
  return base;
};
function git(d: string, args: string[]): void {
  const r = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: d, encoding: "utf8", env: plainGitEnv() },
  );
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
}
/** A repository with a base commit holding the reference, docs/a.md and src/x.ts. */
function gitRepo(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
  git(d, ["init", "-q", "-b", "main"]);
  writeReferenceDir(d, REF_ALL);
  fs.mkdirSync(path.join(d, "docs"));
  fs.mkdirSync(path.join(d, "src"));
  fs.writeFileSync(path.join(d, "docs/a.md"), "a\n");
  fs.writeFileSync(path.join(d, "src/x.ts"), "x\n");
  git(d, ["add", "-A"]);
  git(d, ["commit", "-q", "-m", "base"]);
  return d;
}
/** One commit on top of HEAD that appends to each of `files` (none gives an empty commit). */
function commitChange(d: string, files: string[]): void {
  for (const f of files) fs.appendFileSync(path.join(d, f), "more\n");
  git(d, ["add", "-A"]);
  git(d, ["commit", "-q", "--allow-empty", "-m", "change"]);
}
const allDoc = (r: ReturnType<typeof cli>) =>
  JSON.parse(r.stdout) as {
    selected: string;
    failOpen?: string;
    decisions: Record<string, boolean>;
  };

test("--all --json: the selected list is comma-framed (,<id>,<id>,) and exported as selected=", () => {
  const d = gitRepo();
  commitChange(d, ["docs/a.md"]);
  const out = path.join(d, "github-output");
  fs.writeFileSync(out, "");
  const r = cli("scripts/ci-paths-gate.ts", ["--all", "--json", "--event", "pull_request"], d, {
    GITHUB_OUTPUT: out,
  });
  assert.equal(r.status, 0, r.stderr);
  const doc = allDoc(r);
  assert.equal(doc.selected, ",docs-only,always,");
  assert.deepEqual(doc.decisions, { "docs-only": true, code: false, always: true });
  assert.equal(doc.failOpen, undefined);
  assert.equal(fs.readFileSync(out, "utf8"), "selected=,docs-only,always,\n");
});

// Spec 0287 R32: on a merge_group every capability runs as on a push to main, whatever the diff selects.
test("--all --json: a merge_group event selects all, where the same diff on a pull request selects a list", () => {
  const d = gitRepo();
  commitChange(d, ["docs/a.md"]);
  const pr = allDoc(
    cli("scripts/ci-paths-gate.ts", ["--all", "--json", "--event", "pull_request"], d),
  );
  assert.equal(pr.selected, ",docs-only,always,");
  const r = cli("scripts/ci-paths-gate.ts", ["--all", "--json", "--event", "merge_group"], d);
  assert.equal(r.status, 0, r.stderr);
  const doc = allDoc(r);
  assert.equal(doc.selected, "all");
  assert.equal(doc.failOpen, undefined);
});

test("--all --json: all when every capability runs, and a diff that matches nothing keeps the unfiltered ones", () => {
  const d = gitRepo();
  commitChange(d, ["docs/a.md", "src/x.ts"]);
  assert.equal(
    allDoc(cli("scripts/ci-paths-gate.ts", ["--all", "--json", "--event", "pull_request"], d))
      .selected,
    "all",
  );
  commitChange(d, []);
  assert.equal(
    allDoc(cli("scripts/ci-paths-gate.ts", ["--all", "--json", "--event", "pull_request"], d))
      .selected,
    ",always,",
  );
});

test("--all --json: fail open in process, exit 0, on a broken git state, a missing reference and bad input", () => {
  const onePush = gitRepo(); // the base commit has no HEAD^1, so the pull-request diff fails
  const notGit = repo(); // a reference and no repository at all
  const noReference = fs.mkdtempSync(path.join(os.tmpdir(), "plan-noref-"));
  const cases: [string, string, string[]][] = [
    ["no HEAD^1", onePush, ["--all", "--json", "--event", "pull_request"]],
    ["not a repository", notGit, ["--all", "--json", "--event", "pull_request"]],
    ["no reference", noReference, ["--all", "--json", "--event", "pull_request"]],
    ["missing --json", notGit, ["--all", "--event", "pull_request"]],
    ["unknown flag", notGit, ["--all", "--json", "--bogus", "x"]],
  ];
  for (const [name, d, args] of cases) {
    const out = path.join(d, `out-${name.replace(/\W+/g, "-")}`);
    fs.writeFileSync(out, "");
    const r = cli("scripts/ci-paths-gate.ts", args, d, { GITHUB_OUTPUT: out });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    const doc = allDoc(r);
    assert.equal(doc.selected, "all", name);
    assert.ok(doc.failOpen !== undefined && doc.failOpen !== "", `${name} names its reason`);
    assert.equal(fs.readFileSync(out, "utf8"), "selected=all\n", name);
  }
});

// Spec 0287 R28: the remaining local fail-open paths of --all --json. Each ends in `all`, exit 0, a named reason.
test("--all --json: fail open on a shallow clone, an all-zero push base, an unknown push base and an unset event", () => {
  const origin = gitRepo();
  commitChange(origin, ["docs/a.md"]);
  const shallow = fs.mkdtempSync(path.join(os.tmpdir(), "plan-shallow-"));
  git(shallow, ["clone", "-q", "--depth", "1", `file://${origin}`, "c"]);
  const clone = path.join(shallow, "c");
  const cases: [string, string, string[], boolean][] = [
    ["shallow clone, no HEAD^1", clone, ["--event", "pull_request"], true],
    ["all-zero base on push", origin, ["--event", "push", "--before", "0".repeat(40)], true],
    ["unknown base on push", origin, ["--event", "push", "--before", "f".repeat(40)], true],
    ["no event at all", origin, [], false],
  ];
  for (const [name, d, extra, reasoned] of cases) {
    const r = cli("scripts/ci-paths-gate.ts", ["--all", "--json", ...extra], d);
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    const doc = allDoc(r);
    assert.equal(doc.selected, "all", name);
    assert.ok(!reasoned || (doc.failOpen ?? "") !== "", `${name} names its reason`);
  }
});

test("--all --json: an unwritable GITHUB_OUTPUT still exits 0 with the document on stdout and a warning", () => {
  const d = gitRepo();
  commitChange(d, ["docs/a.md"]);
  // A directory cannot be appended to: the write throws, the output stays unset and consumers read '' as all.
  const r = cli("scripts/ci-paths-gate.ts", ["--all", "--json", "--event", "pull_request"], d, {
    GITHUB_OUTPUT: path.join(d, "docs"),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(allDoc(r).selected, ",docs-only,always,");
  assert.match(r.stderr, /::warning title=ci-paths-gate::cannot write selected/);
});

test("--capability keeps its own contract: a bad id is still exit 2", () => {
  const d = repo();
  assert.equal(
    cli("scripts/ci-paths-gate.ts", ["--capability", "nope", "--event", "pull_request"], d).status,
    2,
  );
});

// The committed workflow shapes the R28 checks read (only the keys they use).
interface WfStep {
  uses?: string;
  run?: string;
  with?: { id?: string; mode?: string };
}
interface WfJob {
  if?: string;
  needs?: unknown;
  steps?: WfStep[];
  with?: Record<string, string>;
  outputs?: Record<string, string>;
}
interface WfFile {
  on: {
    workflow_call?: {
      inputs?: Record<string, { type?: string; default?: string }>;
      outputs?: Record<string, { value?: string }>;
    };
  };
  jobs: Record<string, WfJob>;
}
const readWorkflow = (root: string, file: string): WfFile =>
  yaml.load(fs.readFileSync(path.join(root, ".github", "workflows", file), "utf8")) as WfFile;

// Spec 0287 R28: each later-stage job carries the predicate of its members, read back from the committed files.
test("every later-stage job carries the selection predicate of its members (spec 0287 R28)", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const pullRequestFiltered = new Map<string, boolean>();
  const pullRequestOnly = new Map<string, boolean>();
  for (const c of readCapabilities(parse(readReference(root).text))) {
    pullRequestFiltered.set(
      c.id,
      (c.triggers.find((t) => t.kind === "pull-request")?.paths.length ?? 0) > 0,
    );
    pullRequestOnly.set(
      c.id,
      c.triggers.length > 0 && c.triggers.every((t) => t.kind === "pull-request"),
    );
  }
  const build = readWorkflow(root, "build.yml");
  for (const group of ["modules", "governance", "extensions", "integration"]) {
    // Spec 0329 R39: the delta callers pass the delta on a reused ready run, the gate output otherwise.
    const gateOutput = "needs.gate.outputs.selected }}";
    assert.equal(
      build.jobs[group]?.with?.["selected"],
      group === "governance" || group === "integration"
        ? `\${{ github.event_name == 'pull_request' && needs.pr-scope.result == 'success' && needs.pr-scope.outputs.tier == 'ready' && needs.pr-scope.outputs.reuse == 'true' && ',lint-specs,check-spec-id-reserved,skill-evals-attestation,' || ${gateOutput}`
        : `\${{ ${gateOutput}`,
      `${group} passes selected`,
    );
    const callee = readWorkflow(root, `_ci-${group}.yml`);
    const input = callee.on.workflow_call?.inputs?.["selected"];
    assert.deepEqual(
      [input?.type, input?.default],
      ["string", "all"],
      `${group} declares inputs.selected`,
    );
    for (const [key, job] of Object.entries(callee.jobs)) {
      const members = (job.steps ?? [])
        .filter((s) => (s.uses ?? "").includes("ci-job") && s.with?.mode !== "setup")
        .map((s) => s.with?.id ?? "");
      const ids = members.length > 0 ? members : [key];
      for (const id of ids)
        assert.ok(pullRequestFiltered.has(id), `${group}/${key}: ${id} is a capability`);
      const ifText = job.if ?? "";
      const lane = job.needs !== undefined;
      if (ids.every((id) => pullRequestOnly.get(id) === true)) {
        // A pull-request-only job is a lane tail (spec 0287 R28): its event guard, and the selection of its members
        // (issue #2475), so a push never runs it while a pull request runs it only where the selection picks it.
        const guard = lane
          ? "!cancelled() && github.event_name == 'pull_request'"
          : "github.event_name == 'pull_request'";
        const expected = lane ? `${guard} && (${selectionPredicate(ids)})` : guard;
        assert.equal(ifText, `\${{ ${expected} }}`, `${group}/${key} is pull-request only`);
        continue;
      }
      if (!lane && ids.some((id) => pullRequestFiltered.get(id) === false)) {
        assert.ok(!ifText.includes("inputs.selected"), `${group}/${key} is always selected`);
        continue;
      }
      const expected = lane ? laneCondition(ids) : selectionPredicate(ids);
      assert.equal(ifText, `\${{ ${expected} }}`, `${group}/${key}`);
    }
  }
});

test("paths-plan exports selected through the gate callee's workflow_call output", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const gate = readWorkflow(root, "_ci-gate.yml");
  assert.equal(
    gate.on.workflow_call?.outputs?.["selected"]?.value,
    "${{ jobs.paths-plan.outputs.selected }}",
  );
  const plan = gate.jobs["paths-plan"];
  assert.equal(plan?.outputs?.["selected"], "${{ steps.plan.outputs.selected }}");
  assert.ok(plan?.steps?.at(-1)?.run?.includes("ci-paths-gate.ts --all --json"));
});

// Spec 0287 R28: the predicate of a job, evaluated on the `selected` value it receives on a pull request.
const jobRuns = (members: string[], selected: string): boolean =>
  evalJobIf(`\${{ ${selectionPredicate(members)} }}`, {
    event_name: "pull_request",
    ref: "refs/heads/feature",
    ref_name: "feature",
    repository: "crewrig/crewrig",
    inputs: { selected },
  });

test("the selection predicate runs a job for the first, the middle and the last selected id, never for a substring", () => {
  const ids = ["first-id", "check-a", "middle-id", "check-a-selftest", "last-id"];
  const picked = new Set(["first-id", "middle-id", "check-a-selftest", "last-id"]);
  const selected = selectedValue(ids, Object.fromEntries(ids.map((id) => [id, picked.has(id)])));
  assert.equal(selected, ",first-id,middle-id,check-a-selftest,last-id,");
  assert.equal(jobRuns(["first-id"], selected), true, "first");
  assert.equal(jobRuns(["middle-id"], selected), true, "middle");
  assert.equal(jobRuns(["last-id"], selected), true, "last");
  assert.equal(jobRuns(["check-a-selftest"], selected), true, "the longer id itself");
  assert.equal(jobRuns(["check-a"], selected), false, "check-a is a substring of a selected id");
  assert.equal(jobRuns(["check-a", "last-id"], selected), true, "a job with two members");
  const only = selectedValue(ids, Object.fromEntries(ids.map((id) => [id, id === "check-a"])));
  assert.equal(only, ",check-a,");
  assert.equal(jobRuns(["check-a-selftest"], only), false, "the longer id is not selected");
  assert.equal(jobRuns(["check-a"], only), true, "the shorter id is selected alone");
});

test("the selection predicate runs every job for '' (fail open) and for all, and no filtered job for a lone comma", () => {
  for (const members of [["check-a"], ["check-a", "check-a-selftest"]]) {
    assert.equal(jobRuns(members, ""), true, `'' with ${members.join(" ")}`);
    assert.equal(jobRuns(members, "all"), true, `all with ${members.join(" ")}`);
  }
  assert.equal(jobRuns(["check-a"], ","), false, "nothing selected");
});

test("selected is all or made only of commas and capability ids; an id that cannot be framed is refused", () => {
  const ids = ["alpha", "beta-2"];
  for (const decisions of [
    { alpha: true, "beta-2": true },
    { alpha: true, "beta-2": false },
    { alpha: false, "beta-2": false },
  ])
    assert.match(selectedValue(ids, decisions), /^(all|,(?:[a-z0-9-]+,)*)$/);
  for (const bad of ["a,b", "a b", " a", "A", ""])
    assert.throws(() => checkId(bad), /cannot be framed in selected/, JSON.stringify(bad));
});

test("every capability id of the reference matches [a-z0-9-]+ (spec 0287 R28)", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const ids = readCapabilities(parse(readReference(root).text)).map((c) => c.id);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/, id);
});
