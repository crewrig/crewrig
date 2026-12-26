// crewrig-components-parity.test.ts — spec 0331 R22: what `setup` leaves in a home, for each of the four CLIs, is what
// CREWRIG-COMPONENTS.md marks for that CLI, and nothing else.
//
// The file is the one `node crewrig components` writes, read back from its tables (lib/components-markdown.ts). The home
// is read by the observer below, which walks EVERY file of it: a file that is neither a component nor on the list of
// non-components fails the test, so a new kind of component cannot slip past both. Neither reader shares code with
// scripts/lib/crewrig-cli/components/.
//
// A run without MemPalace goes through the template launcher from a release archive. A run with MemPalace goes through a
// driver that loads the setup flow of the same extracted version and replaces only the three MemPalace seams (detection,
// the Chroma supervisor, the HTTP ensure step): a launcher run that detects an interpreter would reach the account's real
// service manager, which `setup` calls by absolute path (see crewrig-setup-mcp-core.test.ts). Those legs run on POSIX
// only (the interpreter stub is a script).
//
// test-select: reads scripts/**, hooks/**, artifacts/**, templates/org-repo/**, config/**, model-mappings/**

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { hookCommandLine } from "../lib/hook-command.ts";
import { PROMPT_INVENTORY } from "../lib/setup/prompt-ids.ts";
import { rowsOf, type Row } from "./lib/components-markdown.ts";
import { runNode, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { guardRunEnv, isolatedWorld, pipxHomeWithInterpreter } from "./lib/mode-b-stubs.ts";
import {
  ANSWER_VALUES,
  CLI_NAMES,
  HOOK_FILES,
  IGNORE_TEXT,
  type CliName,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const POSIX = process.platform !== "win32";
const OS_NAME = { darwin: "macOS", linux: "Linux", win32: "Windows" }[
  process.platform as "darwin" | "linux" | "win32"
];

const LABELS: Readonly<Record<CliName, string>> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
  copilot: "Copilot CLI",
  antigravity: "Antigravity CLI",
};

// ------------------------------------------------------------------------------- the test organization

const provenance = (version: string): string =>
  `metadata:\n  provenance:\n    canonical: "\${CANONICAL_REPO}"\n    feedback: "\${FEEDBACK_REPO}"\n    version: "${version}"\n`;

const skill = (name: string): string =>
  `---\nname: ${name}\ndescription: "The ${name} of the test organization."\ntype: skill\n${provenance("1.0.0")}---\n\n# ${name}\n`;

const command = (name: string): string =>
  `---\nname: ${name}\ndescription: "The ${name} of the test organization."\ntype: command\n${provenance("1.1.0")}---\n\nRun ${name}.\n`;

const agent = (name: string): string =>
  `---\nname: ${name}\ndescription: "The ${name} of the test organization."\ntype: agent\nmetadata:\n  model:\n    intelligence: medium\n    reasoning: medium\n  tools: [read, search]\n  provenance:\n    canonical: "\${CANONICAL_REPO}"\n    feedback: "\${FEEDBACK_REPO}"\n    version: "1.2.0"\n---\n\nYou are ${name}.\n`;

/** One component of each kind R2 names that an organization can hold, in both tiers. */
const ORGANIZATION: Readonly<Record<string, string>> = {
  "artifacts/org/skills/org-skill/SKILL.md": skill("org-skill"),
  "artifacts/org/commands/org-command.md": command("org-command"),
  "artifacts/org/agents/org-agent/AGENT.md": agent("org-agent"),
  "artifacts/org/policies/org-policy.md": "# Organization policy\n",
  "artifacts/org/themes/org-theme.json": '{"name":"org-theme","type":"custom"}\n',
  "artifacts/org/mcp-servers/org-tier-mcp.json": '{"command":"org-tier-mcp"}\n',
  "artifacts/community/skills/community-skill/SKILL.md": skill("community-skill"),
  "mcp-servers.org.json": '{"mcpServers":{"org-manifest-mcp":{"command":"org-manifest-mcp"}}}\n',
  ...HOOK_FILES("community", "community-hook"),
  ...HOOK_FILES("org", "org-end-hook", "session-end"),
};

// ---------------------------------------------------------------------------------------- answers

const CATALOGUE = ["catalogue.team", "catalogue.expertise", "catalogue.level"];

/** Every question keeps its default: the first option of the inventory, and `yes` for `overlay.org` (spec 0315 R6). */
function defaultAnswers(): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const row of PROMPT_INVENTORY) {
    const first = row.options[0];
    if (first !== undefined) answers[row.id] = first;
  }
  for (const id of CATALOGUE) answers[id] = ANSWER_VALUES[id] as string;
  answers["overlay.org"] = "yes";
  return answers;
}

