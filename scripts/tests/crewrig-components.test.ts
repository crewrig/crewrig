// crewrig-components.test.ts — `node crewrig components`, the list `init` writes and the comparison of `author check`
// (spec 0331 R1 to R19). The parity of the list with what `setup` installs is crewrig-components-parity.test.ts.
//
// The command runs from a version root that holds the files of a release archive, component index included
// (lib/launcher-rig.ts `writeVersionRoot`), in an organization directory made by that version's `init`. No test reads the
// checkout's git-ignored dist/reference/.
//
// The golden file is rendered from a fixed fixture built here (its own version root, index, version and components), so
// an edit of a library or core component cannot change it. Set UPDATE_GOLDEN=1 to write it again.
//
// test-select: reads scripts/**, hooks/**, artifacts/**, templates/org-repo/**, config/**, model-mappings/**

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";

import type { ComponentIndex } from "../lib/crewrig-cli/components/index-file.ts";
import { buildModel } from "../lib/crewrig-cli/components/model.ts";
import { renderComponents } from "../lib/crewrig-cli/components/render.ts";
import { claudeDescriptor } from "../lib/setup/cli-claude.ts";
import { CLIS } from "../lib/setup/context.ts";
import { distributionTargets } from "../lib/setup/steps-distribution.ts";
import { stagingRoot } from "../lib/setup/tier-build.ts";
import { loadDependency } from "../lib/require-dependency.ts";
import { rowsOf, type Row } from "./lib/components-markdown.ts";
import { templateOnlyDir, initEntry, INIT_VERSION, runInit } from "./lib/init-scaffold.ts";
import {
  NO_TYPELESS_WARNING,
  REPO,
  runNode,
  snapshot,
  trackRigs,
  writeVersionRoot,
  type Rig,
  type RunResult,
} from "./lib/launcher-rig.ts";
import { AGENT_MD, HOOK_FILES, SKILL_MD } from "./lib/org-rig.ts";

const rigs = trackRigs();
const LIST = "CREWRIG-COMPONENTS.md";
const FEEDBACK = "https://github.com/acme/crewrig-config";
const POSIX = process.platform !== "win32";

/** The organization directory `init` made, copied for each test. */
let scaffold: string;
let scaffoldRig: Rig;

before(async () => {
  scaffoldRig = rigs.make();
  scaffold = templateOnlyDir(scaffoldRig);
  const run = await runInit(scaffoldRig, scaffold, ["--feedback-repo", FEEDBACK]);
  assert.equal(run.code, 0, run.out);
});

interface Org {
  readonly rig: Rig;
  readonly dir: string;
}

function organization(files: Readonly<Record<string, string>> = {}): Org {
  const rig = rigs.make();
  const dir = rig.newDir("org");
  fs.cpSync(scaffold, dir, { recursive: true });
  write(dir, files);
  return { rig, dir };
}

