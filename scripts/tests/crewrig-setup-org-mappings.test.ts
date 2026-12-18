// crewrig-setup-org-mappings.test.ts — the organization model mapping and the recompile of the `library` tier, end to
// end (spec 0315 delta-04 R22, R28 row `model-mappings-org`; plan of issue #2234, steps 18, 19, 19a and 22).
//
// The template launcher runs unmodified against an archive built from manifest.txt alone, with the isolation of
// org-rig.ts. An organization mapping `model-mappings/<target>.org.yml` that declares something must decide the model
// of every component setup installs for that CLI: the organization's own components, and the `library` tier, which
// setup then recompiles from the shipped `artifacts/library/` sources with the provenance of the shipped
// `dist/library`. A mapping that declares nothing leaves the precompiled tier installed as it ships.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { REPO, snapshot, trackRigs, trackServers, treeList } from "./lib/launcher-rig.ts";
import {
  AGENT_MD,
  CLI_NAMES,
  IGNORE_TEXT,
  archiveOfVersion,
  newWorld,
  type CliName,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();

const CURATOR = "artifacts/library/agents/harness-curator/AGENT.md";

/** The shipped library agent with a model profile, so a recompile resolves a model for it (no profile: no model). */
const CURATOR_WITH_PROFILE = fs
  .readFileSync(path.join(REPO, ...CURATOR.split("/")), "utf8")
  .replace(/^metadata:\n/m, "metadata:\n  model:\n    intelligence: medium\n");

/** An archive whose library source declares a profile; its precompiled `dist/library` is the checkout's, without. */
const profiledArchive = (): ReturnType<typeof archiveOfVersion> =>
  archiveOfVersion("1.0.0-test.1", { replace: { [CURATOR]: CURATOR_WITH_PROFILE } });

/** Claude: the `medium` rung served by `sonnet` instead of the framework's `haiku`; valid on its own (checkFile). */
const CLAUDE_OVERRIDE = `target: claude
offerings:
  - id: haiku
    rank: 1
    native-value: sonnet
    provides:
      intelligence: medium
      specialization: general
    encodes:
      intelligence: sonnet
    supports-reasoning-surface: false
    grounds:
      - declares: native-value
        assumption: "The organization serves its medium rung with sonnet."
      - declares: provides.intelligence
        assumption: "The organization calibrates sonnet on the medium rung."
      - declares: supports-reasoning-surface
        assumption: "The organization does not direct a reasoning rung."
`;

/** The framework's claude mapping made substituting (spec 0199 R15), with each `[from, to]` edit applied once. */
function substituting(edits: readonly (readonly [string, string])[]): string {
  let text = fs
    .readFileSync(path.join(REPO, "model-mappings", "claude.yml"), "utf8")
    .replace(/^target: claude\n/m, "target: claude\nreplaces-core: true\n");
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`the framework mapping lacks ${from}`);
    text = text.replace(from, to);
  }
  return text;
}

/** One declaring file per target: a removal that the checker accepts on the file alone (spec 0199 R9). */
const DECLARING: Readonly<Record<CliName, string>> = {
  claude: CLAUDE_OVERRIDE,
  gemini: "target: gemini\nremove:\n  - offerings/gemini-4-argon\n",
  copilot: "target: copilot\nremove:\n  - surfaces/copilot-config\n",
  antigravity: "target: antigravity\nremove:\n  - offerings/gemini-4-argon-high\n",
};

const CLI_ROOT: Readonly<Record<CliName, string>> = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".github",
  antigravity: ".agents",
};

/** Where setup installs the library skills of each CLI, relative to the home. */
const SKILLS_HOME: Readonly<Record<CliName, string>> = {
  claude: ".claude/skills",
  gemini: ".gemini/skills",
  copilot: ".copilot/skills",
  antigravity: ".gemini/config/skills",
};

const read = (world: World, rel: string): string =>
  fs.readFileSync(path.join(world.rig.home, ...rel.split("/")), "utf8");

const shipped = (world: World, cli: CliName, rel: string): string =>
  fs.readFileSync(
    path.join(world.versionRoot(), "dist", "library", CLI_ROOT[cli], ...rel.split("/")),
    "utf8",
  );

const modelOf = (text: string): string | undefined => /^model: (.*)$/m.exec(text)?.[1];