/** Everything on request is requested. */
function everythingAnswers(): Record<string, string> {
  return {
    ...defaultAnswers(),
    "overlay.community": "yes",
    "overlay.org": "yes",
    "overlay.hooks": "yes",
    transcripts: "yes",
    "transcripts-confirm": "yes",
    "usage-capture": "yes",
  };
}

const answerFlags = (answers: Readonly<Record<string, string>>): string[] =>
  Object.entries(answers).flatMap(([id, value]) => ["--answer", `${id}=${value}`]);

// ------------------------------------------------------------------------------------- the runs

/** The setup flow of a version root with the three MemPalace seams replaced, as `crewrig setup` composes it. */
const DRIVER = `import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [root, orgDir, cli, python, ...argv] = process.argv.slice(2);
const load = (rel) => import(pathToFileURL(path.join(root, ...rel.split("/"))).href);
const compile = await load("scripts/lib/crewrig-cli/compile.ts");
const { tierSources } = await load("scripts/lib/setup/tier-components.ts");
const { runSetup } = await load("scripts/lib/setup/flow.ts");
const { homeOf } = await load("scripts/lib/manage/entry.ts");
const descriptor = (await load("scripts/lib/setup/cli-" + cli + ".ts"))[cli + "Descriptor"];
const io = { out: (l) => console.log(l), err: (l) => console.error(l), errRaw: (t) => process.stderr.write(t) };
const staging = compile.temporaryDirectory();
const request = { versionRoot: root, orgDir, outDir: staging, io, env: process.env, platform: process.platform };
if ((await compile.compileOrganization(request)).status !== 0) process.exit(1);
const library = await compile.recompileLibrary({ ...request, cli });
const yaml = await compile.loadVendoredYaml(root);
process.exitCode = await runSetup(descriptor, {
  argv,
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
  platform: process.platform,
  home: homeOf(process.env, process.platform),
  repoDir: root,
  org: { dir: orgDir, staging, library: library === "recompiled", sources: tierSources(orgDir, yaml) },
  seams: {
    detect: { detect: () => python },
    installChroma: async () => ({ ok: true }),
    ensure: async () => 1,
  },
});
fs.rmSync(staging, { recursive: true, force: true });
`;

interface Scene {
  readonly world: World;
  readonly org: string;
}

/** A fresh home and organization, with `node crewrig components` already run in it. */
async function scene(): Promise<Scene> {
  const world = await isolatedWorld(rigs, servers);
  const org = world.makeOrg({ gitignore: IGNORE_TEXT, files: { ...ORGANIZATION } });
  const listed = await world.run(org, "components");
  assert.equal(listed.code, 0, listed.out);
  // The stub `claude` keeps its user-scope servers in ~/.claude.json, as Claude Code does.
  fs.mkdirSync(path.join(world.rig.root, "stub-state"), { recursive: true });
  fs.writeFileSync(path.join(world.rig.root, "stub-state", "claude-json"), "");
  return { world, org };
}