function write(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

function crewrig(
  org: Org,
  args: readonly string[],
  options: { entry?: string; cwd?: string; env?: Record<string, string> } = {},
): Promise<RunResult> {
  const { entry = initEntry(), cwd = org.dir, env } = options;
  return runNode(org.rig, entry, args, {
    cwd,
    nodeArgs: [NO_TYPELESS_WARNING],
    ...(env === undefined ? {} : { env }),
  });
}

const listOf = (dir: string): string => fs.readFileSync(path.join(dir, LIST), "utf8");
const versionRoot = (): string => path.resolve(initEntry(), "..", "..");

/** A version root of its own, which a test may spoil. */
function ownVersionRoot(rig: Rig): { root: string; entry: string } {
  const root = rig.newDir("version");
  writeVersionRoot(root, INIT_VERSION);
  return { root, entry: path.join(root, "scripts", "crewrig-cli.ts") };
}

function row(rows: readonly Row[], section: string, name: string): Row {
  const found = rows.filter((r) => r.section === section && r.name === name);
  assert.equal(found.length, 1, `one ${section} row named ${name}`);
  return found[0] as Row;
}

/** `version` of the leading provenance block of a source of the version root. */
function declaredVersion(rel: string): string {
  const text = fs.readFileSync(path.join(versionRoot(), ...rel.split("/")), "utf8");
  const found = /provenance:\s*\n[\s\S]{0,200}?version:\s*"?([\d.]+)"?/.exec(text);
  assert.ok(found, `${rel} declares a version`);
  return found[1] as string;
}

const skillMd = (name: string, description: string): string =>
  SKILL_MD(name).replace(/^description: .*$/m, `description: ${description}`);

describe("R11, R12: the command, its codes and what it writes", () => {
  test("writes the list, says so, prints nothing else, and writes nothing else", async () => {
    const org = organization();
    fs.rmSync(path.join(org.dir, LIST));
    const orgBefore = snapshot(org.dir);
    const rootBefore = snapshot(versionRoot());

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
    assert.equal(run.stdout, `crewrig components: wrote ${path.join(org.dir, LIST)}.\n`);
    assert.equal(run.stderr, "");
    assert.deepEqual(
      snapshot(org.dir).filter((line) => !line.startsWith(LIST)),
      orgBefore,
      "nothing else in the organization directory changes",
    );
    assert.deepEqual(fs.readdirSync(org.rig.home), [], "nothing under the home");
    assert.deepEqual(snapshot(versionRoot()), rootBefore, "the version root stays as it was");
  });

  test("an up-to-date list is left as it is, and a stale one is replaced", async () => {
    const org = organization();
    const file = path.join(org.dir, LIST);
    const written = fs.readFileSync(file);
    const past = new Date("2001-02-03T04:05:06Z");
    fs.utimesSync(file, past, past);

    const same = await crewrig(org, ["components"]);
    const untouched = fs.statSync(file).mtime;
    fs.writeFileSync(file, "stale\n");
    const replaced = await crewrig(org, ["components"]);

    assert.equal(same.code, 0, same.out);
    assert.match(same.stdout, /already up to date/);
    assert.equal(untouched.getTime(), past.getTime());
    assert.equal(replaced.code, 0, replaced.out);
    assert.deepEqual(fs.readFileSync(file), written);
  });

  test("--org-dir names the directory from anywhere", async () => {
    const org = organization({ "artifacts/org/skills/mine/SKILL.md": SKILL_MD("mine") });

    const run = await crewrig(org, ["components", "--org-dir", org.dir], { cwd: org.rig.root });

    assert.equal(run.code, 0, run.out);
    assert.equal(row(rowsOf(listOf(org.dir)), "Skills", "mine").origin, "Organization, org tier");
    assert.ok(!fs.existsSync(path.join(org.rig.root, LIST)));
  });

  for (const args of [["--nope"], ["extra"], ["--org-dir"], ["--org-dir", ".", "--org-dir", "."]]) {
    test(`'components ${args.join(" ")}' is a usage error: code 2, nothing written`, async () => {
      const org = organization();
      fs.writeFileSync(path.join(org.dir, LIST), "old\n");

      const run = await crewrig(org, ["components", ...args]);

      assert.equal(run.code, 2, run.out);
      assert.match(run.stderr, /Usage: node crewrig components \[--org-dir <path>\]/);
      assert.equal(listOf(org.dir), "old\n");
    });
  }

  test("a directory that is not an organization directory: code 1", async () => {
    const rig = rigs.make();
    const empty = rig.newDir("empty");

    const run = await crewrig({ rig, dir: empty }, ["components"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /crewrig\.config\.toml is missing/);
    assert.deepEqual(fs.readdirSync(empty), []);
  });
});

/** Run `components` over a stale list: it must exit 1, name `names`, and leave the stale bytes. */
async function refused(org: Org, names: RegExp, entry?: string): Promise<void> {
  fs.writeFileSync(path.join(org.dir, LIST), "old\n");
  const run = await crewrig(org, ["components"], entry === undefined ? {} : { entry });
  assert.equal(run.code, 1, run.out);
  assert.match(run.stderr, names);
  assert.match(run.stderr, /was not written; the existing file, if any, is unchanged/);
  assert.equal(listOf(org.dir), "old\n");
}

describe("R12: a list that cannot be complete is refused, and the old file stays", () => {
  test("an organization component with the name of a CrewRig component", async () => {
    const org = organization({
      "artifacts/org/skills/harness-report/SKILL.md": SKILL_MD("harness-report"),
    });

    await refused(org, /artifacts\/org\/skills\/harness-report.*'harness-report'/);
  });

  test("a component whose name cannot be read, which build still accepts", async () => {
    const org = organization({
      "artifacts/org/skills/nameless/SKILL.md": '---\ndescription: "No name."\n---\n',
    });

    await refused(org, /artifacts\/org\/skills\/nameless\/SKILL\.md: no readable name/);

    const build = await crewrig(org, ["build"]);
    assert.equal(build.code, 0, build.out);
    assert.equal(listOf(org.dir), "old\n", "R14: build leaves the file alone");
  });

  test("a stray file or an empty directory among the sources is no component and stops nothing", async () => {
    const org = organization({
      "artifacts/org/skills/README.md": "# Our skills\n",
      "artifacts/org/skills/notes/draft.md": "draft\n",
      "artifacts/org/agents/README.md": "# Our agents\n",
    });

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
  });

  test("an mcp-servers.org.json that is not JSON", async () => {
    const org = organization({ "mcp-servers.org.json": "{nope" });

    await refused(org, /mcp-servers\.org\.json/);
  });

  test("a pin that names another version than the one that runs", async () => {
    const org = organization({
      "crewrig.pin.json": `${JSON.stringify({ version: "9.9.9", sha256: "0".repeat(64) })}\n`,
    });

    await refused(org, /crewrig\.pin\.json names version 9\.9\.9/);
  });

  for (const [title, content] of [
    ["absent", undefined],
    ["not JSON", "{nope"],
    ["of another shape", '{"schema":1,"version":"1.0.0-next.1","components":[{}]}\n'],
  ] as const) {
    test(`a component index that is ${title}`, async () => {
      const org = organization();
      const { root, entry } = ownVersionRoot(org.rig);
      const index = path.join(root, "dist", "reference", "framework-components.json");
      if (content === undefined) fs.rmSync(index);
      else fs.writeFileSync(index, content);

      await refused(org, /framework-components\.json/, entry);
    });
  }

  test("a list path that is a directory is named and kept", async () => {
    const org = organization();
    fs.rmSync(path.join(org.dir, LIST));
    fs.mkdirSync(path.join(org.dir, LIST));

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /CREWRIG-COMPONENTS\.md is a link or not a regular file/);
  });

  // Creating a file link on Windows may need a privilege the runner does not have.
  test(
    "a list path that is a link is refused, its target untouched",
    { skip: !POSIX },
    async () => {
      const org = organization();
      const target = path.join(org.rig.root, "elsewhere.md");
      fs.writeFileSync(target, "theirs\n");
      fs.rmSync(path.join(org.dir, LIST));
      fs.symlinkSync(target, path.join(org.dir, LIST));

      const run = await crewrig(org, ["components"]);

      assert.equal(run.code, 1, run.out);
      assert.equal(fs.readFileSync(target, "utf8"), "theirs\n");
    },
  );
});

describe("R13: init writes the list", () => {
  test("the file of init is the one the command writes in the same directory", async () => {
    const org = organization();
    const fromInit = fs.readFileSync(path.join(org.dir, LIST));
    fs.rmSync(path.join(org.dir, LIST));

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(fs.readFileSync(path.join(org.dir, LIST)), fromInit);
  });

  test("a list that cannot be computed fails init, which leaves nothing behind", async () => {
    const rig = rigs.make();
    const { root, entry } = ownVersionRoot(rig);
    fs.rmSync(path.join(root, "dist", "reference", "framework-components.json"));
    const dir = templateOnlyDir(rig);
    const untouched = snapshot(dir);

    const run = await runInit(rig, dir, ["--feedback-repo", FEEDBACK], { entry });

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /framework-components\.json is absent/);
    assert.deepEqual(snapshot(dir), untouched);
  });
});

