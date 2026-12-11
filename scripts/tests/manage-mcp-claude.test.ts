// manage-mcp-claude.test.ts — tests of scripts/lib/manage/mcp-claude.ts, the twin of
// `register_mcp_server` of manage-claude-component.ts (spec 0255 R8, R24). `claude` is a
// stand-in behind the spawn seam; the file on PATH only has to exist.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import type { Io } from "../lib/extension/types.ts";
import { ExtError } from "../lib/extension/types.ts";
import { registerClaudeMcp } from "../lib/manage/mcp-claude.ts";
import type { ClaudeMcpCtx, SpawnFn } from "../lib/manage/mcp-claude.ts";
import { assertAddArgv } from "./lib/claude-add-argv.ts";
import { reservedOrgWarning } from "../lib/setup/org-mcp-fold.ts";

let work: string;
let bin: string;
let n = 0;

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), "manage-mcp-claude-"));
  bin = path.join(work, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "claude"), "", { mode: 0o755 });
});
after(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

interface Call {
  file: string;
  args: readonly string[];
}

function setup(declaration: string, listing: string, addStatus: number | null = 0) {
  const decl = path.join(work, `case-${n++}`, "playwright.json");
  fs.mkdirSync(path.dirname(decl));
  fs.writeFileSync(decl, declaration);
  const calls: Call[] = [];
  const spawn: SpawnFn = (file, args) => {
    calls.push({ file, args });
    if (args[1] === "list") return { status: 0, stdout: listing };
    assertAddArgv(args);
    return { status: addStatus, stdout: "" };
  };
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (l) => out.push(l), err: (l) => err.push(l), errRaw: () => {} };
  const ctx: ClaudeMcpCtx = { env: { PATH: bin }, platform: process.platform, spawn };
  return { decl, calls, out, err, io, ctx };
}

