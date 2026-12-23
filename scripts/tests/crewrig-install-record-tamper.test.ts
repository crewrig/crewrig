// crewrig-install-record-tamper.test.ts — the install record never reaches what setup did not write, and never a
// framework placement (spec 0315 delta-04 R25; security pass of PR #2275, S1 and S2). The `install-record` step runs in
// process against a throwaway HOME and organization directory, never the real home:
//   - S2: a record whose placement names the operator's settings, another key of `~/.claude.json`, a framework MCP
//     server, a framework rule file or a file of the CLI home is damaged as a whole: one line, nothing removed, nothing
//     spawned, a new record written;
//   - S1: an organization skill whose name differs from `init-team` only by case is never recorded nor removed in
//     place of it, by its folded spelling or by its identity on disk; the preflight refuses such a name.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import type { Spawner } from "../lib/setup/context.ts";
import type { StepEnv } from "../lib/setup/descriptor.ts";
import {
  foldKey,
  newPlacementLog,
  noteTierPlacement,
  protectPath,
  sourceKey,
} from "../lib/setup/install-record.ts";
import type { PlacementLog } from "../lib/setup/install-record.ts";
import { recordFile } from "../lib/setup/install-record-file.ts";
import { entryDigest, readEntry, removePlacement } from "../lib/setup/install-record-remove.ts";
import { pathDigest } from "../lib/setup/tree-digest.ts";
import { installRecordSteps, protection } from "../lib/setup/steps-install-record.ts";
import { frameworkNameProblems, tierSources } from "../lib/setup/tier-components.ts";
import { frameworkRuleFiles } from "../lib/setup/tier-preflight.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const yaml: unknown = await import("js-yaml");

function tempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-tamper-")));
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(root: string, rel: string, text: string): string {
  const abs = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
}

const skillMd = (name: string): string =>
  `---\nname: ${name}\ndescription: "x"\ntype: skill\n---\n\nBody.\n`;
const sha = (abs: string): string =>
  createHash("sha256").update(fs.readFileSync(abs)).digest("hex");

/** The placements of the record of Claude Code under `home`. */
function recorded(home: string): unknown[] {
  const doc = JSON.parse(fs.readFileSync(recordFile(home, "claude"), "utf8")) as {
    placements: unknown[];
  };
  return doc.placements;
}

interface Run {
  lines: string[];
  spawned: string[][];
}

/** One `install-record` step of a two-root run for `cli`, with the placements of `log`. */
async function step(
  home: string,
  orgDir: string,
  log: PlacementLog,
  sources = new Map<string, string>(),
): Promise<Run> {
  const run: Run = { lines: [], spawned: [] };
  const spawn: Spawner = (argv) => (
    run.spawned.push([...argv]),
    { status: 0, stdout: "", stderr: "" }
  );
  const io = {
    out: (l: string) => void run.lines.push(l),
    err: (l: string) => void run.lines.push(l),
  };
  const ctx = {
    home,
    cli: "claude",
    io,
    platform: process.platform,
    env: {},
    org: { dir: orgDir, staging: orgDir, sources },
    placements: log,
  };
  const fn = installRecordSteps["install-record"];
  assert.ok(fn !== undefined);
  await fn({ ctx, spawn } as unknown as StepEnv);
  return run;
}

describe("S2: a record names only the placements setup writes", () => {
  const home = tempDir();
  const org = tempDir();
  const settings = put(
    home,
    ".claude/settings.json",
    JSON.stringify({ permissions: { deny: ["Bash(rm -rf *)"] } }),
  );
  const claudeJson = put(
    home,
    ".claude.json",
    JSON.stringify({ mcpServers: { mempalace: { command: "m" } }, projects: { p: {} } }),
  );
  const claudeMd = put(home, ".claude/CLAUDE.md", "the operator's own file\n");
  const rule = [...frameworkRuleFiles()].find((rel) => rel.startsWith(".claude/rules/0"));
  assert.ok(rule !== undefined, "a framework rule file of Claude Code");
  const ruleFile = put(home, rule, "core rule\n");
  const source = "artifacts/org/skills/gone";
  const entry = (file: string, abs: string, key: string, name: string) => {
    const value = readEntry(abs, key, name);
    assert.ok(value !== undefined, `${file} .${key}.${name}`);
    return {
      kind: "entry",
      file,
      key,
      name,
      source,
      type: "entry",
      sha256: entryDigest(value).sha256,
    };
  };
  const cases: [string, Record<string, unknown>][] = [
    [
      "the operator's settings key",
      entry(".claude/settings.json", settings, "permissions", "deny"),
    ],
    ["a framework MCP server", entry(".claude.json", claudeJson, "mcpServers", "mempalace")],
    ["another key of ~/.claude.json", entry(".claude.json", claudeJson, "projects", "p")],
    [
      "a file of the CLI home",
      { kind: "path", path: ".claude/CLAUDE.md", source, type: "file", sha256: sha(claudeMd) },
    ],
    [
      "a framework rule file",
      { kind: "path", path: rule, source, type: "file", sha256: sha(ruleFile) },
    ],
  ];
  for (const [what, placement] of cases)
    test(`${what}: the record is damaged, nothing is removed or spawned, a new record is written`, async () => {
      const before = [settings, claudeJson, claudeMd, ruleFile].map((f) =>
        fs.readFileSync(f, "utf8"),
      );
      put(
        home,
        ".crewrig/install-records/claude.json",
        JSON.stringify({ version: 1, cli: "claude", placements: [placement] }),
      );

      const run = await step(home, org, newPlacementLog());

      assert.equal(run.lines.length, 1, run.lines.join("\n"));
      assert.match(
        run.lines[0] ?? "",
        /install record .* is unreadable or not of the expected shape/,
      );
      assert.deepEqual(run.spawned, []);
      assert.deepEqual(
        [settings, claudeJson, claudeMd, ruleFile].map((f) => fs.readFileSync(f, "utf8")),
        before,
      );
      assert.deepEqual(recorded(home), []);
    });

  test("the removal refuses a framework server and another key of ~/.claude.json on its own", () => {
    const ctx = {
      home,
      platform: process.platform,
      io: { out: () => undefined, err: () => undefined },
    };
    const never: Spawner = () => assert.fail("nothing is spawned");
    for (const [, placement] of cases.slice(1, 3))
      assert.equal(removePlacement(ctx, never, placement as never).outcome, "unsafe");
  });
});

