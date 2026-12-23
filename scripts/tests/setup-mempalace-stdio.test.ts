import assert from "node:assert/strict";
import { test } from "node:test";

import { CLIS } from "../lib/setup/context.ts";
import type { Cli } from "../lib/setup/context.ts";
import {
  mempalaceStdioCommand,
  mempalaceStdioEntry,
  npxName,
} from "../lib/setup/mempalace-stdio.ts";
import type { WrapperEnv } from "../lib/setup/trust-wrapper.ts";

const posix: WrapperEnv = { platform: "linux", home: "/home/a", repoDir: "/opt/crew rig" };
const win: WrapperEnv = {
  platform: "win32",
  home: "C:\\Users\\Jane Doe",
  repoDir: "C:\\Program Files\\crewrig",
};
const PY = "/usr/bin/python3";
const WIN_PY = "C:\\Python 3\\python.exe";

// The shell text, copied: `$REPO_DIR/scripts/tls-exec.ts`, `$py` and the wrapper path.
const TLS = `${posix.repoDir}/scripts/tls-exec.ts`;
const WRAPPER = `${posix.repoDir}/scripts/lib/mempalace-http-wrapper.py`;

function shellMempalace(cli: Cli): string {
  const args = [TLS, PY, WRAPPER];
  switch (cli) {
    case "claude":
      return JSON.stringify({ type: "stdio", command: "node", args, env: {} });
    case "copilot":
      return JSON.stringify({ type: "stdio", command: "node", args });
    default:
      return JSON.stringify({ command: "node", args });
  }
}

test("npxName: npx on POSIX, npx.cmd on win32", () => {
  assert.equal(npxName("linux"), "npx");
  assert.equal(npxName("darwin"), "npx");
  assert.equal(npxName("win32"), "npx.cmd");
});

test("POSIX commands equal the shell argv", () => {
  assert.deepEqual(mempalaceStdioCommand(posix, PY), ["node", TLS, PY, WRAPPER]);
});

for (const cli of CLIS) {
  test(`POSIX ${cli}: entries are byte-identical to the shell's (keys in order)`, () => {
    assert.equal(JSON.stringify(mempalaceStdioEntry(cli, posix, PY)), shellMempalace(cli));
  });
}

test("the entry key order per CLI", () => {
  const keys = (cli: Cli): string[] => Object.keys(mempalaceStdioEntry(cli, posix, PY));
  assert.deepEqual(keys("claude"), ["type", "command", "args", "env"]);
  assert.deepEqual(keys("copilot"), ["type", "command", "args"]);
  assert.deepEqual(keys("gemini"), ["command", "args"]);
  assert.deepEqual(keys("antigravity"), ["command", "args"]);
});

test("win32: node, the home wrapper, npx.cmd; a home with spaces stays one argv element", () => {
  const wrapper = "C:\\Users\\Jane Doe\\.crewrig\\tls-exec.ts";
  assert.deepEqual(mempalaceStdioCommand(win, WIN_PY), [
    "node",
    wrapper,
    WIN_PY,
    "C:\\Program Files\\crewrig\\scripts\\lib\\mempalace-http-wrapper.py",
  ]);
  for (const cli of CLIS) {
    const mem = mempalaceStdioEntry(cli, win, WIN_PY);
    assert.equal(mem.command, "node");
    assert.equal(mem.args[0], wrapper);
    assert.equal(mem.args[1], WIN_PY);
  }
});

test("win32: no stdio command of any builder names bash (requirement 39)", () => {
  const argvs: (readonly string[])[] = [mempalaceStdioCommand(win, WIN_PY)];
  for (const cli of CLIS) {
    const e = mempalaceStdioEntry(cli, win, WIN_PY);
    argvs.push([e.command, ...e.args]);
  }
  for (const argv of argvs) {
    for (const word of argv) {
      assert.ok(!/\bbash\b/.test(word), `win32 argv names bash: ${JSON.stringify(argv)}`);
    }
  }
});