async function setup(
  { world, org }: Scene,
  cli: CliName,
  answers: Readonly<Record<string, string>>,
  mempalace: boolean,
): Promise<string> {
  if (!mempalace) {
    const run = await world.run(org, "setup", ["--cli", cli, ...answerFlags(answers)]);
    assert.equal(run.code, 0, run.out);
    return run.out;
  }
  const state = path.join(world.rig.root, "mempalace-stub-state");
  const pipx = pipxHomeWithInterpreter(world.rig.root, state);
  const driver = path.join(world.rig.root, "parity-driver.mjs");
  fs.writeFileSync(driver, DRIVER);
  const run = await runNode(
    world.rig,
    driver,
    [
      world.versionRoot(),
      org,
      cli,
      path.join(pipx, "venvs", "mempalace", "bin", "python"),
      ...answerFlags(answers),
    ],
    { cwd: org, env: guardRunEnv(world.rig, world.env()) },
  );
  assert.equal(run.code, 0, run.out);
  return run.out;
}

// ------------------------------------------------------------------------------------ the observer

/** A directory of each CLI that holds one component per entry: a directory for a skill, a file for the others. */
const COMPONENT_DIRS: readonly string[] = [
  ".claude/rules",
  ".claude/skills",
  ".claude/agents",
  ".gemini/skills",
  ".gemini/agents",
  ".gemini/commands",
  ".gemini/policies",
  ".copilot/instructions",
  ".copilot/skills",
  ".copilot/agents",
  ".gemini/antigravity-cli/rules",
  ".gemini/config/skills",
  ".gemini/config/agents",
  ".crewrig/system-context",
  ".crewrig/claude-profiles",
];

/** Rule files that carry the organization's or the user's configuration, which R2 says are not components. */
const CONFIGURATION_DOCUMENTS =
  /^(00[-_]soul|10[-_](user[-_])?level|20[-_]organization|30[-_](user[-_])?profile|40[-_](user[-_])?expertise|50[-_](user[-_])?team|65[-_](org[-_])?tools|66[-_]org[-_]rules)(\.instructions)?\.md$/i;

/** What `setup` writes that is not a component (spec 0331 Out of scope): settings, records, backups, runtime copies. */
const NOT_COMPONENTS: readonly RegExp[] = [
  /^\.crewrig\/(versions|hooks|org-hooks|rule-digests|install-records?|state|usage)(\/|[-.])/,
  /^\.crewrig\/validation\.conf$/,
  // Windows only: the runtime modules of the trust wrapper `~/.crewrig/tls-exec.ts`, which the MCP steps install
  // (TRUST_WRAPPER_BUNDLE of scripts/lib/service/launcher/bundle.ts).
  /^\.crewrig\/service-lib\/(launcher-child|tls-env|tls-env-quote)\.ts$/,
  // The team, expertise and level choices of the user (R2).
  /(^|\/)\.selected_(team|expertise|level)$/,
  /^\.crewrig\/[^/]+\.(json|ts|key|lock|env|sh)$/,
  /\.bak([-.][^/]*)?$/,
  /^\.claude\.json$/,
  // Antigravity CLI: the concatenation of the placed rule files that `setup` generates, not a component of its own.
  /^\.gemini\/config\/AGENTS\.md$/,
  /^\.claude\/settings(\.local)?\.json$/,
  /^\.gemini\/(settings|trustedFolders)\.json$/,
  /^\.copilot\/(mcp-config|config)\.json$/,
  /^\.copilot\/hooks\/[^/]+\.json$/,
  /^\.gemini\/config\/(hooks|mcp_config)\.json$/,
  /^\.gemini\/antigravity-cli\/settings\.json$/,
];

/** The files that hold hook commands, per CLI, and the files that hold MCP servers and themes. */
const HOOK_DOCUMENTS = [
  ".claude/settings.json",
  ".gemini/settings.json",
  ".gemini/config/hooks.json",
  ".gemini/antigravity-cli/settings.json",
];
const MCP_DOCUMENTS = [
  ".claude.json",
  ".gemini/settings.json",
  ".copilot/mcp-config.json",
  ".gemini/config/mcp_config.json",
];

function filesUnder(root: string, rel = ""): string[] {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (child === ".crewrig/versions") return [];
    return entry.isDirectory() ? filesUnder(root, child) : [child];
  });
}

