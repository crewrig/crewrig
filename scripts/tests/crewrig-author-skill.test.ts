// crewrig-author-skill.test.ts — the library skill `org-authoring` (spec 0320 R5, R7 to R10, R21; spec 0324 R22), in mode B:
// the archive of a fresh framework compile, extracted by the launcher; every command runs through the launcher against a
// fixture organization with a temporary HOME; the scaffold is the compiled skill's file, run from the organization.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";

import { NO_TYPELESS_WARNING, REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { CLI_NAMES, archiveOfVersion, newWorld, type World } from "./lib/org-rig.ts";
import { digestTree, requireIsolation } from "./lib/runtime-rig.ts";
import { readTarGz, type TarRecord } from "./lib/tar-reader.ts";
import * as rig from "./lib/author-skill-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const linkSkip = process.platform === "win32" && "a link needs developer mode on Windows";

let world: World;
let root = "";
let records: TarRecord[] = [];
let reference = "";
let probe = "";

before(() => requireIsolation(rigs));

before(async () => {
  // The compile refreshes `dist/` but does not remove the output of a deleted source: its folders stay until deleted.
  const script = path.join(REPO, "scripts", "build-components.ts");
  const compile = spawnSync(process.execPath, [NO_TYPELESS_WARNING, script], { cwd: REPO });
  assert.equal(compile.status, 0, `build-components.ts: ${compile.stdout}${compile.stderr}`);
  world = await newWorld(rigs, servers);
  probe = world.makeOrg();
  const format = await world.run(probe, "author", ["format", "--path"]);
  assert.equal(format.code, 0, format.out);
  root = world.versionRoot();
  records = readTarGz(archiveOfVersion("1.0.0-test.1").file);
  reference = fs.readFileSync(path.join(root, rig.REFERENCE), "utf8");
});

/** A fresh organization directory of the rig with no `artifacts/`: the scaffold creates the folders it writes into. */
function freshOrg(): string {
  const dir = world.makeOrg();
  fs.rmSync(path.join(dir, "artifacts"), { recursive: true, force: true });
  return dir;
}

/** An organization directory of the rig with one extra file, given by its path and text. */
const orgWith = (rel: string, text: string): string => world.makeOrg({ files: { [rel]: text } });

/** The scaffold script of the compiled skill, run from `org` with `args`, in the rig's environment. */
const scaffold = (org: string, args: readonly string[]) =>
  rig.runScaffold(rig.scaffoldOf(root, "claude"), org, args, world.env());

/** The lines of a build's output that contain `word`. */
const linesWith = (out: string, word: string): string[] =>
  out.split("\n").filter((line) => line.includes(word));

describe("R5: the compiled skill passes both self-containment rules, and both give one verdict", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: the skill, its four references and its scaffold script have no finding of either rule`, () => {
      const dir = rig.skillDirOf(root, cli);
      const rels = rig.compiledSkillFiles(records, cli);
      const refs = rig.REFERENCE_FILES.map((file) => `references/${file}`);
      assert.deepEqual([...rels].sort(), ["SKILL.md", "scripts/scaffold.ts", ...refs].sort());
      assert.deepEqual(rig.formatRuleFindings(dir, rels), []);
      assert.deepEqual(rig.contractRuleFindings(dir, rels), []);
    });
  }

  test("a fixture of forbidden and allowed paths gets the same findings from both rules", () => {
    const dir = world.rig.newDir("r5-fixture");
    fs.mkdirSync(path.join(dir, "scripts"));
    fs.writeFileSync(path.join(dir, "SKILL.md"), rig.FIXTURE_TEXT);
    fs.writeFileSync(path.join(dir, "scripts", "x.ts"), "// fixture\n");
    const rels = ["SKILL.md", "scripts/x.ts"];
    const format = rig.formatRuleFindings(dir, rels);
    assert.deepEqual(format, rig.FIXTURE_FINDINGS);
    assert.deepEqual(rig.contractRuleFindings(dir, rels), format);
  });
});

describe("R7 and R8: one library skill, a description of at most 1024 characters, four references", () => {
  test("the source frontmatter names the skill, its type, its provenance version and each trigger", () => {
    const front = rig.frontmatterOf(rig.sourceText("SKILL.md")).join("\n");
    assert.match(front, /^name: org-authoring$/m);
    assert.match(front, /^type: skill$/m);
    assert.match(front, /version: "1\.0\.0"/);
    assert.match(front, /canonical: "\$\{CANONICAL_REPO\}"/);
    const description = /^description: '(.*)'$/m.exec(front)?.[1] ?? "";
    const size = description.length;
    assert.ok(size > 0 && size <= 1024, `the description holds ${size} characters`);
    for (const word of ["skill", "agent", "command", "hook", "promote"]) {
      assert.match(description, new RegExp(word, "i"), `the description does not name ${word}`);
    }
  });

  test("the skill carries exactly the four per-type references, and no other", () => {
    const names = fs.readdirSync(path.join(rig.SOURCE_DIR, "references")).sort();
    assert.deepEqual(names, [...rig.REFERENCE_FILES].sort());
  });
});

describe("R9: the references point into the format reference and copy none of its field tables", () => {
  test("no field row, and no row of the hook manifest table, of the reference appears in the skill", () => {
    const fields = rig.fieldRowsOf(reference).length;
    const manifest = rig.tableRowsUnder(reference, "Hook manifest").length;
    assert.ok(fields > 20, `the reference holds ${fields} field rows`);
    assert.ok(manifest >= 6, `the hook manifest table holds ${manifest} rows`);
    assert.deepEqual(rig.copiedRows(reference, rig.SOURCE_DIR), []);
  });

  test("every section that the skill names with --section is a section of the reference the launcher serves", async () => {
    const slugs = new Set(rig.citedSlugsIn(rig.SOURCE_DIR));
    assert.ok(slugs.size >= 12, `the skill names ${slugs.size} sections`);
    const missing: string[] = [];
    for (const slug of slugs) {
      const run = await world.run(probe, "author", ["format", "--section", slug]);
      if (run.code !== 0 || run.stdout.trim() === "") missing.push(`${slug}: exit ${run.code}`);
    }
    assert.deepEqual(missing, []);
  });
});

describe("R10: the skill reads the reference, scaffolds, checks and builds", () => {
  test("the procedure names the reading, the refusal to write from memory, the checks and the build", () => {
    assert.deepEqual(rig.missingPhrases(rig.sourceText("SKILL.md")), []);
  });
});

describe("R10: the scaffold writes the universal fields and a body placeholder, the manifest of a hook and nothing else", () => {
  // Without the precondition a missing script would exit 1 as a refusal does, and the refusal tests would pass by accident.
  before(() => assert.ok(fs.existsSync(rig.scaffoldOf(root, "claude")), "no scaffold script"));

  test("a skill, an agent and a command are scaffolded into folders created when absent, and nothing else", () => {
    for (const [type, name, file] of [
      ["skill", "demo-skill", "org/skills/demo-skill/SKILL.md"],
      ["agent", "demo-agent", "org/agents/demo-agent/AGENT.md"],
      ["command", "demo-command", "org/commands/demo-command.md"],
    ] as const) {
      const org = freshOrg();
      const run = scaffold(org, [type, name]);
      assert.equal(run.code, 0, run.stderr);
      assert.deepEqual(rig.filesUnder(path.join(org, "artifacts")), [file]);
      const text = fs.readFileSync(path.join(org, "artifacts", file), "utf8");
      const keys = rig.frontmatterOf(text).map((line) => line.split(":")[0]);
      assert.deepEqual(keys, ["name", "description", "type"]);
      assert.match(text, new RegExp(`^name: ${name}$`, "m"));
      assert.match(text, new RegExp(`^type: ${type}$`, "m"));
      assert.match(text.split("---\n")[2] ?? "", /TODO/, "the body is a placeholder");
    }
  });

  test("the scaffold commands that the compiled SKILL.md documents run as written, from the organization directory", () => {
    const dir = rig.skillDirOf(root, "claude");
    const documented = rig.documentedScaffoldCommands(dir);
    assert.equal(documented.length, 2, documented.join("\n"));
    const [typed = "", hook = ""] = documented;
    const org = freshOrg();
    const values = { "skill-dir": dir, type: "skill", name: "doc-skill" };
    const skill = rig.runDocumented(typed, values, org, world.env());
    assert.equal(skill.code, 0, `${skill.argv.join(" ")}: ${skill.stderr}`);
    const event = { "skill-dir": dir, name: "doc-hook", event: "session-end" };
    assert.equal(rig.runDocumented(hook, event, org, world.env()).code, 0, hook);
    assert.deepEqual(rig.filesUnder(path.join(org, "artifacts")).sort(), [
      "org/hooks/doc-hook/doc-hook.mjs",
      "org/hooks/doc-hook/hook.json",
      "org/skills/doc-skill/SKILL.md",
    ]);
  });

  test("a hook is scaffolded with the required manifest keys, and its script objects to nothing", () => {
    const org = freshOrg();
    assert.equal(scaffold(org, ["hook", "guard", "pre-tool"]).code, 0);
    const dir = path.join(org, "artifacts/org/hooks/guard");
    const manifest = rig.manifestOf(path.join(dir, "hook.json"));
    assert.deepEqual(Object.keys(manifest).sort(), ["description", "event", "name", "script"]);
    assert.deepEqual([manifest.event, manifest.script], ["pre-tool", "guard.mjs"]);
    const tool = { kind: "shell", name: "Bash", input: { command: "ls" }, command: "ls" };
    const input = { event: "pre-tool", cli: "claude", cwd: org, tool };
    const answer = rig.runHookScript(path.join(dir, "guard.mjs"), input, world.env());
    assert.equal(answer.status, 0, answer.stderr);
    assert.deepEqual([answer.stdout, answer.stderr], ["", ""]);
  });

  test("an existing component is refused with exit 1, and its bytes are kept", () => {
    const org = freshOrg();
    assert.equal(scaffold(org, ["skill", "kept"]).code, 0);
    const file = path.join(org, "artifacts/org/skills/kept/SKILL.md");
    fs.writeFileSync(file, `${fs.readFileSync(file, "utf8")}\nEdited by the author.\n`);
    const edited = fs.readFileSync(file, "utf8");
    const run = scaffold(org, ["skill", "kept"]);
    assert.equal(run.code, 1, run.stdout);
    assert.match(run.stderr, /already exists/);
    assert.equal(fs.readFileSync(file, "utf8"), edited);
  });

  test("an unsafe or over-long name is refused with exit 1, and the organization directory is unchanged", () => {
    const org = freshOrg();
    const snapshot = digestTree(org);
    for (const [type, name] of rig.UNSAFE_NAMES) {
      const args = type === "hook" ? [type, name, "pre-tool"] : [type, name];
      assert.equal(scaffold(org, args).code, 1, `${type} ${JSON.stringify(name)}`);
    }
    assert.equal(digestTree(org), snapshot, "a refused name left a file behind");
  });

  test("a link on the way: exit 1 and nothing written through it", { skip: linkSkip }, () => {
    for (const link of ["artifacts", "artifacts/org"]) {
      const org = freshOrg();
      const outside = world.rig.newDir("outside");
      if (link === "artifacts/org") fs.mkdirSync(path.join(org, "artifacts"));
      fs.symlinkSync(outside, path.join(org, link), "dir");
      const run = scaffold(org, ["skill", "linked"]);
      assert.equal(run.code, 1, `${link}: ${run.stderr}`);
      assert.match(run.stderr, /is a link/);
      assert.deepEqual(fs.readdirSync(outside), [], link);
    }
  });

  test("a usage error is exit 2 and writes nothing: no type, a bad type, a bad hook event, a misplaced event", () => {
    const org = freshOrg();
    const snapshot = digestTree(org);
    const usage = [
      [],
      ["skill"],
      ["widget", "x"],
      ["hook", "x"],
      ["hook", "x", "tool"],
      ["skill", "x", "pre-tool"],
    ];
    for (const args of usage) assert.equal(scaffold(org, args).code, 2, args.join(" "));
    assert.equal(digestTree(org), snapshot);
  });
});

describe("R21: a component that build rejects or skips is reported by its own line, and a build with none is the success", () => {
  test("a skill without a name is skipped with a warning that names its file, and build exits 0", async () => {
    const skill = '---\ndescription: "No name here."\ntype: skill\n---\n\nBody.\n';
    const run = await world.run(orgWith("artifacts/org/skills/nameless/SKILL.md", skill), "build");
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /nameless[\\/]+SKILL\.md missing 'name' field, skipping/);
  });

  test("an agent whose name leaves its folder is rejected with exit 1, and the line names its file", async () => {
    const agent =
      '---\nname: ../escape\ndescription: "Name leaves its folder."\ntype: agent\n---\n\nBody.\n';
    const run = await world.run(orgWith("artifacts/org/agents/escape/AGENT.md", agent), "build");
    assert.equal(run.code, 1, run.out);
    const named = /escape[\\/]+AGENT\.md: the component name '\.\.\/escape' is not allowed/;
    assert.match(run.out, named);
  });

  test("a hook whose manifest names a missing script is rejected with exit 1, and the line names its file", async () => {
    const hook = {
      name: "gone",
      description: "Script missing.",
      event: "pre-tool",
      script: "missing.mjs",
    };
    const dir = orgWith("artifacts/org/hooks/gone/hook.json", `${JSON.stringify(hook)}\n`);
    const run = await world.run(dir, "build");
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /gone\/missing\.mjs: the script that hook\.json names is absent/);
  });

  test("a pre-tool hook that Copilot CLI cannot run builds with exit 0 and one line that names it", async () => {
    const dir = freshOrg();
    assert.equal(scaffold(dir, ["hook", "guard", "pre-tool"]).code, 0);
    const run = await world.run(dir, "build");
    assert.equal(run.code, 0, run.out);
    const lines = linesWith(run.out, "organization hook guard");
    assert.equal(lines.length, 1, run.out);
    assert.match(lines[0] ?? "", /pre-tool for copilot is a gap, not wired: .*Copilot CLI/);
  });

  test("a session-end hook that Antigravity CLI cannot run builds with exit 0 and one line that names it", async () => {
    const dir = freshOrg();
    assert.equal(scaffold(dir, ["hook", "digest", "session-end"]).code, 0);
    const run = await world.run(dir, "build");
    assert.equal(run.code, 0, run.out);
    const lines = linesWith(run.out, "organization hook digest");
    assert.equal(lines.length, 1, run.out);
    assert.match(lines[0] ?? "", /session-end for antigravity is a gap, not wired/);
  });

  test("a clean skill builds with exit 0, and no warning or error of the build names its file", async () => {
    const dir = freshOrg();
    assert.equal(scaffold(dir, ["skill", "clean-one"]).code, 0);
    const run = await world.run(dir, "build");
    assert.equal(run.code, 0, run.out);
    const problem = /warn|skip|error|not allowed|absent/i;
    assert.deepEqual(
      linesWith(run.out, "clean-one").filter((line) => problem.test(line)),
      [],
    );
  });
});