describe("R1 to R8: what the list of a new organization holds", () => {
  let markdown: string;
  let rows: Row[];

  before(() => {
    markdown = listOf(scaffold);
    rows = rowsOf(markdown);
  });

  test("R1, R8: it says it is generated, how to refresh it, and that the organization has no component", () => {
    assert.match(markdown, /^# CrewRig components\n\n> Generated by `node crewrig components`\./);
    assert.match(markdown, /The organization has no component of its own/);
    assert.ok(rows.every((r) => r.origin === "CrewRig"));
  });

  test("R2: the configuration and context documents are not listed as components", () => {
    const names = rows.map((r) => r.name);
    for (const document of [
      "ORGANIZATION.md",
      "TOOLS.md",
      "AGENTS.org.md",
      "SOUL.md",
      "PROFILE.md",
    ])
      assert.ok(!names.includes(document), document);
  });

  test("R3: each version is the declared one, or the explicit marker", () => {
    for (const script of [
      "mempalace-transcript",
      "worktree-git-guard",
      "usage-capture",
      "antigravity-statusline-shim",
    ])
      assert.equal(row(rows, "Hooks", script).version, declaredVersion(`hooks/${script}.ts`));
    assert.equal(row(rows, "Hooks", "mempalace-session-check").version, "not declared");
    assert.equal(row(rows, "MCP servers", "mempalace").version, "not declared");
  });

  test("R4: the modes, and the operating system that never gets the session check", () => {
    assert.equal(
      row(rows, "Hooks", "mempalace-session-check").mode,
      "By default; never installed on Windows",
    );
    assert.match(row(rows, "MCP servers", "mempalace").mode, /^Conditional: .*MemPalace is found/);
    assert.match(row(rows, "Hooks", "mempalace-transcript").mode, /^On request: /);
    assert.equal(row(rows, "Skills", "harness-report").mode, "By default");
  });

  test("R6: every CrewRig link is the source at the tag of the pinned version, and git tracks it", () => {
    const listed = spawnSync("git", ["ls-files", "-z"], {
      cwd: REPO,
      encoding: "utf8",
      maxBuffer: 1 << 26,
    });
    assert.equal(listed.status, 0, listed.stderr);
    const tracked = new Set(listed.stdout.split("\0"));
    const links = [...markdown.matchAll(/\]\((https:[^)]*)\)/g)].map((m) => m[1] as string);
    assert.ok(links.length > rows.length, "the entries and the not-shipped names are linked");
    const prefix = `https://github.com/crewrig/crewrig/blob/crewrig-v${INIT_VERSION}/`;
    for (const link of links) {
      assert.ok(link.startsWith(prefix), link);
      assert.ok(tracked.has(decodeURIComponent(link.slice(prefix.length))), link);
    }
    assert.ok(rows.every((r) => r.link.startsWith(prefix)));
  });

  test("R7: every role and lifecycle skill and agent that is not shipped is named with the reason", () => {
    const section = markdown.slice(markdown.indexOf("## Not shipped to organizations"));
    const shipped = new Set(["init-team", "init-soul", "init-personal-profile", "init-expertise"]);
    const excluded = [
      ...fs.readdirSync(path.join(REPO, "artifacts", "core", "skills")),
      ...fs.readdirSync(path.join(REPO, "artifacts", "core", "agents")),
    ].filter((name) => !name.startsWith(".") && !shipped.has(name));
    assert.ok(excluded.length > 5);
    for (const name of excluded) {
      const escaped = name.replaceAll("-", "\\-");
      assert.ok(section.includes(`| ${escaped} |`), `${name} is named as not shipped`);
    }
    for (const name of shipped)
      assert.ok(!section.includes(`| ${name.replaceAll("-", "\\-")} |`), name);
    assert.match(section, /spec 0288 R34/);
  });
});