/**
 * The lines a run printed on standard error, less its diagnostics: the notes of the merge of spec 0199 (R20, R21),
 * the drop records of the model resolution, and the warning about answers to questions a CLI does not ask.
 */
const errors = (stderr: string): string[] =>
  stderr
    .split("\n")
    .filter(
      (line) =>
        line !== "" &&
        !/^(mapping-merge|model-drop)\t/.test(line) &&
        !line.startsWith("Warning: --answer given for a question that was not asked"),
    );

function orgWith(world: World, files: Record<string, string>): string {
  return world.makeOrg({
    files: { "artifacts/org/agents/acme-agent/AGENT.md": AGENT_MD("acme-agent"), ...files },
    gitignore: IGNORE_TEXT,
  });
}

describe("R22: a declaring organization mapping decides the model of every component setup installs", () => {
  test("claude: the organization agent and the recompiled library agent both carry the merged model", async () => {
    const world = await newWorld(rigs, servers, profiledArchive());
    const dir = orgWith(world, { "model-mappings/claude.org.yml": CLAUDE_OVERRIDE });
    const orgBefore = snapshot(dir);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.equal(modelOf(read(world, ".claude/agents/acme-agent.md")), "sonnet", "org agent");
    assert.deepEqual(errors(run.stderr), [], run.stderr);
    assert.match(
      run.out,
      /crewrig setup: compiled the library tier for claude with model-mappings\/claude\.org\.yml\./,
    );
    const curator = read(world, ".claude/agents/harness-curator.md");
    assert.equal(
      modelOf(curator),
      "sonnet",
      "the library agent, recompiled with the merged mapping",
    );
    assert.equal(modelOf(shipped(world, "claude", "agents/harness-curator.md")), undefined);
    assert.deepEqual(snapshot(dir), orgBefore, "the organization directory is unchanged");
  });

  test("claude: the recompiled tier equals the shipped dist/library but for the model line, provenance included", async () => {
    const world = await newWorld(rigs, servers, profiledArchive());
    const dir = orgWith(world, { "model-mappings/claude.org.yml": CLAUDE_OVERRIDE });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    const root = path.join(world.versionRoot(), "dist", "library", ".claude");
    const files = treeList(root).filter((rel) => !rel.endsWith("/"));
    assert.ok(files.length > 10, `${files.length} shipped files compared`);
    const withoutModel = (text: string): string => text.replace(/^model: .*\n/m, "");
    for (const rel of files) {
      const installed = read(world, `.claude/${rel}`);
      assert.equal(withoutModel(installed), shipped(world, "claude", rel), rel);
    }
    assert.match(
      read(world, ".claude/agents/harness-curator.md"),
      /canonical: "https:\/\/github\.com\/crewrig\/crewrig"/,
    );
    assert.equal(
      read(world, ".claude/skills/harness-curator/scripts/curate.ts"),
      shipped(world, "claude", "skills/harness-curator/scripts/curate.ts"),
      "curate.ts, whose template literals are no configuration key, is byte-identical",
    );
  });

  for (const cli of CLI_NAMES) {
    test(`${cli}: a declaring mapping recompiles the library tier, installed with its shipped provenance`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = orgWith(world, { [`model-mappings/${cli}.org.yml`]: DECLARING[cli] });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(errors(run.stderr), [], run.stderr);
      assert.match(
        run.out,
        new RegExp(
          `compiled the library tier for ${cli} with model-mappings/${cli}\\.org\\.yml\\.`,
        ),
      );
      assert.equal(
        read(world, `${SKILLS_HOME[cli]}/harness-report/SKILL.md`),
        shipped(world, cli, "skills/harness-report/SKILL.md"),
        "a library skill installed from the recompile is the shipped one, provenance included",
      );
    });
  }
});

describe("R22: no declaration, no recompile", () => {
  for (const [label, files] of [
    ["an absent mapping", {}],
    ["a mapping that declares nothing", { "model-mappings/claude.org.yml": "target: claude\n" }],
  ] as const) {
    test(`${label}: the precompiled library tier is installed as it ships`, async () => {
      const world = await newWorld(rigs, servers, profiledArchive());
      const dir = orgWith(world, files);

      const run = await world.setup(dir, "claude");

      assert.equal(run.code, 0, run.out);
      assert.doesNotMatch(run.out, /compiled the library tier/);
      assert.equal(
        read(world, ".claude/agents/harness-curator.md"),
        shipped(world, "claude", "agents/harness-curator.md"),
      );
      assert.equal(
        modelOf(read(world, ".claude/agents/acme-agent.md")),
        "haiku",
        "framework mapping",
      );
    });
  }
});

