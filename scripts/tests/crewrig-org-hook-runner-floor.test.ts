// crewrig-org-hook-runner-floor.test.ts — the floor shim hooks/org-hook-runner.cjs below the Node.js
// floor (spec 0324 R9): no script runs, the guard's message names the hook, on-error is answered with the shim's own copy
// of the CLI answers, which equals scripts/lib/org-hooks/verdict.ts, and the shim is plain ES5 that never loads the floor
// guard module. The floor is lowered by a preload that sets process.version, so the same shim runs above and below it; a
// second preload records what the shim loads, reads under the hook copy, spawns and exits with.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { pathDigest } from "../lib/setup/tree-digest.ts";
import { VERDICTS, type Cli } from "../lib/org-hooks/verdict.ts";
import { REMOVE_OPTIONS } from "./lib/build-fixture-tree.ts";
import { writeSpy } from "./lib/org-hook-spy.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHIM = path.join(ROOT, "hooks", "org-hook-runner.cjs");
const PROBE = path.join(ROOT, "scripts", "tests", "fixtures", "org-hooks", "probe");
const CLIS: readonly Cli[] = ["claude", "gemini", "copilot", "antigravity"];
const BELOW = "v22.12.0";

// The floor message is the one scripts/lib/node-floor-guard.js gives: the shim must print the same words.
const guard = createRequire(import.meta.url)(
  path.join(ROOT, "scripts", "lib", "node-floor-guard.js"),
) as {
  FLOOR: number;
  evaluate: (version: string) => { ok: boolean; message: string };
};
const FLOOR_MESSAGE = guard.evaluate(BELOW).message;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-org-hook-floor-"));
after(() => fs.rmSync(tmp, REMOVE_OPTIONS));

const PRELOAD = path.join(tmp, "lower-floor.cjs");
fs.writeFileSync(
  PRELOAD,
  `Object.defineProperty(process, "version", { value: process.env.FAKE_NODE_VERSION || ${JSON.stringify(BELOW)} });\n`,
);

const SPY = writeSpy(tmp);