describe("R2, R3, R5: the organization's own components", () => {
  test("each kind is listed with its tier, version, description, source link and per-CLI form", async () => {
    const org = organization({
      "artifacts/org/skills/mine/SKILL.md": SKILL_MD("mine"),
      "artifacts/org/agents/our-agent/AGENT.md": AGENT_MD("our-agent"),
      "artifacts/org/themes/night.json": '{"name":"night","type":"custom"}\n',
      "mcp-servers.org.json": '{"mcpServers":{"wiki":{"command":"wiki"}}}\n',
      ...HOOK_FILES("org", "gate"),
    });

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
    const rows = rowsOf(listOf(org.dir));
    const skill = row(rows, "Skills", "mine");
    assert.equal(skill.origin, "Organization, org tier");
    assert.equal(skill.version, "1.0.0");
    assert.equal(
      skill.description,
      "An organization skill that the end-to-end tests of the commands compile.",
    );
    assert.equal(skill.link, "artifacts/org/skills/mine/SKILL.md");
    assert.equal(skill.clis.size, 4);
    assert.equal(row(rows, "Agents", "our-agent").link, "artifacts/org/agents/our-agent/AGENT.md");
    // R4: a server of mcp-servers.org.json is installed without a question (plan finding v2-F2).
    const wiki = row(rows, "MCP servers", "wiki");
    assert.equal(wiki.mode, "By default");
    assert.equal(wiki.origin, "Organization");
    // R5: a CLI that receives nothing is shown with the reason.
    const theme = row(rows, "Themes", "night");
    assert.match(theme.clis.get("Claude Code") ?? "", /^not installed: /);
    assert.doesNotMatch(theme.clis.get("Gemini CLI") ?? "not", /^not /);
    const hook = row(rows, "Hooks", "gate");
    assert.match(hook.clis.get("Copilot CLI") ?? "", /^not wired: .*pre-tool/);
    assert.match(hook.mode, /^On request: .*overlay\.hooks/);
  });

  test("R3: a component that declares no version shows the empty marker, not the YAML null", async () => {
    const org = organization({
      "artifacts/org/skills/bare/SKILL.md":
        '---\nname: bare\ndescription: "No provenance."\ntype: skill\n---\n\nx\n',
    });

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
    assert.equal(row(rowsOf(listOf(org.dir)), "Skills", "bare").version, "not declared");
  });

  test("R9: text taken from a component stays inside its field", async () => {
    const plain = organization({ "artifacts/org/skills/mine/SKILL.md": skillMd("mine", "Plain.") });
    const hostile = organization({
      "artifacts/org/skills/mine/SKILL.md": skillMd(
        "mine",
        '"a | b |\\n\\n## Fake section\\n\\n| c | <script>alert(1)</script> [x](https://evil.example) `q` \\u202E end"',
      ),
    });

    for (const org of [plain, hostile]) {
      const run = await crewrig(org, ["components"]);
      assert.equal(run.code, 0, run.out);
    }
    const before = listOf(plain.dir);
    const after = listOf(hostile.dir);

    assert.equal(after.split("\n").length, before.split("\n").length, "no line is added");
    assert.equal(rowsOf(after).length, rowsOf(before).length, "no row is added");
    const line = after.split("\n").find((l) => l.startsWith("| mine |")) as string;
    assert.equal(line.slice(2, -2).split(" | ").length, 7, "no cell is added");
    assert.ok(!line.includes("<script>") && !line.includes("](https://evil"), line);
    assert.ok(!/\u202E/.test(after), "no bidirectional character");
    assert.match(row(rowsOf(after), "Skills", "mine").description, /^a \| b \| .* end$/);
  });
});

