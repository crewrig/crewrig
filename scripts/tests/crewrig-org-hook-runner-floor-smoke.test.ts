// crewrig-org-hook-runner-floor-smoke.test.ts — smoke tests of the floor shim hooks/org-hook-runner.cjs below the Node.js
// floor (spec 0324 R9): no script runs, the guard's message names the hook, on-error is answered with the shim's own copy
// of the CLI answers, which equals scripts/lib/org-hooks/verdict.ts, and the shim is plain ES5 that never loads the floor
// guard module. The floor is lowered by a preload that sets process.version, so the same shim runs above and below it.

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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHIM = path.join(ROOT, "hooks", "org-hook-runner.cjs");
const PROBE = path.join(ROOT, "scripts", "tests", "fixtures", "org-hooks", "probe");
const CLIS: readonly Cli[] = ["claude", "gemini", "copilot", "antigravity"];
const BELOW = "v22.12.0";

// The floor message is the one scripts/lib/node-floor-guard.js gives: the shim must print the same words.
const guard = createRequire(import.meta.url)(
  path.join(ROOT, "scripts", "lib", "node-floor-guard.js"),
) as {
  evaluate: (version: string) => { ok: boolean; message: string };
};
const FLOOR_MESSAGE = guard.evaluate(BELOW).message;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-org-hook-floor-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const PRELOAD = path.join(tmp, "lower-floor.cjs");
fs.writeFileSync(
  PRELOAD,
  `Object.defineProperty(process, "version", { value: ${JSON.stringify(BELOW)} });\n`,
);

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
  options: { payload?: string; below?: boolean; marker?: string },
): Run {
  const preload = options.below === true ? ["--require", PRELOAD] : [];
  const result = spawnSync(process.execPath, [...preload, SHIM, ...args], {
    input: options.payload ?? "",
    cwd: tmp,
    env: {
      ...CLEAN_ENV,
      ORG_HOOK_PROBE_MARKER: options.marker ?? path.join(tmp, "unused.log"),
      ORG_HOOK_PROBE_MODE: "allow",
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
  const source = fs.readFileSync(path.join(PROBE, "probe.ts"), "utf8");
  fs.writeFileSync(path.join(dir, "probe.mjs"), stripTypeScriptTypes(source));
  return dir;
}

const payload = (cli: Cli): string =>
  JSON.stringify({ cwd: tmp, tool_name: "Bash", tool_input: { command: `echo ${cli}` } });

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

  test("a session-end below the floor is one line and no output", () => {
    const copy = copyOf("claude");
    const digest = pathDigest(copy)?.sha256 ?? "";
    const result = run(["claude", "session-end", copy, digest, "deny"], { below: true });
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, `crewrig: org hook probe: ${FLOOR_MESSAGE}\n`);
  });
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