const CLEAN_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key !== "NODE_OPTIONS"),
);

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(
  args: readonly string[],
  options: {
    payload?: string;
    below?: boolean;
    version?: string;
    marker?: string;
    spy?: { log: string; dir: string };
  },
): Run {
  const preload = [
    ...(options.below === true || options.version !== undefined ? ["--require", PRELOAD] : []),
    ...(options.spy === undefined ? [] : ["--require", SPY]),
  ];
  const result = spawnSync(process.execPath, [...preload, SHIM, ...args], {
    input: options.payload ?? "",
    cwd: tmp,
    env: {
      ...CLEAN_ENV,
      ORG_HOOK_PROBE_MARKER: options.marker ?? path.join(tmp, "unused.log"),
      ORG_HOOK_PROBE_MODE: "allow",
      ...(options.version === undefined ? {} : { FAKE_NODE_VERSION: options.version }),
      ...(options.spy === undefined
        ? {}
        : { SPY_LOG: options.spy.log, WATCHED_DIR: path.resolve(options.spy.dir) }),
    },
    encoding: "utf8",
    timeout: 60_000,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function copyOf(cli: string): string {
  const dir = path.join(tmp, "copies", cli, "probe");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(PROBE, "hook.json"), path.join(dir, "hook.json"));
  const source = fs.readFileSync(path.join(PROBE, "org-hook-probe.ts"), "utf8");
  fs.writeFileSync(path.join(dir, "probe.mjs"), stripTypeScriptTypes(source));
  return dir;
}

// A shell call in each CLI's shape, so that the run above the floor reaches its script.
const payload = (cli: Cli): string => {
  const command = `echo ${cli}`;
  const name = { claude: "Bash", gemini: "run_shell_command", copilot: "bash" };
  if (cli === "antigravity")
    return JSON.stringify({
      cwd: tmp,
      toolCall: { name: "run_command", args: { CommandLine: command } },
    });
  if (cli === "copilot") {
    return JSON.stringify({ cwd: tmp, toolName: name[cli], toolArgs: JSON.stringify({ command }) });
  }
  return JSON.stringify({ cwd: tmp, tool_name: name[cli], tool_input: { command } });
};

/** The form of a standard output, without its reason: silence, the Antigravity `ask`, or a deny. */
function formOf(stdout: string): string {
  if (stdout === "") return "silent";
  if (stdout === VERDICTS.antigravity.allow) return "ask";
  if (stdout.includes('"deny"')) return "deny";
  return "other";
}

describe("below the floor: no script runs and the answer follows on-error", () => {
  for (const cli of CLIS) {
    for (const onError of ["allow", "deny"] as const) {
      test(`${cli}, on-error ${onError}: the guard's message names the hook, and the CLI's form is answered`, () => {
        const copy = copyOf(cli);
        const marker = path.join(tmp, `below-${cli}-${onError}.log`);
        const digest = pathDigest(copy)?.sha256 ?? "";
        const result = run([cli, "pre-tool", copy, digest, onError], {
          payload: payload(cli),
          below: true,
          marker,
        });
        const line = `crewrig: org hook probe: ${FLOOR_MESSAGE}`;
        assert.equal(result.code, 0);
        assert.equal(result.stderr, `${line}\n`);
        assert.equal(
          result.stdout,
          onError === "deny" ? VERDICTS[cli].deny(line) : VERDICTS[cli].allow,
        );
        assert.equal(fs.existsSync(marker), false, "the script must not run");
      });
    }
  }

  for (const cli of CLIS) {
    test(`${cli}: a session-end below the floor is one line, exit 0, no output and no run`, () => {
      const copy = copyOf(cli);
      const marker = path.join(tmp, `below-end-${cli}.log`);
      const digest = pathDigest(copy)?.sha256 ?? "";
      const result = run([cli, "session-end", copy, digest, "deny"], { below: true, marker });
      assert.equal(result.code, 0);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, `crewrig: org hook probe: ${FLOOR_MESSAGE}\n`);
      assert.equal(fs.existsSync(marker), false, "the script must not run");
    });
  }
});

describe("below the floor the shim reads no hook file, loads nothing, spawns nothing and does not exit", () => {
  for (const onError of ["allow", "deny"] as const) {
    test(`on-error ${onError}: the record of a run below the floor is empty, unlike the one above it`, () => {
      const copy = copyOf("claude");
      const digest = pathDigest(copy)?.sha256 ?? "";
      const args = ["claude", "pre-tool", copy, digest, onError];
      const record = (below: boolean): string => {
        const log = path.join(tmp, `spy-${onError}-${String(below)}.log`);
        fs.writeFileSync(log, "");
        const result = run(args, { payload: payload("claude"), below, spy: { log, dir: copy } });
        assert.equal(result.code, 0);
        return fs.readFileSync(log, "utf8");
      };
      assert.equal(record(true), "");
      // The control: the same record sees the runner body, the reads of the copy and the script above the floor.
      const above = record(false);
      assert.match(above, /^require \.\.\/scripts\/lib\/org-hooks\/runner\.ts$/m);
      assert.match(above, /^read \w+ .*hook\.json$/m);
      assert.match(above, /^spawn spawn /m);
    });
  }
});

describe("the floor is the one of scripts/lib/node-floor-guard.js (spec 0324 R9)", () => {
  test("the shim states the floor value of the guard", () => {
    const stated = /^var FLOOR = (\d+);$/m.exec(fs.readFileSync(SHIM, "utf8"))?.[1];
    assert.equal(Number(stated), guard.FLOOR);
  });

  for (const version of [
    "v18.20.4",
    `v${guard.FLOOR - 1}.99.9`,
    `v${guard.FLOOR}.0.0`,
    "v30.1.0",
  ]) {
    test(`${version}: the shim refuses it or not as evaluate() does, with the same words`, () => {
      const copy = copyOf("gemini");
      const digest = pathDigest(copy)?.sha256 ?? "";
      const verdict = guard.evaluate(version);
      const result = run(["gemini", "pre-tool", copy, digest, "allow"], {
        payload: payload("gemini"),
        version,
      });
      assert.equal(result.code, 0);
      assert.equal(
        result.stderr,
        verdict.ok ? "" : `crewrig: org hook probe: ${verdict.message}\n`,
      );
    });
  }
});

describe("a refusal below the floor has the bytes of a refusal above it, apart from its reason", () => {
  for (const cli of CLIS) {
    test(`${cli}: the deny of a failing run is the same text on both sides of the floor`, () => {
      const copy = copyOf(cli);
      const args = [cli, "pre-tool", copy, "0".repeat(64), "deny"];
      const above = run(args, { payload: payload(cli) });
      const below = run(args, { payload: payload(cli), below: true });
      const cause = "crewrig: org hook probe: the installed copy does not match its digest";
      const line = `crewrig: org hook probe: ${FLOOR_MESSAGE}`;
      assert.ok(above.stdout.includes(JSON.stringify(cause)), above.stdout);
      assert.equal(below.stdout, above.stdout.replace(JSON.stringify(cause), JSON.stringify(line)));
    });
  }
});

describe("the answers below the floor have the forms the runner renders above it", () => {
  const copy = copyOf("gemini");
  const digest = pathDigest(copy)?.sha256 ?? "";
  const cases: readonly { name: string; args: readonly string[] }[] = [
    { name: "four arguments", args: ["gemini", "pre-tool", copy, digest] },
    { name: "a bad digest, deny", args: ["gemini", "pre-tool", copy, "bad", "deny"] },
    { name: "a relative directory, deny", args: ["gemini", "pre-tool", "rel/dir", digest, "deny"] },
    { name: "an unknown CLI", args: ["cursor", "pre-tool", copy, digest, "deny"] },
    {
      name: "a digest of another copy, deny",
      args: ["gemini", "pre-tool", copy, "0".repeat(64), "deny"],
    },
    { name: "session-end", args: ["gemini", "session-end", copy, digest, "deny"] },
  ];
  for (const scenario of cases) {
    test(`${scenario.name}: the same form below and above the floor`, () => {
      const above = run(scenario.args, { payload: payload("gemini") });
      const below = run(scenario.args, { payload: payload("gemini"), below: true });
      assert.equal(above.code, 0);
      assert.equal(below.code, 0);
      assert.equal(formOf(below.stdout), formOf(above.stdout));
    });
  }
});

describe("the shim is plain ES5 and does not load the floor guard", () => {
  test("its code has no let, const, arrow function, template literal or floor guard require", () => {
    const source = fs.readFileSync(SHIM, "utf8");
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join("\n");
    assert.doesNotMatch(code, /\b(let|const)\s/);
    assert.doesNotMatch(code, /=>/);
    assert.doesNotMatch(code, /`/);
    assert.doesNotMatch(code, /node-floor-guard/);
  });
});