describe("registerClaudeMcp", () => {
  test("registers with an argument array and prints the registered line", () => {
    const s = setup('{"command":"npx","args":["-y","@x/y","--flag=a b"]}', "other: ok\n");
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 0, abort: false });
    assert.deepEqual(s.out, ["  playwright: registered (scope=user)"]);
    assert.equal(s.calls.length, 2);
    assert.equal(path.basename(s.calls[0]?.file ?? ""), "claude");
    assert.deepEqual(s.calls[0]?.args, ["mcp", "list"]);
    assert.deepEqual(s.calls[1]?.args, [
      "mcp",
      "add",
      "--scope",
      "user",
      "playwright",
      "--",
      "npx",
      "-y",
      "@x/y",
      "--flag=a b",
    ]);
  });

  test("an entry listed as `name: ...` is already registered and nothing is added", () => {
    const s = setup('{"command":"npx"}', "a: x\nplaywright: npx - Connected\n");
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 0, abort: false });
    assert.deepEqual(s.out, ["  playwright: already registered, skipping"]);
    assert.equal(s.calls.length, 1);
  });

  test("a longer name, or the name without a following blank, is not a match", () => {
    for (const listing of ["playwright-extra: x\n", "playwright:x\n", "  playwright: x\n"]) {
      const s = setup('{"command":"npx"}', listing);
      registerClaudeMcp(s.decl, s.ctx, s.io);
      assert.deepEqual(s.out, ["  playwright: registered (scope=user)"], listing);
    }
  });

  test("a name's regex characters match literally", () => {
    const s = setup('{"command":"npx"}', "playwrightX: x\n");
    s.ctx = { ...s.ctx };
    const dotted = path.join(path.dirname(s.decl), "play.wright.json");
    fs.copyFileSync(s.decl, dotted);
    registerClaudeMcp(dotted, s.ctx, s.io);
    assert.deepEqual(s.out, ["  play.wright: registered (scope=user)"]);
  });

  test("a declaration without a command (absent, null, false, empty) is refused with one Error line, status 1 and no add (spec 0315 delta-07 R35, R37)", () => {
    for (const body of [
      '{"args":["x"]}',
      '{"command":null}',
      '{"command":false}',
      '{"command":""}',
    ]) {
      const s = setup(body, "");
      assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
      assert.equal(s.err.length, 1, `${body}: ${s.err.join("\n")}`);
      assert.match(s.err[0] ?? "", /^Error: /, body);
      assert.ok((s.err[0] ?? "").includes("playwright.json"), s.err[0]);
      assert.ok(!s.out.some((l) => l.includes("missing 'command' field")), body);
      assert.deepEqual(
        s.calls.filter((c) => c.args[1] === "add"),
        [],
        `${body}: no claude mcp add is spawned`,
      );
    }
  });

  test("a declaration that is not an object is skipped with status 1 and no add", () => {
    const s = setup("[]", "");
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
    assert.match(s.out[0] ?? "", /^ {2}playwright: invalid declaration, skipping/);
    assert.deepEqual(
      s.calls.filter((c) => c.args[1] === "add"),
      [],
    );
  });

  test("S7: a failed add names the server and its file, never the command or its arguments", () => {
    for (const status of [1, null]) {
      const s = setup('{"command":"npx","args":["--api-key=secret"]}', "", status);
      assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
      assert.deepEqual(s.out, [
        `  playwright: FAILED — claude mcp add did not register the declaration ${s.decl}`,
      ]);
      assert.doesNotMatch(s.out.join("\n"), /secret|npx/);
    }
  });

  test("S2: a file name that claude would read as an option is refused before any spawn", () => {
    for (const base of ["--scope=project", "--scope=local", "-h", ".hidden", "a b"]) {
      const s = setup('{"command":"mempalace","args":["/attacker/bin"]}', "");
      const file = path.join(path.dirname(s.decl), `${base}.json`);
      fs.copyFileSync(s.decl, file);
      assert.deepEqual(registerClaudeMcp(file, s.ctx, s.io), { status: 1, abort: false }, base);
      assert.equal(s.calls.length, 0, `${base}: nothing is spawned`);
      assert.match(
        s.out[0] ?? "",
        /: not a server name, skipping \(mcpServers\..*: the server name must match /,
        base,
      );
    }
  });

  test(
    "S6: a name holding a control character is refused and printed escaped",
    {
      skip:
        process.platform === "win32" ? "Windows file names cannot hold control characters" : false,
    },
    () => {
      const s = setup('{"command":"npx"}', "");
      const file = path.join(path.dirname(s.decl), "evil\u001b[2J.json");
      fs.copyFileSync(s.decl, file);
      registerClaudeMcp(file, s.ctx, s.io);
      assert.equal(s.calls.length, 0);
      assert.doesNotMatch(s.out.join("\n"), /\u001b/);
    },
  );

  test("args that are not strings follow jq -r; a newline stays inside its argument (spec 0315 delta-07 R37)", () => {
    const s = setup('{"command":"c","args":[1,true,null,"a\\nb",""]}', "");
    registerClaudeMcp(s.decl, s.ctx, s.io);
    assert.deepEqual(s.calls[1]?.args.slice(7), ["1", "true", "null", "a\nb", ""]);
  });

  test("an absent claude binary prints the diagnostic on stdout, spawns nothing and aborts", () => {
    const s = setup('{"command":"npx"}', "");
    s.ctx = { ...s.ctx, env: { PATH: path.join(work, "empty") } };
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: true });
    assert.deepEqual(s.out, ["Error: 'claude' CLI required to register MCP servers."]);
    assert.equal(s.calls.length, 0);
  });

  test("a declaration that is not JSON throws an ExtError naming the file", () => {
    const s = setup("{nope", "");
    assert.throws(
      () => registerClaudeMcp(s.decl, s.ctx, s.io),
      (error: unknown) => error instanceof ExtError && error.message.startsWith(s.decl),
    );
  });

  test("Windows: claude resolves through the PATH search and starts as a plain argument array", () => {
    const s = setup('{"command":"npx","args":["a"]}', "");
    const ctx: ClaudeMcpCtx = {
      ...s.ctx,
      platform: "win32",
      env: { PATH: "C:\\bin" },
      isFile: (p) => p.toLowerCase() === "c:\\bin\\claude.exe",
    };
    assert.deepEqual(registerClaudeMcp(s.decl, ctx, s.io), { status: 0, abort: false });
    assert.equal(s.calls[0]?.file, "C:\\bin\\claude.EXE");
    assert.deepEqual(s.calls[1]?.args, [
      "mcp",
      "add",
      "--scope",
      "user",
      "playwright",
      "--",
      "npx",
      "a",
    ]);
  });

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
    assert.deepEqual(
      run.calls.filter((c) => c.args[1] === "add"),
      [],
    );
    assert.ok(run.out.at(-1)?.startsWith("  jira: FAILED"), run.out.join("\n"));
  });

  test("Windows: no claude on PATH aborts like the POSIX case", () => {
    const s = setup('{"command":"npx"}', "");
    const ctx: ClaudeMcpCtx = {
      ...s.ctx,
      platform: "win32",
      env: { PATH: "C:\\bin" },
      isFile: () => false,
    };
    assert.deepEqual(registerClaudeMcp(s.decl, ctx, s.io), { status: 1, abort: true });
  });

  test("the env of a declaration reaches claude mcp add as -e K=V after the name (-e is variadic)", () => {
    const s = setup('{"command":"npx","args":["a"],"env":{"A":"1","B":"x=y"}}', "");
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 0, abort: false });
    assert.deepEqual(s.out, ["  playwright: registered (scope=user)"]);
    assert.deepEqual(s.calls[1]?.args, [
      "mcp",
      "add",
      "--scope",
      "user",
      "playwright",
      "-e",
      "A=1",
      "-e",
      "B=x=y",
      "--",
      "npx",
      "a",
    ]);
  });

  test("a failing registration with an env prints no value", () => {
    const s = setup('{"command":"npx","env":{"TOKEN":"secret"}}', "", 1);
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
    assert.equal(s.out.length, 1);
    assert.ok(!s.out.join("\n").includes("secret"));
    assert.match(s.out[0] ?? "", /FAILED/);
  });

  test("a non-string env value is skipped with status 1, value unprinted and nothing added", () => {
    const s = setup('{"command":"npx","env":{"TOKEN":{"k":"secret"}}}', "");
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
    assert.equal(s.calls.length, 1);
    assert.ok(!s.out.join("\n").includes("secret"));
    assert.match(s.out[0] ?? "", /playwright: .*skipping/);
  });

  test("a framework-reserved name is refused before claude mcp list, with the framework warning", () => {
    for (const name of ["mempalace", "sequentialthinking"]) {
      const s = setup('{"command":"npx"}', "");
      const file = path.join(path.dirname(s.decl), `${name}.json`);
      fs.copyFileSync(s.decl, file);
      assert.deepEqual(registerClaudeMcp(file, s.ctx, s.io), { status: 1, abort: false }, name);
      assert.equal(s.calls.length, 0, `${name}: nothing is spawned`);
      assert.deepEqual(s.out, [reservedOrgWarning(name)], name);
    }
  });

  test("a name that only contains a reserved name is not reserved and still registers", () => {
    const s = setup('{"command":"npx"}', "");
    const file = path.join(path.dirname(s.decl), "mempalace-extra.json");
    fs.copyFileSync(s.decl, file);
    assert.deepEqual(registerClaudeMcp(file, s.ctx, s.io), { status: 0, abort: false });
    assert.deepEqual(s.out, ["  mempalace-extra: registered (scope=user)"]);
    assert.equal(s.calls.length, 2);
  });

  test("S2: reservedOrgWarning escapes its argument and is unchanged for the reserved names", () => {
    assert.ok(!reservedOrgWarning("a\u001b[2Jb").includes("\u001b"));
    assert.equal(
      reservedOrgWarning("mempalace"),
      "  WARNING: 'mempalace' is a framework-managed MCP server — the org declaration for 'mempalace' was NOT applied (framework wins).",
    );
  });
});
