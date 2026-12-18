// manage-mcp-claude-members.test.ts — registerClaudeMcp refuses a malformed member as it refuses a missing endpoint
// (spec 0315 delta-09 R39 to R41, plan review v1-F1, v1-F2), split from manage-mcp-claude.test.ts to keep both files
// under the size limit.  is a stand-in behind the spawn seam; the file on PATH only has to exist.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import type { Io } from "../lib/extension/types.ts";
import { registerClaudeMcp } from "../lib/manage/mcp-claude.ts";
import type { ClaudeMcpCtx, SpawnFn } from "../lib/manage/mcp-claude.ts";
import { assertAddArgv } from "./lib/claude-add-argv.ts";
import { KEY_ROWS, SECRET, TYPE_ROWS, VALUE_ROWS } from "./lib/mcp-member-rows.ts";

let work: string;
let bin: string;
let n = 0;

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), "manage-mcp-claude-members-"));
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

describe("registerClaudeMcp refuses a malformed member", () => {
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
});