describe("S1: an organization name that folds onto a framework placement", () => {
  test("folding: case and Unicode normalization give one key", () => {
    assert.equal(foldKey(".claude/skills/Init-Team"), foldKey(".claude/skills/init-team"));
    assert.equal(foldKey("café"), foldKey("café"));
    const isProtected = protection(tempDir(), new Set([".claude/skills/init-team"]));
    assert.equal(isProtected(".claude/skills/INIT-team"), true);
    assert.equal(isProtected(".claude/skills/acme"), false);
  });

  test("a record naming the folded spelling never removes the framework placement", async () => {
    const home = tempDir();
    const org = tempDir();
    const initTeam = put(home, ".claude/skills/init-team/SKILL.md", "framework init-team\n");
    const digest = pathDigest(path.dirname(initTeam))?.sha256;
    const stale = {
      kind: "path",
      path: ".claude/skills/Init-team",
      source: "artifacts/org/skills/Init-team",
      type: "dir",
      sha256: digest,
    };
    put(
      home,
      ".crewrig/install-records/claude.json",
      JSON.stringify({ version: 1, cli: "claude", placements: [stale] }),
    );
    const log = newPlacementLog();
    protectPath({ home, placements: log }, path.dirname(initTeam));

    const run = await step(home, org, log);

    assert.deepEqual(run.lines, []);
    assert.equal(fs.readFileSync(initTeam, "utf8"), "framework init-team\n");
    assert.deepEqual(recorded(home), []);
  });

  test("on a case-insensitive volume, Init-team placed over init-team is never recorded nor removed", async (t) => {
    const home = tempDir();
    const org = tempDir();
    fs.mkdirSync(path.join(home, "Probe"));
    if (!fs.existsSync(path.join(home, "probe")))
      return t.skip("the volume is case-sensitive: Init-team and init-team are two directories");
    const skills = path.join(home, ".claude", "skills");
    put(org, "artifacts/org/skills/Init-team/SKILL.md", skillMd("Init-team"));
    const sources = new Map([
      [sourceKey("org", "skill", "Init-team"), "artifacts/org/skills/Init-team"],
    ]);
    const first = newPlacementLog();
    put(skills, "Init-team/SKILL.md", "org\n");
    noteTierPlacement(
      { home, org: { dir: org, sources }, placements: first },
      "org",
      "skill",
      "Init-team",
      path.join(skills, "Init-team"),
    );
    fs.rmSync(path.join(skills, "init-team"), { recursive: true });
    put(skills, "init-team/SKILL.md", "framework init-team\n");
    protectPath({ home, placements: first }, path.join(skills, "init-team"));
    await step(home, org, first, sources);
    assert.deepEqual(recorded(home), []);

    fs.rmSync(path.join(org, "artifacts/org/skills/Init-team"), { recursive: true });
    const second = newPlacementLog();
    protectPath({ home, placements: second }, path.join(skills, "init-team"));
    await step(home, org, second);
    assert.equal(
      fs.readFileSync(path.join(skills, "init-team", "SKILL.md"), "utf8"),
      "framework init-team\n",
    );
  });

  test("the preflight refuses a component whose name is an init-* or library name once case is ignored", () => {
    const org = tempDir();
    put(org, "artifacts/org/skills/team/SKILL.md", skillMd("Init-Team"));
    put(org, "artifacts/community/commands/report.md", skillMd("HARNESS-report"));
    put(
      org,
      "artifacts/community/agents/curator/AGENT.md",
      skillMd("harness-curator").replace("type: skill", "type: agent"),
    );
    put(org, "artifacts/org/skills/acme/SKILL.md", skillMd("acme-own"));

    const problems = frameworkNameProblems(org, REPO, yaml);

    assert.deepEqual(problems.map((p) => p.split(":")[0]).sort(), [
      "artifacts/community/agents/curator",
      "artifacts/community/commands/report.md",
      "artifacts/org/skills/team",
    ]);
    assert.match(problems.join("\n"), /'Init-Team' is the framework's 'init-team'/);
  });

  test("the source of a component is its folder, read under the name it installs as (S3)", () => {
    const org = tempDir();
    put(org, "artifacts/org/skills/my-dir/SKILL.md", skillMd("other"));
    put(org, "artifacts/community/commands/c.md", skillMd("cmd-named"));
    const sources = tierSources(org, yaml);
    assert.equal(sources.get(sourceKey("org", "skill", "other")), "artifacts/org/skills/my-dir");
    assert.equal(
      sources.get(sourceKey("community", "skill", "cmd-named")),
      "artifacts/community/commands/c.md",
    );
    assert.equal(sources.has(sourceKey("org", "skill", "my-dir")), false);
  });
});
