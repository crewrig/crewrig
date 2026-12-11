// manage-mcp-claude-windows.test.ts — the remote registration of scripts/lib/manage/mcp-claude.ts where `claude` is the
// `.cmd` shim npm installs on Windows (spec 0315 delta-07 R33): a header holding a space is quoted for cmd.exe and
// registers, a header holding a cmd.exe operator is refused before any add. `claude` is a stand-in behind the spawn
// seam; the platform is injected, so the cases run on every OS.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import type { Io } from "../lib/extension/types.ts";
import { registerClaudeMcp } from "../lib/manage/mcp-claude.ts";
import { planWindowsLaunch } from "../lib/worktree-claim/launch-windows.ts";
import type { ClaudeMcpCtx, SpawnFn } from "../lib/manage/mcp-claude.ts";

let work: string;
let n = 0;

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), "manage-mcp-claude-windows-"));
});
after(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

interface Call {
  file: string;
  args: readonly string[];
}

describe("registerClaudeMcp on Windows with the .cmd shim", () => {
  /** Register a remote `jira.json` with `headers` on Windows, where claude is the `.cmd` shim npm installs. */
  const registerWinJira = (headers: string) => {
    const decl = path.join(work, `case-${n++}`, "jira.json");
    fs.mkdirSync(path.dirname(decl));
    fs.writeFileSync(
      decl,
      `{"transport":"http","url":"https://jira.example/mcp","headers":${headers}}`,
    );
    const calls: Call[] = [];
    const verbatim: boolean[] = [];
    const out: string[] = [];
    const spawn: SpawnFn = (file, args, options) => {
      calls.push({ file, args });
      verbatim.push(options.verbatim);
      return { status: 0, stdout: "" };
    };
    const io: Io = { out: (l) => out.push(l), err: () => {}, errRaw: () => {} };
    const ctx: ClaudeMcpCtx = {
      env: { PATH: "C:\\bin", ComSpec: "C:\\Windows\\System32\\cmd.exe" },
      platform: "win32",
      spawn,
      isFile: (p) =>
        p.toLowerCase().startsWith("c:\\bin\\claude.") && p.toLowerCase().endsWith("cmd"),
    };
    return { outcome: registerClaudeMcp(decl, ctx, io), calls, verbatim, out };
  };

  test("Windows .cmd: a remote header holding a space is quoted for cmd.exe and registers (R33)", () => {
    const run = registerWinJira('{"Authorization":"Bearer x"}');
    assert.deepEqual(run.outcome, { status: 0, abort: false });
    assert.deepEqual(run.out, ["  jira: registered (scope=user)"]);
    const add = run.calls[1];
    assert.equal(add?.file, "C:\\Windows\\System32\\cmd.exe");
    assert.equal(add?.args[2], "/c");
    assert.match(add?.args[3] ?? "", / --header "Authorization: Bearer x""$/);
    assert.deepEqual(run.verbatim, [true, true]);
  });

  test("Windows .cmd: a remote header holding a cmd.exe operator is refused before any add", () => {
    const run = registerWinJira('{"Authorization":"Bearer x & calc"}');
    assert.deepEqual(run.outcome, { status: 1, abort: false });
    // On the .cmd path a call is ["/d", "/s", "/c", line]: the add is in `line`, never in args[1].
    assert.deepEqual(
      run.calls.filter((c) => c.args.join(" ").includes("mcp add")),
      [],
    );
    assert.ok(run.out.at(-1)?.startsWith("  jira: FAILED"), run.out.join("\n"));
  });
});

describe("planWindowsLaunch with allowSpaces: what may sit inside a quoted argument (spec 0315 delta-09 R43)", () => {
  const plan = (argv: readonly string[], isFile?: (p: string) => boolean) =>
    planWindowsLaunch(argv, {
      platform: "win32",
      env: { PATH: "C:\\bin", ComSpec: "C:\\Windows\\System32\\cmd.exe" },
      isFile: isFile ?? ((p) => p.toLowerCase() === "c:\\bin\\claude.cmd"),
      toplevel: "C:\\repo",
      allowSpaces: true,
    });

  test("a space inside an argument is quoted and spawned (control)", () => {
    const result = plan(["claude", "mcp", "add", "--header", "Authorization: Bearer x"]);
    assert.equal(result.kind, "spawn");
    assert.match(
      result.kind === "spawn" ? (result.args[3] ?? "") : "",
      / "Authorization: Bearer x""$/,
    );
  });

  // Characterization: UNSAFE_PATH refuses each of these inside the quotes today.
  for (const c of ["%", "!", '"', "&", "|", "<", ">", "^"])
    test(`${JSON.stringify(c)} inside a quoted argument is refused and nothing is spawned`, () => {
      assert.equal(plan(["claude", "--header", `A b ${c} c`]).kind, "refused");
    });

  for (const [name, c] of [
    ["NUL", "\u0000"],
    ["LF", "\n"],
    ["CR", "\r"],
    ["TAB", "\t"],
  ] as const)
    test(`${name} inside a quoted argument is refused (characterization)`, () => {
      assert.equal(plan(["claude", "--header", `A b${c}c`]).kind, "refused");
    });

  // Regression: DEL and C1 are accepted before R43.
  for (const [name, c] of [
    ["DEL U+007F", "\u007f"],
    ["C1 U+0085", "\u0085"],
    ["C1 U+0080", "\u0080"],
    ["C1 U+009F", "\u009f"],
  ] as const)
    test(`${name} inside a quoted argument is refused and nothing is spawned`, () => {
      const result = plan(["claude", "--header", `A b${c}c`]);
      assert.equal(result.kind, "refused");
      assert.ok(!JSON.stringify(result).includes("spawn"), "no spawn plan");
    });

  test("DEL and C1 in an argument without a space are refused too", () => {
    for (const c of ["\u007f", "\u0085"])
      assert.equal(plan(["claude", `a${c}b`]).kind, "refused", JSON.stringify(c));
  });

  test("a resolved .cmd path holding DEL or C1 is refused", () => {
    for (const c of ["\u007f", "\u0085"]) {
      const result = plan([`cl${c}aude`, "mcp"], (p) => p.toLowerCase().endsWith(".cmd"));
      assert.equal(result.kind, "refused", JSON.stringify(c));
    }
  });

  test("DEL or C1 in an argument of a .exe launch is untouched (no cmd.exe involved)", () => {
    const result = plan(["tool", "a\u007fb"], (p) => p.toLowerCase() === "c:\\bin\\tool.exe");
    assert.equal(result.kind, "spawn");
  });
});