describe("R10: the bytes depend on the pinned version and the organization alone", () => {
  test("another home, directory, locale, time zone and release URL give the same bytes, with line feeds", async () => {
    const files = { "artifacts/org/skills/mine/SKILL.md": SKILL_MD("mine") };
    const first = organization(files);
    const second = organization({
      "artifacts/org/skills/mine/SKILL.md": SKILL_MD("mine").replaceAll("\n", "\r\n"),
    });

    const one = await crewrig(first, ["components"]);
    const two = await crewrig(second, ["components"], {
      env: { TZ: "Pacific/Kiritimati", LANG: "tr_TR.UTF-8", CREWRIG_RELEASE_BASE_URL: "http://x" },
    });

    assert.equal(one.code, 0, one.out);
    assert.equal(two.code, 0, two.out);
    const bytes = fs.readFileSync(path.join(first.dir, LIST));
    assert.deepEqual(fs.readFileSync(path.join(second.dir, LIST)), bytes);
    const text = bytes.toString("utf8");
    assert.ok(!text.includes("\r"));
    for (const local of [first.dir, first.rig.home, first.rig.root, versionRoot()])
      assert.ok(!text.includes(local), `no local path: ${local}`);
  });
});

interface Report {
  readonly ok: boolean;
  readonly data: { readonly notices: string[] };
  readonly findings: {
    readonly severity: string;
    readonly file: string;
    readonly message: string;
  }[];
}

