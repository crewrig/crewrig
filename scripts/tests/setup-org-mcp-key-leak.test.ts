// setup-org-mcp-key-leak.test.ts — a refused env or header key never reaches an output line whole, and bidirectional
// controls of a key or a server name are written as \u and four lower-case hex digits (spec 0315 delta-09 R41, R44;
// security review finding L1). A key such as `Authorization: Bearer <token>` is a secret typed into the wrong place:
// the refusal names the member, the server, the key's position and length and at most its first four allowed
// characters, never a whole token. Split from
// setup-org-mcp-channel-parity.test.ts and setup-org-mcp-fold.test.ts to keep every file under the size limit.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";

import { ANTIGRAVITY, CLAUDE, COPILOT, GEMINI } from "../lib/manage/descriptors.ts";
import { readScreenedOrgMcpManifest } from "../lib/setup/org-mcp-fold.ts";
import { tierAuthoredProblems } from "../lib/setup/tier-preflight.ts";
import { disposeForks, newFork, scratchRoots, withoutScratch } from "./lib/mcp-neutral-rig.ts";

after(disposeForks);

interface Row {
  readonly label: string;
  /** The declaration of the server `bad`. */
  readonly body: string;
  /** What the refusal names: the member. */
  readonly member: "headers" | "env";
  /** A text that must not appear in any output line. */
  readonly secret?: string;
  /** The refused key has an allowed leading run: the output holds its position `#1` and its length, `characters`. */
  readonly prefixed?: true;
  /** A key with a U+202E: the output names `cut` (the part before it), never `after`, and holds no raw bidi. */
  readonly bidi?: { readonly cut: string; readonly after: string; readonly key: string };
}

const remote = (headers: string): string =>
  `{"transport":"http","url":"https://e.x","headers":${headers}}`;

const ROWS: readonly Row[] = [
  {
    label: "a header key holding a token after a colon",
    body: remote('{"X-Token: SENTINEL-L1-7f3a":"v"}'),
    member: "headers",
    secret: "SENTINEL-L1-7f3a",
    prefixed: true,
  },
  {
    label: "a header key that is a whole Authorization line",
    body: remote('{"Authorization: Bearer sk-SENTINEL-L1-7f3a":null}'),
    member: "headers",
    secret: "SENTINEL-L1-7f3a",
    prefixed: true,
  },
  {
    label: "an env key holding a token after an equal sign",
    body: '{"command":"acme","env":{"TOKEN=SENTINEL-L1-9c2e":"1"}}',
    member: "env",
    secret: "SENTINEL-L1-9c2e",
    prefixed: true,
  },
  {
    label: "an env key that starts with an equal sign",
    body: '{"command":"acme","env":{"=SENTINEL-L1-9c2e":"1"}}',
    member: "env",
    secret: "SENTINEL-L1-9c2e",
  },
  {
    label: "a header key with no separator holding a token after a space",
    body: remote('{"Bearer SENTINEL-L1-5d1b":"v"}'),
    member: "headers",
    secret: "SENTINEL-L1-5d1b",
    prefixed: true,
  },
  {
    label: "a header key that is a whole token before a colon",
    body: remote('{"sk-SENTINEL-L1-a1b2:x":"v"}'),
    member: "headers",
    secret: "SENTINEL",
    prefixed: true,
  },
  {
    label: "an env key that is a whole token before an equal sign",
    body: '{"command":"acme","env":{"ghp_SENTINEL_L1_c3d4=1":"v"}}',
    member: "env",
    secret: "SENTINEL",
    prefixed: true,
  },
  {
    label: "a header key that is a JWT-like token before a space",
    body: remote('{"eyJhbGciOiJIUzI1NiJ9.SENTINEL-L1-e5f6.sig x":"v"}'),
    member: "headers",
    secret: "SENTINEL",
    prefixed: true,
  },
  {
    label: "a header key holding U+202E",
    body: remote(JSON.stringify({ "X\u202eA": "v" })),
    member: "headers",
    bidi: { cut: "X", after: "A", key: "X\u202eA" },
  },
  {
    label: "an env key holding U+202E",
    body: JSON.stringify({ command: "acme", env: { "A\u202eB": "1" } }),
    member: "env",
    bidi: { cut: "A", after: "B", key: "A\u202eB" },
  },
];

/** True when the text holds a raw bidirectional control (U+202A-202E, U+2066-2069). */
function hasRawBidi(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return true;
  }
  return false;
}

/**
 * The assertions of every channel: the server and the member named, no secret, bidirectional controls escaped. The
 * absence checks read the text without the scratch path `roots` (`scratchRoots` is the fork's own).
 */
