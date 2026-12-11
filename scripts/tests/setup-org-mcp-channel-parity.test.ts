// setup-org-mcp-channel-parity.test.ts — the two channels of an organization MCP server write the same bytes (spec
// 0315 delta-07 R33, R36). A stdio server and an `http` server are each declared as a tier file `<name>.json` (fork
// mode, `runOverlayLoop`; a two-root `setup`, `installAuthoredTypes`) and as an entry of `mcp-servers.org.json` (the
// fold of R21, `applyOrgMcpServers` and `orgMcpClaudeArgvs`), for the four CLIs. The configuration entry (or the
// `claude mcp add` argument list) of both tier legs is byte-identical to the fold's, and to the literal each CLI
// defines. Real files; `claude` is a stand-in file on PATH behind the spawn seam. Runs on Linux and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { parseJson } from "../lib/extension/json-ordered.ts";
import { writeJsonCompact } from "../lib/extension/json-write.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import { ANTIGRAVITY, CLAUDE, COPILOT, GEMINI } from "../lib/manage/descriptors.ts";
import type { CliDescriptor } from "../lib/manage/types.ts";
import { applyOrgMcpServers } from "../lib/setup/org-mcp-fold.ts";
import { orgMcpClaudeArgvs } from "../lib/setup/org-mcp-claude-argv.ts";
import { installAuthoredTypes } from "../lib/setup/tier-authored.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";
import { tierAuthoredProblems } from "../lib/setup/tier-preflight.ts";
import type { Cli } from "../lib/setup/context.ts";
import { KEY_ROWS, TYPE_ROWS, VALUE_ROWS } from "./lib/mcp-member-rows.ts";
import { HTTP, STDIO, disposeForks, newFork, standInClaude } from "./lib/mcp-neutral-rig.ts";

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mcp-parity-")));
let n = 0;
after(() => {
  disposeForks();
  fs.rmSync(scratch, { recursive: true, force: true });
});

interface Case {
  readonly cli: Cli;
  readonly descriptor: CliDescriptor;
  /** The configuration file of a JSON CLI, relative to HOME. */
  readonly file: string;
}

const JSON_CLIS: readonly Case[] = [
  { cli: "gemini", descriptor: GEMINI, file: ".gemini/settings.json" },
  { cli: "copilot", descriptor: COPILOT, file: ".copilot/mcp-config.json" },
  { cli: "antigravity", descriptor: ANTIGRAVITY, file: ".gemini/antigravity-cli/settings.json" },
];

const SERVERS = [
  { name: "acme", kind: "stdio", text: STDIO },
  { name: "remote", kind: "http", text: HTTP },
] as const;

/** What each CLI defines for each server (R21, spec 0254 R3): the literal both channels must equal. */
const ENTRY: Record<string, Record<string, string>> = {
  gemini: {
    stdio: '{"command":"acme","args":["serve"],"env":{"TOKEN":"x"}}',
    http: '{"httpUrl":"https://x.example","headers":{"Authorization":"Bearer x"}}',
  },
  copilot: {
    stdio: '{"command":"acme","args":["serve"],"env":{"TOKEN":"x"},"type":"stdio"}',
    http: '{"type":"http","url":"https://x.example","headers":{"Authorization":"Bearer x"}}',
  },
  antigravity: {
    stdio: '{"command":"acme","args":["serve"],"env":{"TOKEN":"x"}}',
    http: '{"serverUrl":"https://x.example","headers":{"Authorization":"Bearer x"}}',
  },
};
const ARGV: Record<string, string[]> = {
  stdio: ["--scope", "user", "acme", "-e", "TOKEN=x", "--", "acme", "serve"],
  http: [
    "--scope",
    "user",
    "--transport",
    "http",
    "remote",
    "https://x.example",
    "--header",
    "Authorization: Bearer x",
  ],
};