const ABSENT = "author check: CREWRIG-COMPONENTS.md is absent; node crewrig components writes it.";

describe("R15 to R19: author check compares the list and never writes it", () => {
  for (const strict of [[], ["--strict"]]) {
    const flags = strict.join(" ") || "without --strict";

    test(`${flags}: up to date passes, with CRLF line endings too (R17)`, async () => {
      const org = organization();
      const fresh = await crewrig(org, ["author", "check", ...strict]);
      fs.writeFileSync(path.join(org.dir, LIST), listOf(org.dir).replaceAll("\n", "\r\n"));
      const crlf = await crewrig(org, ["author", "check", ...strict]);

      assert.equal(fresh.code, 0, fresh.out);
      assert.equal(crlf.code, 0, crlf.out);
    });

    test(`${flags}: a difference is an error that names the command, even with no organization component`, async () => {
      const org = organization();
      fs.appendFileSync(path.join(org.dir, LIST), "extra\n");
      const stale = listOf(org.dir);

      const run = await crewrig(org, ["author", "check", ...strict]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /differs.*node crewrig components/);
      assert.equal(listOf(org.dir), stale, "R18: the check does not write");
    });

    test(`${flags}: an absent file is a notice and does not fail (R16)`, async () => {
      const org = organization();
      fs.rmSync(path.join(org.dir, LIST));

      const run = await crewrig(org, ["author", "check", ...strict]);

      assert.equal(run.code, 0, run.out);
      assert.ok(run.out.includes(ABSENT), run.out);
      assert.ok(!fs.existsSync(path.join(org.dir, LIST)));
    });
  }

  test("a component added without a refresh fails, and passes after the refresh", async () => {
    const org = organization();
    write(org.dir, { "artifacts/org/skills/mine/SKILL.md": SKILL_MD("mine") });

    const stale = await crewrig(org, ["author", "check"]);
    const refresh = await crewrig(org, ["components"]);
    const fresh = await crewrig(org, ["author", "check"]);

    assert.equal(stale.code, 1, stale.out);
    assert.equal(refresh.code, 0, refresh.out);
    assert.equal(fresh.code, 0, fresh.out);
  });

  test("a run with component names does not check the list (R18)", async () => {
    const org = organization({ "artifacts/org/skills/mine/SKILL.md": SKILL_MD("mine") });
    fs.writeFileSync(path.join(org.dir, LIST), "stale\n");

    const run = await crewrig(org, ["author", "check", "mine"]);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /CREWRIG-COMPONENTS/);
  });

  test("--json: one object and nothing else, for each state of the list", async () => {
    const report = async (org: Org): Promise<{ code: number | null; report: Report }> => {
      const run = await crewrig(org, ["author", "check", "--json"]);
      return { code: run.code, report: JSON.parse(run.stdout) as Report };
    };
    const fresh = organization();
    const stale = organization();
    fs.writeFileSync(path.join(stale.dir, LIST), "stale\n");
    const absent = organization();
    fs.rmSync(path.join(absent.dir, LIST));
    const broken = organization({ "mcp-servers.org.json": "{nope" });

    const upToDate = await report(fresh);
    const outdated = await report(stale);
    const missing = await report(absent);
    const uncomputable = await report(broken);

    assert.deepEqual([upToDate.code, upToDate.report.findings], [0, []]);
    assert.equal(outdated.code, 1);
    assert.equal(outdated.report.findings[0]?.severity, "error");
    assert.equal(outdated.report.findings[0]?.file, LIST);
    assert.equal(missing.code, 0);
    assert.deepEqual(missing.report.data.notices.at(-1), ABSENT);
    assert.equal(uncomputable.code, 1);
    assert.ok(
      uncomputable.report.findings.some((f) => /mcp-servers\.org\.json/.test(f.message)),
      JSON.stringify(uncomputable.report.findings),
    );
  });
});