function strings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, into);
  else if (value !== null && typeof value === "object")
    for (const item of Object.values(value)) strings(item, into);
  return into;
}

/** The hooks a command string runs: a CrewRig script by its name, an organization hook by the directory it is given. */
function hooksOf(commandLine: string): string[] {
  if (commandLine.includes("org-hook-runner.cjs")) {
    // The hook directory is quoted for a POSIX shell and PowerShell, bare for `cmd.exe` (Antigravity CLI on Windows).
    const dir = /org-hooks[\\/](?:[^\\/"\s]+[\\/])*([\w-]+)(?=["\s]|$)/.exec(commandLine)?.[1];
    return [`hook:${dir ?? commandLine}`];
  }
  return [...commandLine.matchAll(/[\\/]([\w-]+)\.(?:ts|cjs|js|sh)\b/g)].map(
    (match) => `hook:${match[1]}`,
  );
}

/** Every component `home` holds, as keys: `path:~/...`, `mcp:<name>`, `theme:<name>`, `hook:<name>`. */
function observe(home: string): Set<string> {
  const found = new Set<string>();
  const unknown: string[] = [];
  for (const rel of filesUnder(home)) {
    if (NOT_COMPONENTS.some((pattern) => pattern.test(rel))) continue;
    const dir = COMPONENT_DIRS.find((candidate) => rel.startsWith(`${candidate}/`));
    if (dir !== undefined) {
      const first = rel.slice(dir.length + 1).split("/")[0] as string;
      if (/(rules|instructions)$/.test(dir) && CONFIGURATION_DOCUMENTS.test(first)) continue;
      found.add(`path:~/${dir}/${first}`);
    } else if (/^\.gemini\/(antigravity-cli\/)?[^/]+\.md$/.test(rel)) {
      // Gemini CLI and Antigravity CLI keep their rule files at the root of their home.
      if (!CONFIGURATION_DOCUMENTS.test(path.posix.basename(rel))) found.add(`path:~/${rel}`);
    } else unknown.push(rel);
  }
  assert.deepEqual(unknown, [], "every file of the home is a component or a known non-component");

  const read = (rel: string): Record<string, unknown> | undefined => {
    const file = path.join(home, ...rel.split("/"));
    return fs.existsSync(file)
      ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>)
      : undefined;
  };
  // Copilot CLI reads every JSON file of its hooks directory.
  const copilotHooks = filesUnder(home).filter((rel) =>
    /^\.copilot\/hooks\/[^/]+\.json$/.test(rel),
  );
  for (const rel of [...HOOK_DOCUMENTS, ...copilotHooks]) {
    const doc = read(rel);
    if (doc === undefined) continue;
    for (const value of strings([doc["hooks"] ?? doc, doc["statusLine"] ?? null]))
      if (/\bnode\b|"\$N"/.test(value)) for (const key of hooksOf(value)) found.add(key);
  }
  for (const rel of MCP_DOCUMENTS) {
    const doc = read(rel);
    for (const name of Object.keys((doc?.["mcpServers"] ?? {}) as object)) found.add(`mcp:${name}`);
    for (const name of Object.keys((doc?.["themes"] ?? {}) as object)) found.add(`theme:${name}`);
  }
  return found;
}

// A guard of the observer itself, on every operating system: the Windows forms only reach the legs on a Windows runner.
describe("the observer reads what setup writes on Windows", () => {
  test("the trust wrapper's runtime copies, and each CLI's command form for a script and for an organization hook", () => {
    const home = rigs.make().newDir("windows-home");
    const put = (rel: string, text: string): void => {
      fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      fs.writeFileSync(path.join(home, rel), text);
    };
    const root = "C:\\Users\\runneradmin\\.crewrig";
    const commands = CLI_NAMES.flatMap((cli) => {
      const form = { cli, surface: "hooks", platform: "win32" } as const;
      const script = hookCommandLine({
        ...form,
        scriptPath: `${root}\\versions\\1.0.0\\hooks\\usage-capture.ts`,
        args: [cli],
      });
      const organization = hookCommandLine({
        ...form,
        scriptPath: `${root}\\versions\\1.0.0\\hooks\\org-hook-runner.cjs`,
        args: [cli, "pre-tool", { path: `${root}\\org-hooks\\o-acme\\${cli}\\gate-${cli}` }],
      });
      assert.ok(script.ok && organization.ok, cli);
      return [script.command, organization.command];
    });
    put(".claude/settings.json", JSON.stringify({ hooks: commands }));
    for (const file of ["launcher-child.ts", "tls-env.ts", "tls-env-quote.ts"])
      put(path.join(".crewrig", "service-lib", file), "");

    assert.deepEqual(
      sorted(observe(home)),
      sorted(["hook:usage-capture", ...CLI_NAMES.map((cli) => `hook:gate-${cli}`)]),
    );
  });
});

