// crewrig-install-record-guard.test.ts — the guards of the install record of a two-root `setup` (spec 0315 delta-04
// R25): what a record may name, and when a recorded placement is removed. The modules run in process against a
// temporary HOME: a record that names a path outside the CLI's home, or of another shape, is read as empty with one
// line; a placement is removed only when its digest matches, never through a link, and a link inside a removed
// directory is removed as a link, its target untouched. Linux and windows-latest (a link the platform refuses to
// create skips only the link cases).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import type { Spawner } from "../lib/setup/context.ts";
import { orgSteps } from "../lib/setup/flow.ts";
import type { Placement } from "../lib/setup/install-record.ts";
import { readRecord, recordFile, writeRecord } from "../lib/setup/install-record-file.ts";
import { currentDigest, entryDigest, removePlacement } from "../lib/setup/install-record-remove.ts";
import { pathDigest } from "../lib/setup/tree-digest.ts";
import { sourceHeld } from "../lib/setup/steps-install-record.ts";

const SHA = "0".repeat(64);

function tempHome(): string {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-record-")));
  process.once("exit", () => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function quietIo(): { lines: string[]; out: (l: string) => void; err: (l: string) => void } {
  const lines: string[] = [];
  return { lines, out: (l) => void lines.push(l), err: (l) => void lines.push(l) };
}

function put(home: string, rel: string, text: string): string {
  const abs = path.join(home, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
}

/** A directory link, or `false` where the platform refuses to create one. */
function linkDir(target: string, at: string): boolean {
  try {
    fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

const pathPlacement = (
  home: string,
  rel: string,
  source = "artifacts/org/skills/x",
): Placement & { kind: "path" } => {
  const digest = pathDigest(path.join(home, ...rel.split("/")));
  assert.ok(digest !== undefined, rel);
  return { kind: "path", path: rel, source, ...digest };
};

const neverSpawn: Spawner = () => {
  throw new Error("nothing is spawned");
};
const ctxOf = (home: string) => ({ home, platform: process.platform, io: quietIo() });

describe("R25: a record names only placements under the CLI's own home", () => {
  const valid = {
    kind: "path",
    path: ".claude/skills/x",
    type: "dir",
    sha256: SHA,
    source: "artifacts/org/skills/x",
  };
  const cases: [string, Record<string, unknown>][] = [
    ["a parent segment", { ...valid, path: ".claude/../../etc/passwd" }],
    ["an absolute path", { ...valid, path: "/etc/passwd" }],
    ["a backslash", { ...valid, path: ".claude\\skills\\x" }],
    ["a drive", { ...valid, path: "C:/x/y" }],
    ["another CLI's home", { ...valid, path: ".gemini/skills/x" }],
    ["the CLI home itself", { ...valid, path: ".claude" }],
    ["a malformed digest", { ...valid, sha256: "abc" }],
    ["a source outside the tiers", { ...valid, source: "config/ORGANIZATION.md" }],
    ["a link type", { ...valid, type: "link" }],
    [
      "a spawned name that is an option",
      {
        kind: "entry",
        type: "entry",
        file: ".claude.json",
        key: "mcpServers",
        name: "-x",
        sha256: SHA,
        source: "mcp-servers.org.json",
      },
    ],
  ];
  for (const [what, placement] of cases)
    test(`${what}: the record is read as empty, with one line naming it`, () => {
      const home = tempHome();
      put(
        home,
        ".crewrig/install-records/claude.json",
        JSON.stringify({ version: 1, cli: "claude", placements: [valid, placement] }),
      );
      const io = quietIo();
      assert.deepEqual(readRecord(home, "claude", io), []);
      assert.equal(io.lines.length, 1);
      assert.ok(io.lines[0]?.includes(recordFile(home, "claude")));
    });

  test("an absent record is a first run: empty, no line; a valid record reads back", () => {
    const home = tempHome();
    const io = quietIo();
    assert.deepEqual(readRecord(home, "claude", io), []);
    writeRecord(home, "claude", [valid as Placement]);
    assert.deepEqual(readRecord(home, "claude", io), [valid]);
    assert.deepEqual(io.lines, []);
  });

  test("the write is atomic, leaves no temporary file, and drops what the read would refuse", () => {
    const home = tempHome();
    writeRecord(home, "gemini", [{ ...(valid as Placement), path: "../escape" } as Placement]);
    const dir = path.dirname(recordFile(home, "gemini"));
    assert.deepEqual(fs.readdirSync(dir), ["gemini.json"]);
    assert.deepEqual(readRecord(home, "gemini", quietIo()), []);
    if (process.platform !== "win32")
      assert.equal(fs.statSync(recordFile(home, "gemini")).mode & 0o777, 0o600);
  });
});

describe("R25: a recorded placement is removed only when its digest matches, never through a link", () => {
  test("a matching directory is removed; a changed one stays; a missing one is gone", () => {
    const home = tempHome();
    put(home, ".claude/skills/a/SKILL.md", "a\n");
    put(home, ".claude/skills/b/SKILL.md", "b\n");
    const a = pathPlacement(home, ".claude/skills/a");
    const b = pathPlacement(home, ".claude/skills/b");
    fs.appendFileSync(path.join(home, ".claude/skills/b/SKILL.md"), "mine\n");
    assert.equal(removePlacement(ctxOf(home), neverSpawn, a).outcome, "removed");
    assert.equal(fs.existsSync(path.join(home, ".claude/skills/a")), false);
    assert.equal(removePlacement(ctxOf(home), neverSpawn, b).outcome, "changed");
    assert.equal(
      fs.readFileSync(path.join(home, ".claude/skills/b/SKILL.md"), "utf8"),
      "b\nmine\n",
    );
    assert.equal(removePlacement(ctxOf(home), neverSpawn, a).outcome, "gone");
    assert.deepEqual(fs.readdirSync(path.join(home, ".claude/skills")), ["b"], "no aside is left");
  });

  test("a parent segment that is a link, or a placement that is a link, is never followed", (t) => {
    const home = tempHome();
    const outside = tempHome();
    put(outside, "skills/x/SKILL.md", "x\n");
    const victim = pathPlacement(outside, "skills/x");
    fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
    if (!linkDir(path.join(outside, "skills"), path.join(home, ".claude", "skills")))
      return t.skip("the platform refuses directory links");
    const viaLink: Placement = { ...victim, path: ".claude/skills/x" };
    assert.equal(removePlacement(ctxOf(home), neverSpawn, viaLink).outcome, "unsafe");
    fs.rmSync(path.join(home, ".claude", "skills"));
    fs.mkdirSync(path.join(home, ".claude", "skills"));
    linkDir(path.join(outside, "skills", "x"), path.join(home, ".claude", "skills", "x"));
    assert.equal(removePlacement(ctxOf(home), neverSpawn, viaLink).outcome, "unsafe");
    assert.equal(fs.readFileSync(path.join(outside, "skills/x/SKILL.md"), "utf8"), "x\n");
  });

  test("a link inside a removed directory is removed as a link; its target is untouched", (t) => {
    const home = tempHome();
    const outside = tempHome();
    put(outside, "keep/data.txt", "precious\n");
    put(home, ".gemini/skills/s/SKILL.md", "s\n");
    if (!linkDir(path.join(outside, "keep"), path.join(home, ".gemini/skills/s/escape")))
      return t.skip("the platform refuses directory links");
    const s = pathPlacement(home, ".gemini/skills/s");
    assert.equal(removePlacement(ctxOf(home), neverSpawn, s).outcome, "removed");
    assert.equal(fs.readFileSync(path.join(outside, "keep/data.txt"), "utf8"), "precious\n");
  });
});

describe("R25: an entry is removed from its file only when it is what setup wrote", () => {
  test("a JSON entry: removed with the other entries kept; a changed entry stays", () => {
    const home = tempHome();
    const file = put(
      home,
      ".copilot/mcp-config.json",
      JSON.stringify({ mcpServers: { org: { command: "o" }, mine: { command: "m" } } }),
    );
    const entry = {
      kind: "entry",
      file: ".copilot/mcp-config.json",
      key: "mcpServers",
      name: "org",
      source: "mcp-servers.org.json",
      sourceEntry: "org",
    } as const;
    const recorded: Placement = {
      ...entry,
      ...(currentDigest(home, entry) as { type: "entry"; sha256: string }),
    };
    const changed: Placement = { ...recorded, sha256: entryDigest("other").sha256 };
    assert.equal(removePlacement(ctxOf(home), neverSpawn, changed).outcome, "changed");
    assert.equal(removePlacement(ctxOf(home), neverSpawn, recorded).outcome, "removed");
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
      mcpServers: { mine: { command: "m" } },
    });
  });

  test("a Claude Code server is removed with claude mcp remove, never by editing ~/.claude.json", () => {
    const home = tempHome();
    put(home, ".claude.json", JSON.stringify({ mcpServers: { org: { command: "o" } } }));
    const entry = {
      kind: "entry",
      file: ".claude.json",
      key: "mcpServers",
      name: "org",
      source: "mcp-servers.org.json",
    } as const;
    const recorded: Placement = {
      ...entry,
      ...(currentDigest(home, entry) as { type: "entry"; sha256: string }),
    };
    const calls: string[][] = [];
    const spawn: Spawner = (argv) => (calls.push([...argv]), { status: 0, stdout: "", stderr: "" });
    assert.equal(removePlacement(ctxOf(home), spawn, recorded).outcome, "removed");
    assert.deepEqual(calls, [["claude", "mcp", "remove", "--scope", "user", "org"]]);
  });
});

describe("R25: the source of a placement, and the place of the step", () => {
  test("a manifest server is held while the manifest declares it; a tier entry while it exists", () => {
    const org = tempHome();
    put(org, "mcp-servers.org.json", JSON.stringify({ mcpServers: { kept: {} } }));
    const entry = (name: string) =>
      ({
        kind: "entry",
        file: ".gemini/settings.json",
        key: "mcpServers",
        name,
        source: "mcp-servers.org.json",
        sourceEntry: name,
      }) as const;
    assert.equal(sourceHeld(org, entry("kept")), true);
    assert.equal(sourceHeld(org, entry("dropped")), false);
    put(org, "mcp-servers.org.json", "{ broken");
    assert.equal(sourceHeld(org, entry("dropped")), true, "doubt never removes");
    put(org, "artifacts/org/skills/x/SKILL.md", "x\n");
    assert.equal(
      sourceHeld(org, { kind: "path", path: ".claude/skills/x", source: "artifacts/org/skills/x" }),
      true,
    );
    assert.equal(
      sourceHeld(org, { kind: "path", path: ".claude/skills/y", source: "artifacts/org/skills/y" }),
      false,
    );
  });

  test("the install record runs after every install and right before the summary", () => {
    const steps = orgSteps([
      "rules-shared",
      "mcp",
      "tiers",
      "hooks-rewrite-installed",
      "usage-capture",
      "summary",
    ]);
    assert.deepEqual(steps.slice(-4), ["usage-capture", "org-hooks", "install-record", "summary"]);
    assert.ok(steps.indexOf("distribution-skills") < steps.indexOf("install-record"));
  });
});