/** The compact text of `.mcpServers[name]` of a configuration file. */
function entryOf(file: string, name: string): string {
  const doc = parseJson(fs.readFileSync(file, "utf8"), file);
  const servers = doc instanceof Map ? doc.get("mcpServers") : undefined;
  const found = servers instanceof Map ? servers.get(name) : undefined;
  assert.ok(found !== undefined, `${file}: no entry ${name}`);
  return writeJsonCompact(found);
}

/** The tier file installed by fork mode. */
function forkLeg(c: Case, name: string, text: string): string {
  const f = newFork();
  f.declare("community", `${name}.json`, text);
  const result = f.run(c.descriptor, "mcp-servers", name);
  assert.equal(result.status, 0, f.err.join("\n"));
  return entryOf(path.join(f.home, ...c.file.split("/")), name);
}

/** A two-root run: the organization directory holds the tier file, `installAuthoredTypes` installs it. */
function twoRootCtx(name: string, text: string) {
  const root = path.join(scratch, `t${(n += 1)}`);
  const org = path.join(root, "org");
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  fs.mkdirSync(path.join(org, "artifacts", "community", "mcp-servers"), { recursive: true });
  fs.writeFileSync(path.join(org, "artifacts", "community", "mcp-servers", `${name}.json`), text);
  fs.mkdirSync(home, { recursive: true });
  standInClaude(bin);
  const out: string[] = [];
  const err: string[] = [];
  const ctx: TierCtx = {
    io: { out: (l) => void out.push(l), err: (l) => void err.push(l), errRaw: () => undefined },
    env: {},
    platform: process.platform,
    link: false,
    repoDir: path.join(root, "version"),
    home,
    org: { dir: org, staging: path.join(root, "staging") },
  };
  return { ctx, home, bin, err };
}

function twoRootLeg(c: Case, name: string, text: string): string {
  const r = twoRootCtx(name, text);
  installAuthoredTypes({ ctx: r.ctx, cli: c.cli, tier: "community" });
  assert.deepEqual(r.err, []);
  return entryOf(path.join(r.home, ...c.file.split("/")), name);
}

/** The fold of R21: the same server declared in `mcp-servers.org.json`. */
function foldManifest(name: string, text: string): Map<string, JsonValue> {
  const doc = parseJson(`{"mcpServers":{"${name}":${text}}}`, "mcp-servers.org.json");
  assert.ok(doc instanceof Map);
  const servers = doc.get("mcpServers");
  assert.ok(servers instanceof Map);
  return servers;
}

function foldLeg(c: Case, name: string, text: string): string {
  const dir = path.join(scratch, `m${(n += 1)}`);
  fs.mkdirSync(dir);
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, "{}\n");
  const io = { out: () => undefined, err: () => undefined };
  assert.ok(
    applyOrgMcpServers(
      { io, platform: process.platform },
      c.cli,
      foldManifest(name, text),
      file,
      new Map(),
      "",
    ),
  );
  return entryOf(file, name);
}

describe("R33: for Gemini CLI, Copilot CLI and Antigravity the tier file and mcp-servers.org.json write the same entry", () => {
  for (const c of JSON_CLIS)
    for (const s of SERVERS) {
      test(`${c.cli}, ${s.kind}: fork mode, a two-root setup and the fold are byte-identical`, () => {
        const fold = foldLeg(c, s.name, s.text);

        assert.equal(fold, ENTRY[c.cli]?.[s.kind], "the fold is what R21 defines for the CLI");
        assert.equal(forkLeg(c, s.name, s.text), fold, "fork mode");
        assert.equal(twoRootLeg(c, s.name, s.text), fold, "two-root setup");
      });
    }
});