// ------------------------------------------------------------------------------------ the golden file

const GOLDEN = path.join(
  import.meta.dirname,
  "fixtures",
  "components-list",
  "components.md.golden",
);
const FIXTURE_VERSION = "7.8.9";

const front = (name: string, extra: string): string => `---\nname: ${name}\n${extra}---\n`;
const declared = (version: string): string =>
  `metadata:\n  provenance:\n    version: "${version}"\n`;

/** The list of a fixed version root and organization directory, rendered by the model and the renderer. */
async function renderFixture(rig: Rig): Promise<string> {
  const root = rig.newDir("fixture-version");
  const org = rig.newDir("fixture-org");
  const built = rig.newDir("fixture-built");
  const DISTRIBUTION = ["init-team", "init-soul", "init-personal-profile", "init-expertise"];
  const index: ComponentIndex = {
    version: FIXTURE_VERSION,
    components: [
      ...DISTRIBUTION.map((name) => ({
        type: "skill" as const,
        name,
        source: `artifacts/core/skills/${name}/SKILL.md`,
        shipped: true,
      })),
      {
        type: "skill",
        name: "lib-skill",
        source: "artifacts/library/skills/lib-skill/SKILL.md",
        shipped: true,
      },
      {
        type: "agent",
        name: "role agent",
        source: "artifacts/core/agents/role agent (x)/AGENT.md",
        shipped: false,
      },
    ],
  };
  for (const cli of CLIS) {
    for (const target of distributionTargets(cli, root, "/h")) {
      const file =
        target.kind === "dir" ? path.join(target.src, "SKILL.md") : (target.src as string);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        target.kind === "dir"
          ? front("init", `description: "Sets something up."\n${declared("2.0.0")}`)
          : 'description = "Sets something up."\n',
      );
    }
    write(stagingRoot(root, cli, "library"), {
      "skills/lib-skill/SKILL.md": front("lib-skill", declared("3.1.4")),
    });
    write(stagingRoot(built, cli, "org"), {
      "skills/our-skill/SKILL.md": front(
        "our-skill",
        'description: "Pipes | and <b>tags</b> and\\n# a heading \\u202E"\n',
      ),
      "agents/our-agent.md": front("our-agent", 'description: "An agent."\n'),
    });
  }
  write(root, {
    "artifacts/core/system-context/reference.md":
      '<!--\nprovenance:\n  version: "1.2.3"\n-->\n# R\n',
    "artifacts/core/claude-profiles/focus.json": "{}\n",
    "hooks/mempalace-transcript.ts": '/*\n * provenance:\n  version: "4.5.6"\n */\n',
  });
  write(org, {
    "artifacts/org/skills/our-skill/SKILL.md": front("our-skill", ""),
    "artifacts/org/agents/our-agent/AGENT.md": front("our-agent", ""),
    "artifacts/org/themes/night.json": "{}\n",
    "artifacts/org/mcp-servers/tickets.json": '{"command":"t"}\n',
    "mcp-servers.org.json": '{"mcpServers":{"wiki":{"command":"w"}}}\n',
    ...HOOK_FILES("community", "gate"),
  });
  assert.ok((claudeDescriptor.rules.homeDirs ?? []).length > 0);
  return renderComponents(
    buildModel({
      versionRoot: root,
      orgDir: org,
      index,
      yaml: await loadDependency("js-yaml"),
      libraryRoot: () => root,
      organizationRoot: built,
    }),
  );
}