// ----------------------------------------------------------------------------- what the file marks

type Modes = "default" | "conditional" | "request";

function modeOf(row: Row): Modes {
  if (row.mode.startsWith("By default")) return "default";
  if (row.mode.startsWith("Conditional")) return "conditional";
  assert.ok(row.mode.startsWith("On request"), `${row.name}: unknown mode ${row.mode}`);
  return "request";
}

/** The key of what `row` gives the CLI, in the vocabulary of the observer. */
function keyOf(row: Row, form: string): string {
  const placed = /^(?:file|skill directory|command file|agent file) (~\/.+)$/.exec(form);
  if (placed !== null) return `path:${placed[1]}`;
  if (row.section === "MCP servers") return `mcp:${row.name}`;
  if (row.section === "Hooks") return `hook:${row.name}`;
  if (row.section === "Themes") return `theme:${row.name}`;
  assert.fail(`${row.name}: the form '${form}' names no place`);
}

/** The keys the file marks for `cli` in the given modes, without the entries excluded on this operating system. */
function marked(org: string, cli: CliName, modes: readonly Modes[]): Set<string> {
  const rows = rowsOf(fs.readFileSync(path.join(org, "CREWRIG-COMPONENTS.md"), "utf8"));
  const keys = new Set<string>();
  for (const row of rows) {
    if (!modes.includes(modeOf(row)) || row.mode.includes(`never installed on ${OS_NAME}`))
      continue;
    const form = row.clis.get(LABELS[cli]);
    if (form === undefined || form.startsWith("not ")) continue;
    keys.add(keyOf(row, form));
  }
  return keys;
}

const sorted = (keys: Iterable<string>): string[] => [...keys].sort();

// -------------------------------------------------------------------------------------- the legs

interface Leg {
  readonly title: string;
  readonly answers: () => Record<string, string>;
  readonly modes: readonly Modes[];
  readonly mempalace: boolean;
}

const LEGS: readonly Leg[] = [
  {
    title: "default answers, no earlier configuration: the entries installed by default",
    answers: defaultAnswers,
    modes: ["default"],
    mempalace: false,
  },
  {
    title: "default answers with MemPalace present: the default and the conditional entries",
    answers: defaultAnswers,
    modes: ["default", "conditional"],
    mempalace: true,
  },
  {
    title: "everything requested, no MemPalace: every entry but the conditional ones",
    answers: everythingAnswers,
    modes: ["default", "request"],
    mempalace: false,
  },
  {
    title: "everything requested with MemPalace present: every entry",
    answers: everythingAnswers,
    modes: ["default", "conditional", "request"],
    mempalace: true,
  },
];

describe("R22: setup installs what the component list marks, and nothing else", () => {
  for (const cli of CLI_NAMES) {
    for (const leg of LEGS) {
      test(`${cli}: ${leg.title}`, { skip: leg.mempalace && !POSIX }, async () => {
        const ready = await scene();

        const list = path.join(ready.org, "CREWRIG-COMPONENTS.md");
        const before = fs.readFileSync(list);

        await setup(ready, cli, leg.answers(), leg.mempalace);

        assert.deepEqual(fs.readFileSync(list), before, "R14: setup does not change the list");
        assert.deepEqual(
          sorted(observe(ready.world.rig.home)),
          sorted(marked(ready.org, cli, leg.modes)),
        );
      });
    }
  }
});