describe("R17, R22: refusals before any install", () => {
  const home = (world: World): string[] =>
    snapshot(world.rig.home).filter(
      (line) => line !== ".crewrig/" && !line.startsWith(".crewrig/versions/"),
    );

  test("a provenance value the shipped tier does not hold: exit 1 naming the key, the home unchanged", async () => {
    archiveOfVersion("1.0.0-test.1"); // builds the checkout's dist/library when it is absent
    const stripped = fs
      .readFileSync(
        path.join(REPO, "dist", "library", ".claude", "agents", "harness-curator.md"),
        "utf8",
      )
      .replace(/^ {4}canonical: .*\n/m, "");
    const archive = archiveOfVersion("1.0.0-test.1", {
      replace: { "dist/library/.claude/agents/harness-curator.md": stripped },
    });
    const world = await newWorld(rigs, servers, archive);
    const dir = orgWith(world, { "model-mappings/claude.org.yml": CLAUDE_OVERRIDE });
    const before = home(world);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stderr,
      /cannot recompile the library tier with model-mappings\/claude\.org\.yml: \$\{CANONICAL_REPO\} of artifacts\/library\/agents\/harness-curator\/AGENT\.md \(metadata\.provenance\.canonical\) has no value/,
    );
    assert.deepEqual(home(world), before, "nothing of the home outside the version cache changed");
  });

  test("claud.org.yml, a misspelt target: exit 1 naming the file and the four targets", async () => {
    const world = await newWorld(rigs, servers);
    const dir = orgWith(world, { "model-mappings/claud.org.yml": CLAUDE_OVERRIDE });
    const before = home(world);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /model-mappings\/claud\.org\.yml/);
    assert.match(run.out, /claude, gemini, copilot, antigravity/);
    assert.deepEqual(home(world), before);
  });

  // Security pass on PR #2271: what the checker of spec 0199 accepts but the build could not use safely (S1, S3).
  for (const [label, text, reason] of [
    [
      "S1: a substituting mapping that changes the frontmatter key model to permissionMode",
      substituting([["key: model", "key: permissionMode"]]),
      /the frontmatter item model uses the key "permissionMode"; the framework mapping of claude uses "model"/,
    ],
    [
      "S1: a native value that carries a line break and a second frontmatter line",
      substituting([
        ["values: [haiku, sonnet, opus, fable]", "values: []"],
        ["native-value: sonnet", 'native-value: "x-sonnet-\\npermissionMode: bypassPermissions"'],
      ]),
      /the native-value of offering sonnet .* holds a control character or a line break/,
    ],
    [
      "S3: a duplicate key, which the build would read as unparseable",
      "target: claude\ntarget: claude\nremove:\n  - offerings/haiku\n",
      /the build cannot read it as YAML: duplicated mapping key/,
    ],
  ] as const) {
    test(`${label}: exit 1 naming the file, nothing written in the home`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = orgWith(world, { "model-mappings/claude.org.yml": text });
      const before = home(world);

      const run = await world.setup(dir, "claude");

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /model-mappings\/claude\.org\.yml: /);
      assert.match(run.stderr, reason);
      assert.doesNotMatch(run.out, /permissionMode: bypassPermissions\n/);
      assert.deepEqual(
        home(world),
        before,
        "nothing of the home outside the version cache changed",
      );
    });
  }
});

describe("spec 0250 R35: the merge notes print organization text with its controls escaped (security pass S2)", () => {
  test("a remove entry holding ESC and BEL reaches standard error as \\x1b and \\x07", async () => {
    const world = await newWorld(rigs, servers);
    const mapping = 'target: claude\nremove:\n  - "offerings/x\\e]0;PWNED\\a"\n';
    const dir = orgWith(world, { "model-mappings/claude.org.yml": mapping });

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.match(run.stderr, /mapping-merge\tclaude\toffering[^\n]*x\\x1b\]0;PWNED\\x07/);
    assert.doesNotMatch(run.out, /[\u001b\u0007]/, "no raw escape sequence reaches the terminal");
  });
});
