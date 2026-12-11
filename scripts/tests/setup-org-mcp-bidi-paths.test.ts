// setup-org-mcp-bidi-paths.test.ts — a server name or a file path of the organization that holds U+202E is written
// escaped (backslash, u and four hex digits) on every path that prints it, never as the raw character (spec 0315 delta-09 R44; security
// re-check of PR #2298): the organization preflight (org-preflight.ts, its mcp-servers.org.json lines), the Claude
// handler (mcp-claude.ts, its skip line and its Error line) and the install of the authored types (tier-authored.ts).
// The tier preflight line is covered with the key rows in setup-org-mcp-key-leak.test.ts. Split from it to keep both
// files under the size limit. The raw character is never written in this file: a code-point helper finds it.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import * as jsYaml from "js-yaml";

import type { Io } from "../lib/extension/types.ts";
import { registerClaudeMcp } from "../lib/manage/mcp-claude.ts";
import type { ClaudeMcpCtx, SpawnFn } from "../lib/manage/mcp-claude.ts";
import { preflightOrganization } from "../lib/setup/org-preflight.ts";
import { SetupExit } from "../lib/setup/exit.ts";
import { installAuthoredTypes } from "../lib/setup/tier-authored.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";

const BIDI = String.fromCodePoint(0x202e);
const ESCAPED = "\\u202e";
const NO_CONTROL = process.platform === "win32" ? "Windows file names hold no bidi control" : false;

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const scratch = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "org-mcp-bidi-")));
  scratches.push(dir);
  return dir;
};

/** True when the text holds a raw bidirectional control (U+202A-202E, U+2066-2069). */
function hasRawBidi(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return true;
  }
  return false;
}

/** The whole output holds the escaped text of the control and no raw one. */
function assertEscaped(lines: readonly string[]): void {
  const text = lines.join("\n");
  assert.ok(text.includes(`b${ESCAPED}ad`), `the escaped name is printed: ${text}`);
  assert.ok(!hasRawBidi(text), `raw bidi: ${JSON.stringify(text)}`);
}

describe("R44: the organization preflight writes a server name of mcp-servers.org.json escaped", () => {
  it("a manifest server b-U+202E-ad is refused and its line holds the escaped text, no raw control", () => {
    const dir = scratch();
    fs.writeFileSync(
      path.join(dir, "mcp-servers.org.json"),
      JSON.stringify({ mcpServers: { [`b${BIDI}ad`]: { command: "c" } } }),
    );
    const err: string[] = [];
    const io: Io = {
      out: (l) => void err.push(l),
      err: (l) => void err.push(l),
      errRaw: (t) => void err.push(t),
    };

    const status = preflightOrganization({
      orgDir: dir,
      command: "setup",
      io,
      versionRoot: dir,
      yaml: jsYaml,
    });

    assert.equal(status, 1, err.join("\n"));
    assertEscaped(err);
  });
});

describe("R44: the Claude handler writes the server name and the file path escaped", () => {
  const rig = (base: string, declaration: string, dir = "decl") => {
    const root = scratch();
    const bin = path.join(root, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "claude"), "", { mode: 0o755 });
    fs.mkdirSync(path.join(root, dir));
    const file = path.join(root, dir, base);
    fs.writeFileSync(file, declaration);
    const lines: string[] = [];
    const calls: string[][] = [];
    const spawn: SpawnFn = (_file, args) => {
      calls.push([...args]);
      return { status: 0, stdout: "" };
    };
    const io: Io = {
      out: (l) => void lines.push(l),
      err: (l) => void lines.push(l),
      errRaw: () => {},
    };
    const ctx: ClaudeMcpCtx = { env: { PATH: bin }, platform: process.platform, spawn };
    return { file, lines, calls, io, ctx };
  };

  it(
    "a file b-U+202E-ad.json is skipped as not a server name, with the escaped text",
    { skip: NO_CONTROL },
    () => {
      const r = rig(`b${BIDI}ad.json`, '{"command":"c"}');

      const result = registerClaudeMcp(r.file, r.ctx, r.io);

      assert.deepEqual(result, { status: 1, abort: false });
      assert.ok(
        r.lines.some((l) => l.includes("not a server name, skipping")),
        r.lines.join("\n"),
      );
      assertEscaped(r.lines);
      assert.deepEqual(r.calls, [], "nothing is spawned");
    },
  );

  it(
    "a malformed member in a directory holding U+202E gives an Error line with the escaped path",
    { skip: NO_CONTROL },
    () => {
      const r = rig("acme.json", '{"command":"c","cwd":{"x":1}}', `b${BIDI}ad`);

      const result = registerClaudeMcp(r.file, r.ctx, r.io);

      assert.deepEqual(result, { status: 1, abort: false });
      assert.ok(
        r.lines.some((l) => l.startsWith("Error: ")),
        r.lines.join("\n"),
      );
      assertEscaped(r.lines);
    },
  );
});

describe("R44: the install of the authored types writes the declaration path escaped", () => {
  it(
    "gemini refuses b-U+202E-ad.json and the Error line holds the escaped text, no raw control",
    { skip: NO_CONTROL },
    () => {
      const root = scratch();
      const org = path.join(root, "org");
      const dir = path.join(org, "artifacts", "org", "mcp-servers");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `b${BIDI}ad.json`), '{"command":"c"}');
      fs.mkdirSync(path.join(root, "home"));
      const lines: string[] = [];
      const ctx: TierCtx = {
        io: {
          out: (l) => void lines.push(l),
          err: (l) => void lines.push(l),
          errRaw: () => undefined,
        },
        env: {},
        platform: process.platform,
        link: false,
        repoDir: path.join(root, "version"),
        home: path.join(root, "home"),
        org: { dir: org, staging: path.join(root, "staging") },
      };

      assert.throws(() => installAuthoredTypes({ ctx, cli: "gemini", tier: "org" }), SetupExit);

      assert.ok(
        lines.some((l) => l.startsWith("Error: ")),
        lines.join("\n"),
      );
      assertEscaped(lines);
    },
  );
});
