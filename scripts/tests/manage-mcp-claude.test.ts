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
import { KEY_ROWS, SECRET, TYPE_ROWS, VALUE_ROWS } from "./lib/mcp-member-rows.ts";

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

  // Regression (spec 0315 delta-09 R39 to R41, plan review v1-F1): the handler refuses a malformed member as R35
  // refuses a missing endpoint, with one Error line on stderr, not the stdout "invalid declaration, skipping" line.
  const ROWS = [
    ...VALUE_ROWS.filter((r) =>
      [
        "a CR in a header value",
        "a LF in an env value",
        "a NUL in an env value",
        "a DEL in a header value",
        "a C1 U+0085 in a header value",
      ].includes(r.label),
    ),
    ...TYPE_ROWS.filter((r) =>
      [
        'a timeout "soon"',
        "a timeout 1.5",
        "args holding 3",
        "a cwd object",
        "args holding {}",
      ].includes(r.label),
    ),
    ...KEY_ROWS.filter((r) =>
      ["a header name with a colon", "an env key holding ="].includes(r.label),
    ),
  ];
  for (const row of ROWS)
    test(`${row.label} is refused with one Error line naming the file, the server and ${row.member}, status 1, no add, no skipping line`, () => {
      const s = setup(row.body, "");
      assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
      assert.equal(s.err.length, 1, `${row.body}: ${s.err.join("\n")}`);
      const line = s.err[0] ?? "";
      assert.match(line, /^Error: /);
      assert.ok(line.includes("playwright.json"), line);
      assert.ok(line.includes("mcpServers.playwright"), line);
      assert.ok(line.includes(row.member), line);
      assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(line), JSON.stringify(line));
      assert.ok(!s.out.some((l) => l.includes("invalid declaration, skipping")), s.out.join("\n"));
      assert.ok(!s.out.concat(s.err).join("\n").includes(SECRET), "no value is printed");
      assert.deepEqual(
        s.calls.filter((c) => c.args[1] === "add"),
        [],
        "no claude mcp add is spawned",
      );
    });

  test("v1-F2: a stdio member of the wrong type on a remote server is dropped with the R34 warning, not refused", () => {
    const s = setup('{"transport":"http","url":"https://e.x","cwd":{"x":1},"env":7}', "");
    registerClaudeMcp(s.decl, s.ctx, s.io, "artifacts/community/mcp-servers/playwright.json");
    assert.deepEqual(s.err, []);
    const warning = s.out.filter((l) => l.trimStart().startsWith("WARNING:"));
    assert.equal(warning.length, 1, s.out.join("\n"));
    assert.ok(warning[0]?.includes("cwd") && warning[0].includes("env"), warning[0]);
    assert.equal(s.calls.filter((c) => c.args[1] === "add").length, 1);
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

  test("args that are strings are passed verbatim; a newline stays inside its argument (spec 0315 delta-07 R37, delta-09 R40)", () => {
    const s = setup('{"command":"c","args":["1","true","null","a\\nb",""]}', "");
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

  test("a non-string env value is refused with one Error line on stderr, status 1, value unprinted and nothing spawned (spec 0315 delta-09 R40, v1-F1)", () => {
    const s = setup('{"command":"npx","env":{"TOKEN":{"k":"secret"}}}', "");
    assert.deepEqual(registerClaudeMcp(s.decl, s.ctx, s.io), { status: 1, abort: false });
    assert.equal(s.calls.length, 0);
    assert.ok(!s.out.concat(s.err).join("\n").includes("secret"));
    assert.deepEqual(s.out, []);
    assert.equal(s.err.length, 1);
    assert.match(
      s.err[0] ?? "",
      /^Error: .*playwright\.json: mcpServers\.playwright\.env\.TOKEN is not a string or null$/,
    );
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