function assertSafe(
  row: Row,
  lines: readonly string[],
  where: string,
  roots: readonly string[] = scratchRoots,
): void {
  const text = lines.join("\n");
  const elsewhere = withoutScratch(text, roots);
  assert.ok(text.includes("mcpServers.bad"), `${where}: names the server: ${text}`);
  assert.ok(text.includes(row.member), `${where}: names ${row.member}: ${text}`);
  if (row.secret !== undefined)
    assert.ok(!elsewhere.includes(row.secret), `${where}: leaks: ${text}`);
  if (row.prefixed || row.bidi)
    assert.ok(/#1\b/.test(text) && text.includes("characters"), `${where}: names the key: ${text}`);
  assert.ok(!hasRawBidi(elsewhere), `${where}: raw bidi: ${JSON.stringify(text)}`);
  if (row.bidi !== undefined) {
    const { cut, after, key } = row.bidi;
    assert.ok(text.includes(`'${cut}`), `${where}: names the cut prefix ${cut}: ${text}`);
    assert.ok(!elsewhere.includes(key), `${where}: prints the whole key: ${text}`);
    assert.ok(!elsewhere.includes(`${cut}${after}`), `${where}: prints past the cut: ${text}`);
    assert.ok(!elsewhere.includes(`'${after}`), `${where}: prints the part after the cut: ${text}`);
  }
}

describe("L1: fork mode and the two-root preflight refuse a key without echoing it, for the four CLIs", () => {
  for (const row of ROWS)
    it(`${row.label}: the preflight and each CLI refuse and print no secret and no raw bidirectional control`, () => {
      const probe = newFork();
      probe.declare("community", "bad.json", row.body);
      const problems = tierAuthoredProblems(probe.repo);
      assert.equal(problems.length, 1, problems.join("\n"));
      assertSafe(row, problems, "preflight");

      for (const d of [GEMINI, COPILOT, ANTIGRAVITY, CLAUDE]) {
        const f = newFork();
        f.declare("community", "bad.json", row.body);
        assert.equal(f.run(d, "mcp-servers", "bad").status, 1, d.cli);
        assertSafe(row, [...f.out, ...f.err], d.cli);
        assert.deepEqual(f.adds(), [], `${d.cli}: no claude mcp add`);
      }
    });
});

describe("L1: a server name holding U+202E is written escaped by the preflight and the Claude path", () => {
  it("the preflight and the Claude CLI refuse it and write the checked name escaped as \\u202e", () => {
    const name = "b\u202ead";
    const body = '{"command":"c","cwd":{"x":1}}';
    const probe = newFork();
    probe.declare("community", `${name}.json`, body);
    const problems = tierAuthoredProblems(probe.repo);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems.join("\n").includes("b\\u202ead"), problems.join("\n"));
    assert.ok(!hasRawBidi(problems.join("\n")), problems.join("\n"));

    const f = newFork();
    f.declare("community", `${name}.json`, body);
    assert.equal(f.run(CLAUDE, "mcp-servers", name).status, 1);
    const text = [...f.out, ...f.err].join("\n");
    assert.ok(text.includes("b\\u202ead"), text);
    assert.ok(!hasRawBidi(withoutScratch(text)), text);
    assert.deepEqual(f.adds(), []);
  });
});

describe("L1: the checkout fold refuses a key without echoing it", () => {
  let dir: string;
  const out: string[] = [];
  const err: string[] = [];
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "org-mcp-leak-")));
    out.length = 0;
    err.length = 0;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const screen = (servers: string) => {
    fs.writeFileSync(path.join(dir, "mcp-servers.org.json"), `{"mcpServers":${servers}}`);
    const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
    return readScreenedOrgMcpManifest({ io, repoDir: dir });
  };

  for (const row of ROWS)
    it(`${row.label}: the manifest folds nothing, one warning, no secret and no raw bidirectional control`, () => {
      const servers = screen(`{"good":{"command":"g"},"bad":${row.body}}`);

      assert.equal(servers.size, 0, "the manifest folds nothing");
      assert.equal(err.length, 1, err.join("\n"));
      assertSafe(row, [...out, ...err], "checkout fold");
    });

  it("a server name holding U+202E is written escaped in the warning", () => {
    const servers = screen('{"b\\u202ead":{"command":"c","cwd":{"x":1}}}');

    assert.equal(servers.size, 0);
    assert.equal(err.length, 1, err.join("\n"));
    assert.ok((err[0] ?? "").includes("b\\u202ead"), err[0]);
    assert.ok(!hasRawBidi(out.concat(err).join("\n")));
  });
});

describe("the absence checks skip the fork's scratch path, and nothing else", () => {
  // A scratch root whose mkdtemp suffix holds `AB`: the deterministic stand-in for the random one of a CI run.
  const ROOT = "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\mcp-neutral-PABpJi";
  const ENV_BIDI: Row = {
    label: "an env key holding U+202E",
    body: "",
    member: "env",
    bidi: { cut: "A", after: "B", key: "A\u202eB" },
  };
  const line = (root: string): string =>
    `Error: ${root}\\f47\\repo/artifacts/community/mcp-servers/bad.json: mcpServers.bad.env key #1 ('A\u2026', 3 characters)`;

  it("a scratch path holding AB passes the absence checks, printed with \\, with / or doubled by JSON", () => {
    for (const printed of [ROOT, ROOT.replaceAll("\\", "/"), ROOT.replaceAll("\\", "\\\\")])
      assertSafe(ENV_BIDI, [line(printed)], "proof", [ROOT]);
  });

  it("a real AB outside the scratch path still fails the absence checks", () => {
    assert.throws(
      () => assertSafe(ENV_BIDI, [`${line(ROOT)} (AB)`], "proof", [ROOT]),
      /prints past the cut/,
    );
  });
});