describe("R10: the golden file of a fixed fixture, the same on every operating system", () => {
  test("the rendered bytes are the committed ones", async () => {
    const text = await renderFixture(rigs.make());

    if (process.env["UPDATE_GOLDEN"] === "1") {
      fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
      fs.writeFileSync(GOLDEN, text);
    }

    assert.equal(text, fs.readFileSync(GOLDEN, "utf8"));
  });
});

describe("R3: the init-* rows carry the version and the description of their shipped source", () => {
  // A regenerated golden file must not hide a distribution row that loses its version or its description (i1-F2).
  test("the fixture's four rows show the version and the description its SKILL.md files declare", async () => {
    const rows = rowsOf(await renderFixture(rigs.make()));
    for (const name of ["init-team", "init-expertise", "init-soul", "init-personal-profile"]) {
      const found = rows.filter((r) => r.name === name);
      assert.equal(found.length, 1, `one row named ${name}`);
      assert.equal(found[0]?.version, "2.0.0", name);
      assert.equal(found[0]?.description, "Sets something up.", name);
    }
  });

  test("each row of the version root shows the version its SKILL.md declares, from the version root `init` ran from", async () => {
    const org = organization();

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
    const rows = rowsOf(listOf(org.dir));
    for (const name of ["init-team", "init-expertise", "init-soul", "init-personal-profile"]) {
      const found = rows.filter((r) => r.name === name);
      assert.equal(found.length, 1, `one row named ${name}`);
      assert.equal(found[0]?.version, declaredVersion(`.claude/skills/${name}/SKILL.md`), name);
    }
  });
});

describe("R6: an organization component links to its own source file", () => {
  // A skill and an agent of one name are a normal layout (pr-reviewer is one in CrewRig): each row links to its own file (i1-F3).
  test("a skill and an agent that share a name each link to their own file", async () => {
    const org = organization({
      "artifacts/org/skills/acme-reviewer/SKILL.md": SKILL_MD("acme-reviewer"),
      "artifacts/org/agents/acme-reviewer/AGENT.md": AGENT_MD("acme-reviewer"),
    });

    const run = await crewrig(org, ["components"]);

    assert.equal(run.code, 0, run.out);
    const rows = rowsOf(listOf(org.dir));
    assert.equal(
      row(rows, "Skills", "acme-reviewer").link,
      "artifacts/org/skills/acme-reviewer/SKILL.md",
    );
    assert.equal(
      row(rows, "Agents", "acme-reviewer").link,
      "artifacts/org/agents/acme-reviewer/AGENT.md",
    );
  });
});