// --------------------------------------------------------------------- the exceptions of R4 (spec text)

/** A rule file the user already had, in the rules directory of each CLI. */
const EARLIER_RULE: Readonly<Record<CliName, string>> = {
  claude: ".claude/rules/mine.md",
  gemini: ".gemini/99_MINE.md",
  copilot: ".copilot/instructions/mine.instructions.md",
  antigravity: ".gemini/antigravity-cli/99_mine.md",
};

/** The home of each CLI, which the link exception replaces by a link. */
const CLI_HOME: Readonly<Record<CliName, string>> = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".copilot",
  antigravity: ".gemini",
};

const at = (world: World, rel: string): string => path.join(world.rig.home, ...rel.split("/"));

/** The default keys that the exception removes: the difference of the marked and the observed, which must not grow. */
function lacking(ready: Scene, cli: CliName): { missing: string[]; extra: string[] } {
  const want = marked(ready.org, cli, ["default"]);
  const got = observe(ready.world.rig.home);
  return {
    missing: sorted(want).filter((key) => !got.has(key)),
    extra: sorted(got).filter((key) => !want.has(key)),
  };
}

describe("R4: each exception the file states removes exactly the default entries it names", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: rule files already present: no core rule and no system-context file, the profiles still placed`, async () => {
      const ready = await scene();
      const earlier = at(ready.world, EARLIER_RULE[cli]);
      fs.mkdirSync(path.dirname(earlier), { recursive: true });
      fs.writeFileSync(earlier, "# mine\n");

      await setup(ready, cli, defaultAnswers(), false);

      fs.rmSync(earlier);
      const rows = rowsOf(fs.readFileSync(path.join(ready.org, "CREWRIG-COMPONENTS.md"), "utf8"));
      const excepted = rows
        .filter((row) => row.section === "Rules" || row.section === "System-context files")
        .map((row) => keyOf(row, row.clis.get(LABELS[cli]) as string));
      assert.deepEqual(lacking(ready, cli), { missing: sorted(excepted), extra: [] });
    });

    test(
      `${cli}: a CLI home behind a symbolic link: nothing under it; the system context, the profiles and Claude's MCP servers remain`,
      // Creating a directory link on Windows may need a privilege the runner does not have.
      { skip: !POSIX },
      async () => {
        const ready = await scene();
        const target = ready.world.rig.newDir("linked-home");
        fs.symlinkSync(target, at(ready.world, CLI_HOME[cli]));

        const out = await setup(ready, cli, defaultAnswers(), false);

        assert.deepEqual(fs.readdirSync(target), [], `setup placed nothing under the link\n${out}`);
        fs.rmSync(at(ready.world, CLI_HOME[cli]));
        const got = observe(ready.world.rig.home);
        const kept = sorted(marked(ready.org, cli, ["default"])).filter(
          (key) =>
            key.startsWith("path:~/.crewrig/") || (cli === "claude" && key.startsWith("mcp:")),
        );
        assert.deepEqual(sorted(got), kept);
      },
    );
  }

  for (const [cli, file, registered] of [
    ["claude", ".claude/settings.json", false],
    ["copilot", ".copilot/hooks/crewrig-mempalace-session-check.json", false],
    ["gemini", ".gemini/settings.json", true],
  ] as const) {
    test(
      `${cli}: a hook file that holds no JSON object: the session check is ${registered ? "still" : "not"} registered`,
      { skip: !POSIX },
      async () => {
        const ready = await scene();
        const hookFile = at(ready.world, file);
        fs.mkdirSync(path.dirname(hookFile), { recursive: true });
        fs.writeFileSync(hookFile, "[1]\n");

        await setup(ready, cli, defaultAnswers(), false);

        const text = fs.readFileSync(hookFile, "utf8");
        assert.equal(text.includes("mempalace-session-check"), registered, text);
        if (!registered) assert.equal(text, "[1]\n", "the file is left untouched");
      },
    );
  }
});