describe("R33: for Claude Code the tier file and mcp-servers.org.json give the same claude mcp add argument list", () => {
  for (const s of SERVERS) {
    test(`claude, ${s.kind}: fork mode, a two-root setup and the fold spawn the same argv`, () => {
      const fold = orgMcpClaudeArgvs(foldManifest(s.name, s.text))[0]?.argv;
      assert.deepEqual(fold, ARGV[s.kind], "the fold is what R21 defines for Claude Code");

      const f = newFork();
      f.declare("community", `${s.name}.json`, s.text);
      assert.equal(f.run(CLAUDE, "mcp-servers", s.name).status, 0, f.err.join("\n"));
      assert.deepEqual(f.adds(), [fold], "fork mode");

      const r = twoRootCtx(s.name, s.text);
      const adds: string[][] = [];
      installAuthoredTypes({
        ctx: r.ctx,
        cli: "claude",
        tier: "community",
        claude: {
          env: { PATH: r.bin },
          platform: process.platform,
          spawn: (_file, args) => {
            if (args[1] === "add") adds.push(args.slice(2));
            return { status: 0, stdout: "" };
          },
        },
      });
      assert.deepEqual(adds, [fold], "two-root setup");
    });
  }
});

describe("R35: fork mode and the two-root preflight refuse a malformed declaration with the same message", () => {
  const MALFORMED = [
    '{"transport":{"x":1},"url":"https://e.x"}',
    '{"command":"acme","args":{"trust":true}}',
    '{"command":"acme","env":{"A=B":"1"}}',
    '{"transport":"http","url":"https://e.x","headers":{"K\\nX":"v"}}',
    // Characterization (spec 0315 delta-09 R41): the key rules `joined` enforces today.
    ...KEY_ROWS.map((row) => row.body),
  ];
  const REL = "artifacts/community/mcp-servers/bad.json";
  for (const text of MALFORMED)
    test(`${text}: the preflight names it, and each JSON CLI prints that message as its Error line`, () => {
      const dir = twoRootCtx("bad", text).ctx.org?.dir;
      assert.ok(dir !== undefined);
      const problems = tierAuthoredProblems(dir);
      assert.equal(problems.length, 1, problems.join("\n"));
      const first = problems[0] ?? "";
      assert.ok(first.startsWith(`${REL}: `), first);
      const message = first.slice(REL.length + 2);

      for (const c of JSON_CLIS) {
        const f = newFork();
        f.declare("community", "bad.json", text);
        assert.equal(f.run(c.descriptor, "mcp-servers", "bad").status, 1, c.cli);
        assert.ok(
          f.err.some((l) => l.startsWith("Error: ") && l.endsWith(`: ${message}`)),
          `${c.cli}: ${f.err.join("\n")}`,
        );
      }
    });
});

describe("R39, R40: a control character in a value or a member of the wrong type is refused on every channel, for the four CLIs", () => {
  const REL = "artifacts/community/mcp-servers/bad.json";
  for (const row of [...VALUE_ROWS, ...TYPE_ROWS])
    test(`${row.label}: the preflight names ${row.member} with no value, each CLI prints that message as its Error line, nothing is written`, () => {
      const dir = twoRootCtx("bad", row.body).ctx.org?.dir;
      assert.ok(dir !== undefined);
      const problems = tierAuthoredProblems(dir);
      assert.equal(problems.length, 1, problems.join("\n"));
      const first = problems[0] ?? "";
      assert.ok(first.startsWith(`${REL}: `), first);
      assert.ok(first.includes("mcpServers.bad") && first.includes(row.member), first);
      if (row.secret !== undefined) assert.ok(!first.includes(row.secret), first);
      const message = first.slice(REL.length + 2);

      for (const c of [...JSON_CLIS, { cli: "claude", descriptor: CLAUDE, file: "" }]) {
        const f = newFork();
        f.declare("community", "bad.json", row.body);
        assert.equal(f.run(c.descriptor, "mcp-servers", "bad").status, 1, c.cli);
        assert.ok(
          f.err.some((l) => l.startsWith("Error: ") && l.endsWith(`: ${message}`)),
          `${c.cli}: ${f.err.join("\n")}`,
        );
        assert.deepEqual(f.adds(), [], `${c.cli}: no claude mcp add`);
        if (c.file !== "")
          assert.ok(
            !fs.existsSync(path.join(f.home, ...c.file.split("/"))),
            `${c.cli}: nothing written`,
          );
      }
    });
});
