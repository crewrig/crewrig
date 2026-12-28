// crewrig-author-check.test.ts — `node crewrig author check` (spec 0320 R1, R2, R11, R12, R18).
//
// The `author` dispatch of scripts/crewrig-cli.ts is not in the entry file yet, so every case runs the module
// `runAuthorCheck` as a real child process (the runner of author-rig.ts imports it from a version root and prints what
// it writes), against real organization directories and real git repositories in per-test temporary trees, with a
// temporary HOME and a controlled PATH. The cases that go through the launcher (`node crewrig author check ...`) are
// added when the dispatch lands. Nothing is mocked: the closure proof runs the same module from a per-test extraction
// of an archive built from scripts/lib/framework-release/manifest.txt alone, and removes a listed module to show that
// the run then fails naming it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";

import { modifiedFiles } from "../lib/crewrig-cli/author/versions.ts";
import { stageJsYaml } from "../lib/framework-release/vendor.ts";
import {
  REPO,
  NODE_FLAGS,
  RAW_CONTROL,
  WINDOWS,
  canMkfifo,
  canSymlink,
  childEnv,
  commitAll,
  commitWithRawName,
  digest,
  disposeSandboxes,
  extractArchive,
  git,
  listModified,
  makeFifo,
  makeIndexStale,
  makeOrg,
  makeSandbox,
  makeTripwire,
  put,
  recordGit,
  runAuthor,
  treeSnapshot,
  agentText,
  commandText,
  skillFiles,
  skillText,
  evalsText,
  type Outcome,
  type Sandbox,
} from "./lib/author-rig.ts";
import { manifestArchive } from "./lib/launcher-rig.ts";

before(() => {
  stageJsYaml(REPO);
});
afterEach(() => disposeSandboxes());
after(() => disposeSandboxes());

const check = (
  sb: Sandbox,
  org: string,
  args: readonly string[] = [],
  options: Parameters<typeof runAuthor>[5] = {},
): Outcome => runAuthor(sb, "check", REPO, org, args, options);

/** A description of exactly `length` characters that still carries a `Use when` clause. */
const described = (length: number): string => `Use when needed. ${"a".repeat(length - 17)}`;

const lines = (text: string): string[] => text.split("\n").filter((line) => line !== "");

/** The finding lines of a text report that carry `rule`. */
const findingsOf = (out: Outcome, rule: string): string[] =>
  lines(out.stdout + out.stderr).filter((line) => line.includes(`[${rule}]`));

const SKILL = (name: string): Record<string, string> => ({
  ...skillFiles(name, { files: { "evals/evals.json": evalsText(name) } }),
});

describe("the fixture repositories run no background maintenance", () => {
  // A detached `git maintenance run --auto` started by a fixture commit creates and removes .git/objects/maintenance.lock
  // while a test snapshots the tree; the rig switches it off in every repository it initializes.
  test("an initialized fixture repository, bare or not, has maintenance.auto and gc.auto off", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"), { git: true });
    const bare = path.join(sb.dir("remote"), "org.git");
    git(sb, sb.root, ["init", "-q", "--bare", "-b", "main", bare]);
    for (const dir of [org, bare]) {
      assert.equal(git(sb, dir, ["config", "--local", "maintenance.auto"]), "false", dir);
      assert.equal(git(sb, dir, ["config", "--local", "gc.auto"]), "0", dir);
      assert.equal(git(sb, dir, ["config", "--local", "gc.autoDetach"]), "false", dir);
    }
  });
});

describe("R11: the arguments are decided before any I/O (code 2, nothing written)", () => {
  const refusals: readonly (readonly [string, readonly string[], RegExp])[] = [
    ["an unknown option", ["--nope"], /unknown option/],
    ["a short unknown option", ["-x"], /unknown option/],
    ["--base without a value", ["--base"], /--base needs a value/],
    ["--base followed by an option", ["--base", "--strict"], /--base needs a value/],
    ["--org-dir without a value", ["--org-dir"], /--org-dir needs a value/],
    ["--org-dir with an empty value", ["--org-dir", ""], /--org-dir needs a value/],
    ["--base given twice", ["--base", "a", "--base", "b"], /--base is given twice/],
    ["--org-dir given twice", ["--org-dir", ".", "--org-dir", "."], /--org-dir is given twice/],
    ["--strict given twice", ["--strict", "--strict"], /--strict is given twice\./],
    ["--json given twice", ["--json", "--json"], /--json is given twice\./],
    [
      "--strict given twice around --json",
      ["--strict", "--json", "--strict"],
      /--strict is given twice\./,
    ],
  ];
  for (const [label, args, message] of refusals) {
    test(`${label}: code 2, usage on stderr, no stdout, the organization directory untouched`, () => {
      const sb = makeSandbox();
      const org = makeOrg(sb, SKILL("alpha"), { git: true });
      const before = digest(org);

      const run = check(sb, org, args, { spawned: true });

      assert.equal(run.code, 2, run.out);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, message);
      assert.match(run.stderr, /usage: node crewrig author check/);
      assert.equal(digest(org), before);
    });
  }

  test("--strict and --json together, each once, are fine", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"), { git: true });

    const run = check(sb, org, ["--strict", "--json", "--base", "HEAD"], { spawned: true });

    assert.equal(run.code, 0, run.out);
    assert.equal((JSON.parse(run.stdout) as { ok: boolean }).ok, true);
  });

  test("an unknown component name: code 2 naming it escaped, no stdout, nothing written", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"), { git: true });
    const before = treeSnapshot(org);

    const run = check(sb, org, ["alpha", "ghost\u001b[31m"]);

    assert.equal(run.code, 2, run.out);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /no component of the organization is named ghost\\x1b\[31m/);
    assert.doesNotMatch(run.stderr, RAW_CONTROL);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a directory that is not an organization directory: code 1, one line, nothing written", () => {
    const sb = makeSandbox();
    const plain = sb.dir("plain");
    put(plain, "artifacts/org/commands/c.md", commandText("c"));
    const before = digest(plain);

    const run = check(sb, plain, [], { cwd: plain, spawned: true });

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /crewrig\.config\.toml is missing/);
    assert.equal(digest(plain), before);
  });

  test("--org-dir names the directory, whatever the working directory", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"));
    const elsewhere = sb.dir("elsewhere");

    const run = check(sb, org, ["--org-dir", org], { cwd: elsewhere });

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /1 component\(s\) checked: 0 error\(s\), 0 warning\(s\)/);
  });

  test("an organization with no component: code 0 and the notice, no finding", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb);

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /author check: the organization defines no component\./);
    assert.match(run.stdout, /0 component\(s\) checked: 0 error\(s\), 0 warning\(s\)/);
  });
});

describe("R12 (a): the description cap, in the sources and in the compiled outputs", () => {
  test("a skill, an agent and a command over 1024 characters are description-length errors", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...skillFiles("long-skill", { description: described(1025) }),
      "artifacts/org/agents/long-agent/AGENT.md": agentText("long-agent", {
        description: described(1025),
      }),
      "artifacts/org/commands/long-cmd.md": commandText("long-cmd", {
        description: described(1025),
      }),
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    for (const file of [
      "artifacts/org/skills/long-skill/SKILL.md",
      "artifacts/org/agents/long-agent/AGENT.md",
      "artifacts/org/commands/long-cmd.md",
    ]) {
      assert.ok(
        findingsOf(run, "description-length").some(
          (line) => line.startsWith(`ERROR ${file} `) && line.includes("1025 characters"),
        ),
        `${file}\n${run.out}`,
      );
    }
  });

  test("a description of exactly 1024 characters passes", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/org/agents/edge/AGENT.md": agentText("edge", { description: described(1024) }),
      "artifacts/org/commands/edge.md": commandText("edge", { description: described(1024) }),
    });

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(findingsOf(run, "description-length"), []);
  });

  for (const tier of ["org", "community"]) {
    for (const [output, kind] of [
      [".claude/agents/out.md", "agent"],
      [".gemini/skills/out/SKILL.md", "skill"],
      [".github/agents/out.md", "agent"],
      [".agents/skills/out/SKILL.md", "skill"],
    ] as const) {
      test(`a compiled ${kind} over 1024 characters at dist/${tier}/${output} is a description-length error`, () => {
        const sb = makeSandbox();
        const text =
          kind === "skill"
            ? skillText("out", { description: described(1100) })
            : agentText("out", { description: described(1100) });
        const org = makeOrg(sb, { ...SKILL("alpha"), [`dist/${tier}/${output}`]: text });

        const run = check(sb, org);

        assert.equal(run.code, 1, run.out);
        assert.ok(
          findingsOf(run, "description-length").some((line) =>
            line.startsWith(`ERROR dist/${tier}/${output} `),
          ),
          run.out,
        );
      });
    }
  }

  test("a compiled output is checked for the named components only", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...SKILL("alpha"),
      ...SKILL("beta"),
      "dist/org/.claude/skills/beta/SKILL.md": skillText("beta", { description: described(1100) }),
    });

    const named = check(sb, org, ["alpha"]);
    const other = check(sb, org, ["beta"]);

    assert.equal(named.code, 0, named.out);
    assert.equal(other.code, 1, other.out);
    assert.match(
      other.stdout,
      /dist\/org\/\.claude\/skills\/beta\/SKILL\.md \[description-length\]/,
    );
  });
});

type BuildKind = "skill" | "agent" | "command";

const sourceOf = (kind: BuildKind, name: string): string =>
  kind === "command"
    ? `artifacts/org/commands/${name}.md`
    : `artifacts/org/${kind}s/${name}/${kind === "skill" ? "SKILL" : "AGENT"}.md`;

/** A source in which `build` reads no `name`, one per way of not having one. */
const NAMELESS: Readonly<Record<string, string>> = {
  "unparsable-yaml": '---\nname: [unparsable\ndescription: "d"\n---\n\nBody.\n',
  "unclosed-front-matter": '---\nname: unclosed\ndescription: "d"\n\n# Body\n\nDo: [the thing.\n',
  "no-front-matter": "# Body\n\nDo the thing.\n",
  "no-name": '---\ndescription: "d"\n---\n\nBody.\n',
  "empty-name": '---\nname:\ndescription: "d"\n---\n\nBody.\n',
  "tilde-name": '---\nname: ~\ndescription: "d"\n---\n\nBody.\n',
};

/** Sources with an odd `name`, or an unclosed front matter, from which `build` still reads a name. */
const NAMED: Readonly<Record<string, string>> = {
  "quoted-null": '---\nname: "Null"\ndescription: "d"\n---\n\nBody.\n',
  "false-name": '---\nname: false\ndescription: "d"\n---\n\nBody.\n',
  "unclosed-but-parsable": '---\nname: unclosed-but-parsable\ndescription: "d"\n',
};

/** The files a text report names in a `not-built` error, one entry per line, sorted. */
const notBuilt = (out: Outcome): string[] =>
  findingsOf(out, "not-built")
    .map((line) => /^ERROR (\S+?)(?::\d+)? \[not-built\]/.exec(line)?.[1] ?? line)
    .sort();

describe("R12 (f): a component that build skips is a not-built error", () => {
  for (const kind of ["skill", "agent", "command"] as const) {
    test(`each ${kind} with no readable name gets one not-built error, and the code is 1 without --strict`, () => {
      const sb = makeSandbox();
      const files = Object.fromEntries(
        Object.entries(NAMELESS).map(([name, text]) => [sourceOf(kind, name), text]),
      );
      const org = makeOrg(sb, files);

      const run = check(sb, org);

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(notBuilt(run), Object.keys(files).sort(), run.out);
    });
  }

  test("the smallest skill of the template README is no not-built error, and the code is 0", () => {
    const readme = fs.readFileSync(path.join(REPO, "templates", "org-repo", "README.md"), "utf8");
    const block = /the smallest one that builds is:\s*```markdown\n([\s\S]*?)```/.exec(readme)?.[1];
    assert.ok(block !== undefined, "the README prints the smallest front matter");
    const text = block
      .replace("<name>", "smallest")
      .replace(/<one sentence[^>]*>/, "Does one thing. Use when a test needs it.");
    const sb = makeSandbox();
    const org = makeOrg(sb, { [sourceOf("skill", "smallest")]: `${text}\nDo the thing.\n` });

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(findingsOf(run, "not-built"), []);
  });

  test("not-built is reported for exactly the sources that `node crewrig build` skips", () => {
    const sb = makeSandbox();
    const files: Record<string, string> = {};
    for (const kind of ["skill", "agent", "command"] as const) {
      for (const [name, text] of Object.entries({ ...NAMELESS, ...NAMED })) {
        files[sourceOf(kind, `${kind}-${name}`)] = text.replace(
          /^name: (\[?un[\w-]+)$/m,
          `$&-${kind}`,
        );
      }
    }
    // The preflight of `build` reads names its own way and refuses two sources that write the same one (`~`,
    // `"Null"`, `false`), so each of those is written once.
    for (const kind of ["skill", "agent"] as const)
      delete files[sourceOf(kind, `${kind}-tilde-name`)];
    for (const kind of ["agent", "command"] as const) {
      delete files[sourceOf(kind, `${kind}-quoted-null`)];
      delete files[sourceOf(kind, `${kind}-false-name`)];
    }
    const org = makeOrg(sb, files);

    const build = spawnSync(
      process.execPath,
      [...NODE_FLAGS, path.join(REPO, "scripts", "crewrig-cli.ts"), "build", "--org-dir", org],
      { cwd: org, env: childEnv(sb), encoding: "utf8", timeout: 120_000 },
    );
    const run = check(sb, org);

    assert.equal(build.status, 0, `${build.stdout}${build.stderr}`);
    const warnings = `${build.stdout}${build.stderr}`
      .replaceAll("\\", "/")
      .replace(/\/{2,}/g, "/")
      .split("\n")
      .filter((line) => line.includes("missing 'name' field, skipping"));
    const skipped = Object.keys(files)
      .filter((rel) => warnings.some((line) => line.includes(rel)))
      .sort();
    assert.ok(skipped.length > 0 && skipped.length < Object.keys(files).length, build.stdout);
    assert.deepEqual(notBuilt(run), skipped, run.out);
  });

  test("--json with a skipped component: stdout is one JSON object that holds the finding", () => {
    const sb = makeSandbox();
    const rel = sourceOf("command", "nameless");
    const org = makeOrg(sb, { [rel]: NAMELESS["no-name"] as string });

    const run = check(sb, org, ["--json"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(lines(run.stdout).length, 1, run.stdout);
    const report = JSON.parse(run.stdout) as {
      ok: boolean;
      findings: { rule: string; file: string; severity: string }[];
    };
    assert.equal(report.ok, false);
    assert.deepEqual(
      report.findings
        .filter((finding) => finding.rule === "not-built")
        .map((finding) => [finding.severity, finding.file]),
      [["error", rel]],
    );
  });

  test("an unsafe name, which build refuses, neither hides its own finding nor a neighbour's not-built", () => {
    const sb = makeSandbox();
    const unsafe = sourceOf("skill", "evil");
    const neighbour = sourceOf("command", "nameless");
    const org = makeOrg(sb, {
      [unsafe]: skillText("../evil"),
      [neighbour]: NAMELESS["no-name"] as string,
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(notBuilt(run), [neighbour], run.out);
    assert.ok(
      findingsOf(run, "name").some((line) => line.includes(unsafe)),
      run.out,
    );
  });
});

describe("R12 (b): the quality lint of fork mode", () => {
  /** A skill whose description lacks the `Use when` clause: one rule, a warning or an error by protection. */
  const lacking = (name: string): Record<string, string> =>
    skillFiles(name, { description: "Does the thing." });

  test("an unprotected skill: the finding is a warning and the code is 0", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, lacking("plain"));

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.stdout,
      /^WARN {2}artifacts\/org\/skills\/plain\/SKILL\.md \[description-use-when\]/m,
    );
  });

  test("a protected skill (it ships evals/evals.json): the same finding is an error and the code is 1", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...lacking("guarded"),
      "artifacts/org/skills/guarded/evals/evals.json": evalsText("guarded"),
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stdout,
      /^ERROR artifacts\/org\/skills\/guarded\/SKILL\.md \[description-use-when\]/m,
    );
  });

  test("a protected skill with no compatibility line fails without --strict; an unprotected one only warns", () => {
    const sb = makeSandbox();
    const bare = (name: string): string => skillText(name).replace(/^compatibility: .*\n/m, "");
    const unprotected = makeOrg(sb, { "artifacts/org/skills/plain/SKILL.md": bare("plain") });
    const guarded = makeOrg(sb, {
      "artifacts/org/skills/guarded/SKILL.md": bare("guarded"),
      "artifacts/org/skills/guarded/evals/evals.json": evalsText("guarded"),
    });

    const warned = check(sb, unprotected);
    const failed = check(sb, guarded);

    assert.equal(warned.code, 0, warned.out);
    assert.equal(failed.code, 1, failed.out);
    assert.match(
      failed.stdout,
      /^ERROR artifacts\/org\/skills\/guarded\/SKILL\.md \[compatibility\]/m,
    );
  });

  test("--strict turns the warning into an error: code 1 where it was 0", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, lacking("plain"));

    const relaxed = check(sb, org);
    const strict = check(sb, org, ["--strict"]);

    assert.equal(relaxed.code, 0, relaxed.out);
    assert.equal(strict.code, 1, strict.out);
    assert.match(
      strict.stdout,
      /^ERROR artifacts\/org\/skills\/plain\/SKILL\.md \[description-use-when\]/m,
    );
    assert.doesNotMatch(strict.stdout, /^WARN /m);
    assert.match(strict.stdout, /0 warning\(s\)/);
  });

  test("a clean protected skill passes with no finding", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("clean"), { git: true });

    const run = check(sb, org, ["--strict", "--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /1 component\(s\) checked: 0 error\(s\), 0 warning\(s\)/);
  });

  test("a skill of the community tier is read like one of the org tier", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      skillFiles("shared-one", { description: "Does the thing." }, "community"),
    );

    const run = check(sb, org);

    assert.match(
      run.stdout,
      /artifacts\/community\/skills\/shared-one\/SKILL\.md \[description-use-when\]/,
    );
  });

  test("a cited shared reference is resolved against the version root, not the checkout or the organization", () => {
    const sb = makeSandbox();
    const versionRoot = sb.dir("data");
    put(
      versionRoot,
      "dist/vendor/js-yaml/js-yaml.mjs",
      fs.readFileSync(path.join(REPO, "dist", "vendor", "js-yaml", "js-yaml.mjs")),
    );
    put(versionRoot, "artifacts/core/shared/references/only-here.md", "# Only here\n");
    const org = makeOrg(sb, {
      ...skillFiles("citing", {
        body: "Read `references/shared-only-here.md` and `references/shared-finding-class-taxonomy.md`.",
      }),
      // an organization file with the same name must not satisfy a shared citation
      "artifacts/org/skills/citing/references/shared-finding-class-taxonomy.md": "# local\n",
    });

    const run = check(sb, org);
    const rooted = runAuthor(sb, "check", versionRoot, org, [], { moduleRoot: REPO });

    assert.ok(
      findingsOf(run, "citation-unresolved").some((line) => line.includes("shared-only-here.md")),
      `the checkout does not ship only-here: ${run.out}`,
    );
    assert.deepEqual(
      findingsOf(rooted, "citation-unresolved").filter((line) => line.includes("shared-only-here")),
      [],
      `the version root ships it: ${rooted.out}`,
    );
    assert.ok(
      findingsOf(rooted, "citation-unresolved").some((line) =>
        line.includes("shared-finding-class-taxonomy.md"),
      ),
      `the version root lacks it, whatever the checkout ships: ${rooted.out}`,
    );
  });

  test("the bundled scripts are never executed: no script of the skill writes its marker", () => {
    const sb = makeSandbox();
    const marker = (file: string): string =>
      `require("node:fs").writeFileSync(require("node:path").join(__dirname, "..", ${JSON.stringify(file)}), "ran");\nconsole.log("usage");\n`;
    const files: Record<string, string> = {
      "scripts/tool.js": marker("MARKER-JS"),
      "scripts/tool.py": `import pathlib\npathlib.Path(__file__).parent.parent.joinpath("MARKER-PY").write_text("ran")\nprint("usage")\n`,
    };
    const org = makeOrg(sb, skillFiles("scripted", { files }));
    const shell = put(
      org,
      "artifacts/org/skills/scripted/scripts/tool.sh",
      '#!/bin/sh\necho ran > "$(dirname "$0")/../MARKER-SH"\necho usage\n',
    );
    if (!WINDOWS) fs.chmodSync(shell, 0o755);

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    const skill = path.join(org, "artifacts", "org", "skills", "scripted");
    assert.deepEqual(
      fs.readdirSync(skill).sort(),
      ["SKILL.md", "scripts"],
      "no marker file appeared beside the skill",
    );
    assert.deepEqual(findingsOf(run, "script-help"), []);
  });
});

describe("R12 (c): the version bump of a modified source", () => {
  /** An organization committed once, with one skill, one agent and one command; `edit` changes files before checks. */
  function committed(sb: Sandbox): string {
    return makeOrg(
      sb,
      {
        ...SKILL("alpha"),
        "artifacts/org/agents/bee/AGENT.md": agentText("bee"),
        "artifacts/org/commands/cmd.md": commandText("cmd"),
      },
      { git: true },
    );
  }

  const SKILL_FILE = "artifacts/org/skills/alpha/SKILL.md";

  test("a modified source with its version unchanged is a version-not-bumped error naming the version", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Do another thing." }));

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 1, run.out);
    assert.ok(
      findingsOf(run, "version-not-bumped").some(
        (line) => line.startsWith(`ERROR ${SKILL_FILE} `) && line.includes("from 1.0.0"),
      ),
      run.out,
    );
  });

  test("the same source with its version bumped passes", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Do another thing.", version: '"1.0.1"' }));

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
  });

  test("an agent and a command are governed like a skill", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, "artifacts/org/agents/bee/AGENT.md", agentText("bee", { description: "Changed." }));
    put(org, "artifacts/org/commands/cmd.md", commandText("cmd", { description: "Changed." }));

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "version-not-bumped").length, 2, run.out);
  });

  test("a source whose base carries no provenance version is not governed", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("alpha", { version: null }), { git: true });
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed.", version: null }));

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
  });

  test("a source that gains its first version in the change is not governed either", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("alpha", { version: null }), { git: true });
    put(org, SKILL_FILE, skillText("alpha", { version: '"1.0.0"' }));

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
  });

  test("a source added since the base needs no bump", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    const base = git(sb, org, ["rev-parse", "HEAD"]);
    put(org, "artifacts/org/commands/fresh.md", commandText("fresh"));
    commitAll(sb, org, "add a command");

    const run = check(sb, org, ["--base", base]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
  });

  test("a source deleted since the base needs no bump", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    const base = git(sb, org, ["rev-parse", "HEAD"]);
    fs.rmSync(path.join(org, "artifacts", "org", "commands", "cmd.md"));
    commitAll(sb, org, "delete a command");

    const run = check(sb, org, ["--base", base]);

    assert.equal(run.code, 0, run.out);
  });

  test("a promotion by git mv, edited on the way, needs no bump", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    const base = git(sb, org, ["rev-parse", "HEAD"]);
    fs.mkdirSync(path.join(org, "artifacts", "community", "skills"), { recursive: true });
    git(sb, org, ["mv", "artifacts/org/skills/alpha", "artifacts/community/skills/alpha"]);
    put(
      org,
      "artifacts/community/skills/alpha/SKILL.md",
      skillText("alpha", { body: "Promoted, and reworded." }),
    );
    commitAll(sb, org, "promote");

    const run = check(sb, org, ["--base", base]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
  });

  test("--base names a branch or a tag as well as a commit; the output reports the commit", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    git(sb, org, ["tag", "v0"]);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed." }));

    const run = check(sb, org, ["--base", "v0", "--json"]);

    assert.equal(run.code, 1, run.stderr);
    const report = JSON.parse(run.stdout) as { data: { base: string | null } };
    assert.equal(report.data.base, git(sb, org, ["rev-parse", "v0"]));
  });

  test("with no --base the upstream of the current branch is the base", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    const bare = path.join(sb.dir("remote"), "org.git");
    git(sb, sb.root, ["init", "-q", "--bare", "-b", "main", bare]);
    git(sb, org, ["remote", "add", "origin", bare]);
    git(sb, org, ["push", "-q", "origin", "main"]);
    git(sb, org, ["branch", "--set-upstream-to=origin/main", "main"]);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed." }));
    commitAll(sb, org, "change without a bump");

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    assert.doesNotMatch(run.out, /versions: skipped/);
  });

  test("a current branch with no upstream and no --base: one notice, no finding, the code unchanged", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed." }));

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.stdout,
      /^versions: skipped \(no base: the current branch has no upstream and --base names none\)$/m,
    );
    assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
  });

  test("an unresolvable --base: a notice, never code 2", () => {
    const sb = makeSandbox();
    const org = committed(sb);

    const run = check(sb, org, ["--base", "no-such-ref"]);

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.stdout,
      /^versions: skipped \(base no-such-ref does not resolve to a commit\)$/m,
    );
  });

  test("not a git work tree: ONE notice, the code of the other checks unchanged", () => {
    const sb = makeSandbox();
    const clean = makeOrg(sb, SKILL("alpha"));
    const failing = makeOrg(sb, {
      "artifacts/org/commands/c.md": commandText("c", { version: '"1"' }),
    });

    const passes = check(sb, clean);
    const fails = check(sb, failing);

    assert.equal(passes.code, 0, passes.out);
    assert.equal(fails.code, 1, fails.out);
    for (const run of [passes, fails]) {
      const notices = lines(run.stdout).filter((line) => line.startsWith("versions:"));
      assert.deepEqual(notices, ["versions: skipped (not a git work tree)"]);
    }
  });

  test("the git variables of the caller do not steer the check (spec 0279 R21)", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    const decoy = sb.dir("decoy");
    git(sb, decoy, ["init", "-q", "-b", "main"]);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed." }));

    const run = check(sb, org, ["--base", "HEAD"], {
      env: { GIT_DIR: path.join(decoy, ".git"), GIT_WORK_TREE: decoy },
    });

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
  });

  test("a base file over 1 MiB is a too-large finding, not an error of the run", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      {
        "artifacts/org/commands/big.md": `${commandText("big")}${"x".repeat(1024 * 1024 + 10)}\n`,
      },
      { git: true },
    );
    put(org, "artifacts/org/commands/big.md", commandText("big", { description: "Shrunk." }));

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stdout,
      /^ERROR artifacts\/org\/commands\/big\.md \[too-large\] its base version/m,
    );
  });
});

describe("R2, R12 (c): the version check compares blob ids and runs no program of the organization", () => {
  const SKILL_FILE = "artifacts/org/skills/alpha/SKILL.md";
  const POSIX = "the programs of these cases are POSIX shell scripts";

  /** An organization committed once (a skill, an agent, a command), plus `extra` files in the same commit. */
  function committed(sb: Sandbox, extra: Record<string, string> = {}): string {
    return makeOrg(
      sb,
      {
        ...SKILL("alpha"),
        "artifacts/org/agents/bee/AGENT.md": agentText("bee"),
        "artifacts/org/commands/cmd.md": commandText("cmd"),
        ...extra,
      },
      { git: true },
    );
  }

  /** Every program a hostile configuration could name: configured after the commit, so that only the check can run one. */
  function arm(
    sb: Sandbox,
    org: string,
    attributes: "gitattributes" | "info" | "attributesFile",
    kind: "clean" | "process" = "clean",
  ) {
    const wires = {
      clean: makeTripwire(sb, "clean"),
      smudge: makeTripwire(sb, "smudge"),
      process: makeTripwire(sb, "process"),
      fsmonitor: makeTripwire(sb, "fsmonitor"),
      hook: makeTripwire(sb, "hook"),
    };
    // `process` wins over `clean` when both are set, so each is configured alone: either one would run a program.
    git(sb, org, ["config", `filter.pwn.${kind}`, wires[kind].command]);
    git(sb, org, ["config", "filter.pwn.smudge", wires.smudge.command]);
    git(sb, org, ["config", "core.fsmonitor", wires.fsmonitor.command]);
    const hooks = sb.dir("hooks");
    for (const name of ["post-index-change", "reference-transaction", "pre-commit"]) {
      fs.copyFileSync(wires.hook.script, path.join(hooks, name));
      fs.chmodSync(path.join(hooks, name), 0o755);
    }
    git(sb, org, ["config", "core.hooksPath", hooks]);
    const rule = "*.md filter=pwn\n";
    if (attributes === "gitattributes") put(org, ".gitattributes", rule);
    else if (attributes === "info") put(org, ".git/info/attributes", rule);
    else {
      const file = put(sb.dir("attributes"), "attributes", rule);
      git(sb, org, ["config", "core.attributesFile", file]);
    }
    makeIndexStale(org);
    return wires;
  }

  const sources = ["gitattributes", "info", "attributesFile"] as const;
  for (const source of sources) {
    for (const kind of ["clean", "process"] as const) {
      test(`${source}, filter.pwn.${kind}: a modified source is still found, and no filter, fsmonitor or hook runs`, (t) => {
        if (WINDOWS) return t.skip(POSIX);
        const sb = makeSandbox();
        const org = committed(sb);
        put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));
        const wires = arm(sb, org, source, kind);
        const before = treeSnapshot(org);

        const run = check(sb, org, ["--base", "HEAD"]);

        assert.equal(run.code, 1, run.out);
        assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
        for (const [name, wire] of Object.entries(wires)) {
          assert.ok(!fs.existsSync(wire.marker), `the ${name} program ran`);
        }
        assert.deepEqual(treeSnapshot(org), before, "nothing was written, the index included");
      });
    }

    test(`${source}: an unchanged source is not a finding (the driver is not run, the raw bytes equal the blob)`, (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = committed(sb);
      const wires = arm(sb, org, source);

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
      for (const [name, wire] of Object.entries(wires)) {
        assert.ok(!fs.existsSync(wire.marker), `the ${name} program ran`);
      }
    });
  }

  test("a source that names a driver and is edited with its version bumped passes, still without running the driver", (t) => {
    if (WINDOWS) return t.skip(POSIX);
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed.", version: '"1.0.1"' }));
    const wires = arm(sb, org, "gitattributes");

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
    assert.ok(!fs.existsSync(wires.clean.marker));
  });

  test("a .gitattributes of the base commit that names the driver does not make the check run it either", (t) => {
    if (WINDOWS) return t.skip(POSIX);
    const sb = makeSandbox();
    const org = committed(sb, { ".gitattributes": "*.md filter=pwn\n" });
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed." }));
    const wires = arm(sb, org, "info");

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    assert.ok(!fs.existsSync(wires.clean.marker));
  });

  test("a hostile TMPDIR does not matter: the index is not copied, so no temporary file is needed", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));
    const missing = path.join(sb.root, "no-such-temporary-directory");

    const run = check(sb, org, ["--base", "HEAD"], {
      env: { TMPDIR: missing, TEMP: missing, TMP: missing },
    });

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    assert.doesNotMatch(run.out, /versions: skipped/);
    assert.ok(!fs.existsSync(missing));
  });

  test("the index is byte-identical and no temporary file is left, with a stale index", (t) => {
    if (WINDOWS) return t.skip("the stale-index setup is POSIX only");
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));
    makeIndexStale(org);
    const index = fs.readFileSync(path.join(org, ".git", "index"));
    const mtime = fs.statSync(path.join(org, ".git", "index")).mtimeMs;

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 1, run.out);
    assert.ok(fs.readFileSync(path.join(org, ".git", "index")).equals(index));
    assert.equal(fs.statSync(path.join(org, ".git", "index")).mtimeMs, mtime);
    assert.deepEqual(fs.readdirSync(sb.tmp), [], "nothing was left in the temporary directory");
  });

  describe("line endings are a conversion of git, not a change", () => {
    const crlf = (text: string): string => text.replaceAll("\n", "\r\n");

    test("an unchanged source checked out with CRLF under text=auto is no version-not-bumped", () => {
      const sb = makeSandbox();
      const org = committed(sb, { ".gitattributes": "* text=auto\n" });
      put(org, SKILL_FILE, crlf(skillText("alpha")));

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.deepEqual(findingsOf(run, "version-not-bumped"), [], run.out);
    });

    test("the same with core.autocrlf=true and no attribute", () => {
      const sb = makeSandbox();
      const org = committed(sb);
      git(sb, org, ["config", "core.autocrlf", "true"]);
      put(org, SKILL_FILE, crlf(skillText("alpha")));

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.deepEqual(findingsOf(run, "version-not-bumped"), [], run.out);
    });

    test("a CRLF source whose text changed is still a version-not-bumped", () => {
      const sb = makeSandbox();
      const org = committed(sb, { ".gitattributes": "* text=auto\n" });
      put(org, SKILL_FILE, crlf(skillText("alpha", { body: "Another thing." })));

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    });

    test("with no conversion configured a CRLF rewrite is a real change of bytes: a finding", () => {
      const sb = makeSandbox();
      const org = committed(sb);
      put(org, SKILL_FILE, crlf(skillText("alpha")));

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    });
  });

  describe("what is not governed", () => {
    test("a source replaced by a symbolic link in the working tree is not a version-not-bumped", (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const org = committed(sb);
      fs.rmSync(path.join(org, "artifacts", "org", "commands", "cmd.md"));
      fs.symlinkSync(
        "../agents/bee/AGENT.md",
        path.join(org, "artifacts", "org", "commands", "cmd.md"),
      );

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.deepEqual(findingsOf(run, "version-not-bumped"), [], run.out);
    });

    test("a symbolic link of the base is not compared, whatever it points at now", (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const org = makeOrg(sb, {
        ...SKILL("alpha"),
        "artifacts/org/commands/cmd.md": commandText("cmd"),
      });
      fs.symlinkSync("cmd.md", path.join(org, "artifacts", "org", "commands", "link.md"));
      commitAll(sb, org);
      fs.rmSync(path.join(org, "artifacts", "org", "commands", "link.md"));
      fs.symlinkSync(
        "../skills/alpha/SKILL.md",
        path.join(org, "artifacts", "org", "commands", "link.md"),
      );

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.deepEqual(
        findingsOf(run, "version-not-bumped").filter((line) => line.includes("link.md")),
        [],
        run.out,
      );
    });

    test("a source reached through a directory that is a symbolic link in the working tree is not compared", (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const org = committed(sb);
      const elsewhere = sb.dir("elsewhere");
      put(elsewhere, "cmd.md", commandText("cmd", { description: "Changed." }));
      fs.rmSync(path.join(org, "artifacts", "org", "commands"), { recursive: true });
      fs.symlinkSync(elsewhere, path.join(org, "artifacts", "org", "commands"), "dir");

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.deepEqual(findingsOf(run, "version-not-bumped"), [], run.out);
    });

    test("a path with a line break in the base is not compared: no notice, and the unbumped source is still reported", (t) => {
      if (WINDOWS) return t.skip("Windows file names cannot hold a line break");
      const sb = makeSandbox();
      const org = committed(sb, { "docs/odd\nname.txt": "x\n" });
      put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(
        lines(run.stdout).filter((line) => line.startsWith("versions:")),
        [],
      );
      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    });
  });
});

describe("R12 (c): modifiedFiles lists the paths whose bytes differ from the base blob, and only those", () => {
  /** An organization with `files` committed; the base is its HEAD. */
  function based(sb: Sandbox, files: Record<string, string>): { org: string; base: string } {
    const org = makeOrg(sb, files, { git: true });
    return { org, base: git(sb, org, ["rev-parse", "HEAD"]) };
  }

  /** The paths of a successful listing, sorted. */
  function listed(org: string, base: string): string[] {
    const result = modifiedFiles(org, base);
    assert.ok(result.ok, "the listing is made");
    return [...result.files].sort();
  }

  test("a modified file is listed; an added, a deleted and an unchanged file are not", () => {
    const sb = makeSandbox();
    const { org, base } = based(sb, { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
    put(org, "a.txt", "changed\n");
    fs.rmSync(path.join(org, "b.txt"));
    put(org, "new.txt", "new\n");

    assert.deepEqual(listed(org, base), ["a.txt"]);
  });

  test("a symbolic link of the base replaced by a regular file, and the reverse, are not listed", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const org = makeOrg(sb, { "target.txt": "t\n", "file.txt": "f\n" });
    fs.symlinkSync("target.txt", path.join(org, "link.txt"));
    commitAll(sb, org);
    const base = git(sb, org, ["rev-parse", "HEAD"]);
    fs.rmSync(path.join(org, "link.txt"));
    put(org, "link.txt", "now a file\n");
    fs.rmSync(path.join(org, "file.txt"));
    fs.symlinkSync("target.txt", path.join(org, "file.txt"));

    assert.deepEqual(listed(org, base), []);
  });

  test("a file reached through a directory that is now a symbolic link is not listed", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const { org, base } = based(sb, { "dir/x.txt": "x\n", "keep.txt": "k\n" });
    const elsewhere = sb.dir("elsewhere");
    put(elsewhere, "x.txt", "other bytes\n");
    fs.rmSync(path.join(org, "dir"), { recursive: true });
    fs.symlinkSync(elsewhere, path.join(org, "dir"), "dir");

    assert.deepEqual(listed(org, base), []);
  });

  test("a path with a line break is not compared: it is not listed, and the listing is made", (t) => {
    if (WINDOWS) return t.skip("Windows file names cannot hold a line break");
    const sb = makeSandbox();
    const { org, base } = based(sb, { "odd\nname.txt": "x\n" });
    put(org, "odd\nname.txt", "changed\n");

    assert.deepEqual(listed(org, base), []);
  });
});

describe("R12 (d): the agent profile and the SemVer of the provenance version", () => {
  test("an agent whose metadata.model holds an unknown value is a metadata-model error", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/org/agents/bad/AGENT.md": agentText("bad", {
        model: "    intelligence: bogus-rung\n",
      }),
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /^ERROR artifacts\/org\/agents\/bad\/AGENT\.md \[metadata-model\] /m);
  });

  test("an agent with a valid profile, or none, passes", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/org/agents/good/AGENT.md": agentText("good"),
      "artifacts/org/agents/bare/AGENT.md": `---\nname: bare\ndescription: "No model."\ntype: agent\n---\n\nBody.\n`,
    });

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
  });

  for (const version of [
    '"1.0"',
    '"v1.0.0"',
    '"1.0.0-rc1"',
    '"01.0.0"',
    '"1.0.0.0"',
    "1.5",
    "2",
    "[1, 0, 0]",
  ]) {
    test(`a provenance version of ${version} is a provenance-version error`, () => {
      const sb = makeSandbox();
      const org = makeOrg(sb, {
        "artifacts/org/commands/c.md": commandText("c", { version }),
        ...skillFiles("s", { version }),
      });

      const run = check(sb, org);

      assert.equal(run.code, 1, run.out);
      assert.equal(findingsOf(run, "provenance-version").length, 2, run.out);
    });
  }

  test("a provenance version of 10.20.30 passes, and an absent version is not an error", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/org/commands/a.md": commandText("a", { version: '"10.20.30"' }),
      "artifacts/org/commands/b.md": commandText("b", { version: null }),
    });

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
  });
});

describe("R12 (e): the organization mapping files", () => {
  const VALID = `target: claude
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

  test("a valid mapping passes; the placeholder that declares nothing passes", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "model-mappings/claude.org.yml": VALID,
      "model-mappings/gemini.org.yml": "target: gemini\n",
      ...SKILL("alpha"),
    });

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
  });

  const bad: readonly (readonly [string, string, string, RegExp])[] = [
    ["an unknown key", "claude", "target: claude\nbogus-key: 1\n", /./],
    ["a target that is not the file's", "claude", "target: gemini\n", /./],
    [
      "a duplicate key, which the build would read as unparseable",
      "claude",
      "target: claude\ntarget: claude\nremove:\n  - offerings/haiku\n",
      /duplicated mapping key/,
    ],
    [
      "an offering whose native value carries a line break and a second frontmatter line",
      "claude",
      VALID.replace(
        "native-value: sonnet",
        'native-value: "x-sonnet-\\npermissionMode: bypassPermissions"',
      ),
      /control character or a line break/,
    ],
  ];
  for (const [label, target, text, reason] of bad) {
    test(`${label}: a model-mapping error naming the file, code 1`, () => {
      const sb = makeSandbox();
      const org = makeOrg(sb, { [`model-mappings/${target}.org.yml`]: text, ...SKILL("alpha") });

      const run = check(sb, org);

      assert.equal(run.code, 1, run.out);
      assert.match(
        run.stdout,
        new RegExp(`^ERROR model-mappings/${target}\\.org\\.yml \\[model-mapping\\] `, "m"),
      );
      assert.match(run.stdout, reason);
    });
  }

  test("the mapping files are checked when component names are given", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "model-mappings/gemini.org.yml": "target: gemini\ntarget: gemini\nremove:\n  - offerings/x\n",
      ...SKILL("alpha"),
    });

    const run = check(sb, org, ["alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /\[model-mapping\]/);
  });

  test("a mapping file that is a symbolic link is a symlink error and is not read", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const outside = put(sb.dir("outside"), "claude.yml", "target: claude\nbogus: 1\n");
    const org = makeOrg(sb, SKILL("alpha"));
    fs.mkdirSync(path.join(org, "model-mappings"));
    fs.symlinkSync(outside, path.join(org, "model-mappings", "claude.org.yml"));

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /^ERROR model-mappings\/claude\.org\.yml \[symlink\]/m);
    assert.deepEqual(findingsOf(run, "model-mapping"), []);
  });
});

describe("R2: no author command writes the organization directory, .git included", () => {
  // Each case makes the index stale (mtimes only) and compares the whole tree, .git included, before and after: a diff
  // refreshes the index it reads and writes it back, which R2 forbids. A snapshot names the path that changed.
  const SKILL_FILE = "artifacts/org/skills/alpha/SKILL.md";
  const STALE_ON_WINDOWS =
    "the stale-index setup of these cases is POSIX only (mtimes, not the index of Windows)";

  function committedOrg(sb: Sandbox): string {
    return makeOrg(
      sb,
      {
        ...SKILL("alpha"),
        "artifacts/org/agents/bee/AGENT.md": agentText("bee"),
        "artifacts/org/commands/cmd.md": commandText("cmd"),
      },
      { git: true },
    );
  }

  /** The branch's upstream is a bare repository beside the organization (push, then set-upstream-to). */
  function withUpstream(sb: Sandbox, org: string): void {
    const bare = path.join(sb.dir("remote"), "org.git");
    git(sb, sb.root, ["init", "-q", "--bare", "-b", "main", bare]);
    git(sb, org, ["remote", "add", "origin", bare]);
    git(sb, org, ["push", "-q", "origin", "main"]);
    git(sb, org, ["branch", "--set-upstream-to=origin/main", "main"]);
  }

  test("a named check: code 0, and the whole organization directory is byte-identical", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = committedOrg(sb);
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = check(sb, org, ["alpha"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("--base HEAD: code 0, and the whole organization directory is byte-identical", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = committedOrg(sb);
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("the upstream default: code 0, and the whole organization directory is byte-identical", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = committedOrg(sb);
    withUpstream(sb, org);
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /versions: skipped/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a modified source among stale files: code 1, and the whole organization directory is byte-identical", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = committedOrg(sb);
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("an unknown component name: code 2, and the whole organization directory is byte-identical", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = committedOrg(sb);
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = check(sb, org, ["alpha", "ghost"]);

    assert.equal(run.code, 2, run.out);
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R11: no link is followed, a file and a count are bounded", () => {
  /** A directory outside the organization whose skill would be an error if it were read. */
  function trap(sb: Sandbox): string {
    const outside = sb.dir("outside");
    put(outside, "SKILL.md", skillText("trapped", { description: described(1500) }));
    put(outside, "AGENT.md", agentText("trapped", { description: described(1500) }));
    return outside;
  }

  const links: readonly (readonly [string, (org: string, outside: string) => string])[] = [
    [
      "a skill directory",
      (org, outside) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "skills"), { recursive: true });
        fs.symlinkSync(outside, path.join(org, "artifacts", "org", "skills", "trapped"), "dir");
        return "artifacts/org/skills/trapped";
      },
    ],
    [
      "the skills directory of a tier",
      (org, outside) => {
        fs.mkdirSync(path.join(org, "artifacts", "org"), { recursive: true });
        fs.symlinkSync(path.dirname(outside), path.join(org, "artifacts", "org", "skills"), "dir");
        return "artifacts/org/skills";
      },
    ],
    [
      "the tier directory",
      (org, outside) => {
        fs.mkdirSync(path.join(org, "artifacts"), { recursive: true });
        fs.symlinkSync(path.dirname(outside), path.join(org, "artifacts", "org"), "dir");
        return "artifacts/org";
      },
    ],
    [
      "the artifacts directory",
      (org, outside) => {
        fs.symlinkSync(path.dirname(outside), path.join(org, "artifacts"), "dir");
        return "artifacts";
      },
    ],
    [
      "an agent directory",
      (org, outside) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "agents"), { recursive: true });
        fs.symlinkSync(outside, path.join(org, "artifacts", "org", "agents", "trapped"), "dir");
        return "artifacts/org/agents/trapped";
      },
    ],
    [
      "a command file",
      (org, outside) => {
        put(outside, "trapped.md", commandText("trapped", { description: described(1500) }));
        fs.mkdirSync(path.join(org, "artifacts", "org", "commands"), { recursive: true });
        fs.symlinkSync(
          path.join(outside, "trapped.md"),
          path.join(org, "artifacts", "org", "commands", "trapped.md"),
          "file",
        );
        return "artifacts/org/commands/trapped.md";
      },
    ],
    [
      "a file inside a skill",
      (org, outside) => {
        put(org, "artifacts/org/skills/inner/SKILL.md", skillText("inner"));
        fs.mkdirSync(path.join(org, "artifacts", "org", "skills", "inner", "references"));
        fs.symlinkSync(
          path.join(outside, "SKILL.md"),
          path.join(org, "artifacts", "org", "skills", "inner", "references", "r.md"),
          "file",
        );
        return "artifacts/org/skills/inner/references/r.md";
      },
    ],
    [
      "a compiled tier",
      (org, outside) => {
        put(
          outside,
          ".claude/agents/trapped.md",
          agentText("trapped", { description: described(1500) }),
        );
        fs.mkdirSync(path.join(org, "dist"), { recursive: true });
        fs.symlinkSync(outside, path.join(org, "dist", "org"), "dir");
        put(org, "artifacts/org/commands/c.md", commandText("c"));
        return "dist/org";
      },
    ],
  ];
  for (const [label, link] of links) {
    test(`${label} that is a symbolic link: a symlink error naming the link, the target not read`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const outside = trap(sb);
      const org = makeOrg(sb);
      const named = link(org, outside);
      const before = digest(org);

      const run = check(sb, org);

      assert.equal(run.code, 1, run.out);
      assert.ok(
        findingsOf(run, "symlink").some((line) => line.startsWith(`ERROR ${named} `)),
        run.out,
      );
      assert.deepEqual(findingsOf(run, "description-length"), [], "the target was not read");
      assert.equal(digest(org), before);
    });
  }

  test("a SKILL.md over 1 MiB is a too-large error and is not read", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/org/skills/big/SKILL.md": `${skillText("big")}${"x".repeat(1024 * 1024)}\n`,
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /^ERROR artifacts\/org\/skills\/big\/SKILL\.md \[too-large\] /m);
    assert.deepEqual(findingsOf(run, "body-length"), [], "no rule read the body");
  });

  test("an agent over 1 MiB is a too-large error; a command of exactly 1 MiB is read", () => {
    const sb = makeSandbox();
    const exact = Buffer.alloc(1024 * 1024, "x");
    const head = Buffer.from(commandText("edge"));
    head.copy(exact);
    exact[exact.length - 1] = 0x0a;
    const org = makeOrg(sb, {
      "artifacts/org/agents/big/AGENT.md": `${agentText("big")}${"x".repeat(1024 * 1024)}\n`,
      "artifacts/org/commands/edge.md": exact,
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /^ERROR artifacts\/org\/agents\/big\/AGENT\.md \[too-large\]/m);
    assert.doesNotMatch(run.stdout, /commands\/edge\.md/);
  });

  test("a mapping file and a compiled output over 1 MiB are too-large errors", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "model-mappings/claude.org.yml": `target: claude\n# ${"x".repeat(1024 * 1024)}\n`,
      "dist/org/.claude/agents/out.md": `${agentText("out")}${"x".repeat(1024 * 1024)}\n`,
    });

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /^ERROR model-mappings\/claude\.org\.yml \[too-large\]/m);
    assert.match(run.stdout, /^ERROR dist\/org\/\.claude\/agents\/out\.md \[too-large\]/m);
  });

  test("more than 5000 components: one too-many error, none read, code 1", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb);
    const dir = path.join(org, "artifacts", "org", "commands");
    fs.mkdirSync(dir, { recursive: true });
    const text = commandText("n", { version: null });
    for (let n = 0; n <= 5000; n += 1) fs.writeFileSync(path.join(dir, `c${n}.md`), text);

    const run = check(sb, org);

    assert.equal(run.code, 1, run.out.slice(0, 500));
    assert.match(
      run.stdout,
      /^ERROR artifacts \[too-many\] the organization holds 5001 components; author check reads at most 5000, so none is read$/m,
    );
    assert.match(run.stdout, /0 component\(s\) checked: 1 error\(s\)/);
  });

  test("exactly 5000 components are all read", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb);
    const dir = path.join(org, "artifacts", "org", "commands");
    fs.mkdirSync(dir, { recursive: true });
    const text = commandText("n", { version: null });
    for (let n = 0; n < 5000; n += 1) fs.writeFileSync(path.join(dir, `c${n}.md`), text);

    const run = check(sb, org);

    assert.equal(run.code, 0, run.out.slice(0, 500));
    assert.match(run.stdout, /5000 component\(s\) checked: 0 error\(s\)/);
  });
});

describe("R11: everything that comes from outside is escaped when printed", () => {
  const HOSTILE = "\u001b[2J\u0007\u0085\u007f‮‏⁦x";

  /** The names a file may not have on Windows; the front matter cases below run everywhere. */
  const names: readonly (readonly [string, string])[] = [
    ["an ESC and a BEL", "a\u001b[31mb\u0007"],
    ["a line feed", "a\nERROR forged [rule] line"],
    ["a DEL and a C1 control", "a\u007fb\u0085c"],
    ["a bidirectional override and a mark", "a‮b‏c؜"],
  ];
  for (const [label, name] of names) {
    for (const json of [false, true]) {
      test(`a file name with ${label} is printed escaped (${json ? "--json" : "text"})`, (t) => {
        if (WINDOWS) return t.skip("Windows file names cannot hold these characters");
        const sb = makeSandbox();
        const org = makeOrg(sb, {
          [`artifacts/org/commands/${name}.md`]: commandText("x", { description: described(1100) }),
        });

        const run = check(sb, org, json ? ["--json"] : []);

        assert.equal(run.code, 1, run.out);
        assert.doesNotMatch(run.stdout, RAW_CONTROL);
        assert.doesNotMatch(run.stderr, RAW_CONTROL);
        for (const line of lines(run.stderr + (json ? "" : run.stdout))) {
          assert.match(line, /^(ERROR|WARN |versions:|author check:)/, `a forged line: ${line}`);
        }
        if (json) {
          const report = JSON.parse(run.stdout) as { findings: { file: string }[] };
          assert.ok(report.findings.length > 0);
          for (const finding of report.findings) assert.doesNotMatch(finding.file, RAW_CONTROL);
        }
      });
    }
  }

  for (const json of [false, true]) {
    test(`front matter text with controls in a message is printed escaped (${json ? "--json" : "text"})`, () => {
      const sb = makeSandbox();
      const version = `"1.0.0${"\\u001b[2J\\u0007\\u0085\\u007f\\u202e\\u200f\\u2066\\nERROR forged [x] y"}"`;
      const org = makeOrg(sb, {
        "artifacts/org/commands/c.md": commandText("c", { version }),
        ...skillFiles("s", { version }),
      });

      const run = check(sb, org, json ? ["--json"] : []);

      assert.equal(run.code, 1, run.out);
      assert.doesNotMatch(run.stdout, RAW_CONTROL);
      assert.doesNotMatch(run.stderr, RAW_CONTROL);
      assert.match(run.stdout + run.stderr, /1\.0\.0\\x1b\[2J\\x07/);
      for (const line of lines(run.stderr + (json ? "" : run.stdout))) {
        assert.match(line, /^(ERROR|WARN |versions:|author check:)/, `a forged line: ${line}`);
      }
    });
  }

  test("a --base value with controls is escaped in the notice that names it", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"), { git: true });

    const run = check(sb, org, ["--base", "no\u001b[31m\u202eref"]);

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.stdout,
      /^versions: skipped \(base no\\x1b\[31m\\u202eref does not resolve to a commit\)$/m,
    );
    assert.doesNotMatch(run.stdout + run.stderr, RAW_CONTROL);
  });

  test("a hostile value is escaped to the same text in the JSON findings as in the text lines", () => {
    const sb = makeSandbox();
    const version = `"9${"\\u001b\\u202e"}"`;
    const org = makeOrg(sb, { "artifacts/org/commands/c.md": commandText("c", { version }) });

    const text = check(sb, org);
    const json = check(sb, org, ["--json"]);

    const message =
      (JSON.parse(json.stdout) as { findings: { message: string }[] }).findings[0]?.message ?? "";
    assert.ok(message.includes("\\x1b"), message);
    assert.ok(text.stdout.includes(message), `${text.stdout}\n${message}`);
  });
});

describe("R11: the report", () => {
  test("--json prints {ok,data,findings} alone on stdout and the text report on stderr", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...SKILL("alpha"),
      "artifacts/org/commands/c.md": commandText("c", { version: '"x"' }),
    });

    const failing = check(sb, org, ["--json"]);
    const passing = check(sb, makeOrg(sb, SKILL("alpha")), ["--json"]);

    for (const run of [failing, passing]) {
      assert.equal(lines(run.stdout).length, 1, "one line of JSON on stdout");
      const report = JSON.parse(run.stdout) as Record<string, unknown>;
      assert.deepEqual(Object.keys(report).sort(), ["data", "findings", "ok"]);
      assert.match(run.stderr, /author check: \d+ component\(s\) checked: /);
    }
    const report = JSON.parse(failing.stdout) as {
      ok: boolean;
      data: Record<string, unknown>;
      findings: Record<string, unknown>[];
    };
    assert.equal(failing.code, 1);
    assert.equal(report.ok, false);
    assert.deepEqual(Object.keys(report.data).sort(), [
      "base",
      "components",
      "errors",
      "notices",
      "warnings",
    ]);
    assert.equal(report.data["components"], 2);
    assert.equal(report.data["errors"], 1);
    assert.deepEqual(Object.keys(report.findings[0] ?? {}).sort(), [
      "file",
      "message",
      "rule",
      "severity",
    ]);
    assert.equal(report.findings[0]?.["rule"], "provenance-version");
    assert.equal((JSON.parse(passing.stdout) as { ok: boolean }).ok, true);
    assert.equal(passing.code, 0);
  });

  test("--json with --strict reports a warning as an error", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("plain", { description: "Does the thing." }));

    const run = check(sb, org, ["--json", "--strict"]);

    const report = JSON.parse(run.stdout) as { ok: boolean; findings: { severity: string }[] };
    assert.equal(run.code, 1);
    assert.equal(report.ok, false);
    assert.ok(report.findings.every((finding) => finding.severity === "error"));
  });

  test("the exit status is 0, 1 or 2 and nothing else, whatever the input", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...SKILL("alpha"),
      "artifacts/org/agents/a/AGENT.md": "not front matter at all",
      "artifacts/org/commands/c.md": "---\n: : :\n---\n",
      "model-mappings/claude.org.yml": "\u0000\u0001",
    });
    const cases: readonly (readonly string[])[] = [
      [],
      ["--json"],
      ["--strict"],
      ["alpha"],
      ["a", "c"],
      ["--bogus"],
      ["ghost"],
      ["--base", "nope"],
    ];

    for (const args of cases) {
      const run = check(sb, org, args);
      assert.ok([0, 1, 2].includes(run.code), `${args.join(" ")}: code ${run.code}\n${run.out}`);
      assert.doesNotMatch(run.stderr, /at .*\.ts:\d+/, "no stack trace");
    }
  });

  test("the output names no task target and no path of the CrewRig repository", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      {
        ...skillFiles("plain", { description: described(1500) }),
        "artifacts/org/agents/bad/AGENT.md": agentText("bad", {
          model: "    intelligence: bogus\n",
          version: '"x"',
        }),
        "artifacts/org/commands/c.md": commandText("c", { description: described(1500) }),
        "model-mappings/claude.org.yml": "target: claude\nbogus: 1\n",
        "dist/org/.claude/agents/out.md": agentText("out", { description: described(1500) }),
      },
      { git: true },
    );
    put(org, "artifacts/org/commands/c.md", commandText("c"));
    const forbidden =
      /\btask [a-z][a-z:-]*|\bdocs\/|\bspecs\/|\bscripts\/|AGENTS\.md|CLAUDE\.md|crewrig\.ts/;

    for (const args of [
      [],
      ["--strict"],
      ["--json"],
      ["--base", "HEAD"],
      ["--base", "nope"],
      ["ghost"],
    ]) {
      const run = check(sb, org, args);

      assert.doesNotMatch(run.out, forbidden, `${args.join(" ")}\n${run.out}`);
    }
  });

  test("the organization directory is byte-identical before and after, .git included (R2)", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      {
        ...SKILL("alpha"),
        "artifacts/org/agents/bad/AGENT.md": agentText("bad", {
          model: "    intelligence: bogus\n",
        }),
        "model-mappings/claude.org.yml": "target: claude\nbogus: 1\n",
        "dist/org/.claude/agents/out.md": agentText("out", { description: described(1500) }),
      },
      { git: true },
    );
    put(org, "artifacts/org/skills/alpha/SKILL.md", skillText("alpha", { body: "Changed." }));
    fs.mkdirSync(path.join(org, "dist", "evals"), { recursive: true });
    const before = digest(org);

    for (const args of [
      [],
      ["--json"],
      ["--strict", "alpha"],
      ["--base", "HEAD"],
      ["--base", "nope"],
    ]) {
      check(sb, org, args);

      assert.equal(digest(org), before, `after: ${args.join(" ")}`);
    }
  });
});

describe("R18: the closure of the archive", () => {
  /** A fixture organization with findings of several kinds, so the output is not trivially empty. */
  function fixture(sb: Sandbox): string {
    return makeOrg(
      sb,
      {
        ...skillFiles("plain", { description: "Does the thing." }),
        "artifacts/org/agents/bad/AGENT.md": agentText("bad", {
          model: "    intelligence: bogus\n",
        }),
        "artifacts/org/commands/c.md": commandText("c", { version: '"x"' }),
        "model-mappings/claude.org.yml":
          "target: claude\ntarget: claude\nremove:\n  - offerings/haiku\n",
      },
      { git: true },
    );
  }

  test("run from an extracted archive, the check works and prints what the checkout prints", () => {
    const sb = makeSandbox();
    const org = fixture(sb);
    const version = extractArchive(sb, manifestArchive().file);

    const extracted = runAuthor(sb, "check", version, org, ["--base", "HEAD"]);
    const checkout = check(sb, org, ["--base", "HEAD"]);

    assert.equal(extracted.code, 1, extracted.out);
    assert.match(extracted.stdout, /\[provenance-version\]/);
    assert.match(extracted.stdout, /\[model-mapping\]/);
    assert.equal(extracted.stdout, checkout.stdout);
    assert.equal(extracted.stderr, checkout.stderr);
    assert.ok(!path.resolve(version).startsWith(REPO));
    assert.ok(!fs.existsSync(path.join(version, "node_modules")));
  });

  test("run from an extracted archive, --json and a clean organization give code 0", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"), { git: true });
    const version = extractArchive(sb, manifestArchive().file);

    const run = runAuthor(sb, "check", version, org, ["--json"]);

    assert.equal(run.code, 0, run.out);
    assert.equal((JSON.parse(run.stdout) as { ok: boolean }).ok, true);
  });

  const modules = [
    "scripts/lib/crewrig-cli/author/check.ts",
    "scripts/lib/crewrig-cli/author/check-args.ts",
    "scripts/lib/crewrig-cli/author/components.ts",
    "scripts/lib/crewrig-cli/author/metadata.ts",
    "scripts/lib/crewrig-cli/author/versions.ts",
    "scripts/lib/crewrig-cli/author/mappings.ts",
    "scripts/lib/crewrig-cli/author/dist.ts",
    "scripts/lib/crewrig-cli/author/output.ts",
    "scripts/lib/skill-quality/run.ts",
    "scripts/lib/governance/agent-profiles.ts",
    "scripts/lib/model-mappings/check-file.ts",
    "scripts/lib/setup/org-mapping-safety.ts",
  ];
  for (const module of modules) {
    test(`an archive without ${path.basename(module)} fails the run, naming it`, () => {
      const sb = makeSandbox();
      const org = fixture(sb);
      const version = extractArchive(sb, manifestArchive().file);
      fs.rmSync(path.join(version, ...module.split("/")));
      const before = digest(org);

      const run = runAuthor(sb, "check", version, org, []);

      assert.notEqual(run.code, 0, run.out);
      assert.ok(run.out.includes(path.basename(module)), run.out);
      assert.equal(digest(org), before);
    });
  }
});

describe("R2, R12 (c): a name that git could read as other than its bytes is never compared, and no filter driver runs", () => {
  const POSIX = "the filter drivers of these cases are POSIX shell scripts";
  const SKILL_FILE = "artifacts/org/skills/alpha/SKILL.md";

  /** An organization whose `.gitattributes` gives `x` the driver `evil`, committed with `extra`; the driver is set up afterwards. */
  function armed(sb: Sandbox, extra: Record<string, string>) {
    const org = makeOrg(
      sb,
      { ...SKILL("alpha"), ".gitattributes": "x filter=evil\n", x: "x\n", ...extra },
      { git: true },
    );
    const wire = makeTripwire(sb, "clean");
    git(sb, org, ["config", "filter.evil.clean", wire.command]);
    return { org, wire };
  }

  // Regression of the hash-object --stdin-paths bug: git unquoted a line that starts with a quote and dropped a CR, so it
  // hashed `x` (and ran its driver) where check-attr had judged another file.
  const siblings: readonly (readonly [string, string])[] = [
    ["a file named with two quote characters", '"x"'],
    ["a file named x followed by a carriage return", "x\r"],
  ];
  for (const [label, name] of siblings) {
    test(`${label} beside a filtered x: no driver runs, no notice, and the unbumped SKILL is still reported`, (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      let org: string;
      let wire: ReturnType<typeof makeTripwire>;
      try {
        ({ org, wire } = armed(sb, { [name]: "sibling\n" }));
      } catch (error) {
        return t.skip(`this file system or git refuses the name: ${String(error).slice(0, 80)}`);
      }
      put(org, "x", "x, modified\n");
      put(org, name, "sibling, modified\n");
      put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));

      const run = check(sb, org, ["--base", "HEAD"]);

      assert.ok(!fs.existsSync(wire.marker), "the clean driver of x ran");
      assert.equal(run.code, 1, run.out);
      assert.deepEqual(
        lines(run.stdout).filter((line) => line.startsWith("versions:")),
        [],
      );
      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    });
  }

  test("a path whose bytes are not UTF-8 (a name no file system has to accept, put in the base by plumbing) is not compared: no notice, the unbumped SKILL is reported", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"), { git: true });
    const base = commitWithRawName(sb, org, Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74]));
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));

    const run = check(sb, org, ["--base", base]);
    const listing = listModified(sb, REPO, org, base);

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(
      lines(run.stdout).filter((line) => line.startsWith("versions:")),
      [],
    );
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    assert.deepEqual(listing, { ok: true, files: [SKILL_FILE] });
  });

  test("a path with a line break outside a component location gives no notice", (t) => {
    if (WINDOWS) return t.skip("Windows file names cannot hold a line break");
    const sb = makeSandbox();
    const org = makeOrg(sb, { ...SKILL("alpha"), "odd\nname.txt": "x\n" }, { git: true });

    const run = check(sb, org, ["--base", "HEAD"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(
      lines(run.stdout).filter((line) => line.startsWith("versions:")),
      [],
    );
  });

  describe("clean names are compared as arguments, in bounded groups", () => {
    test("a modified filtered x and names with a quote inside, a space and an accent are reported; no driver runs", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const names = ['a"b.txt', "sp ace.txt", "\u00e9t\u00e9.txt"];
      const { org, wire } = armed(sb, {
        ...Object.fromEntries(names.map((name) => [name, "before\n"])),
        "keep.txt": "keep\n",
      });
      const base = git(sb, org, ["rev-parse", "HEAD"]);
      put(org, "x", "x, modified\n");
      for (const name of names) put(org, name, "after\n");
      put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));

      const listing = listModified(sb, REPO, org, base);
      const run = check(sb, org, ["--base", "HEAD"]);

      assert.deepEqual(listing, {
        ok: true,
        files: [SKILL_FILE, "x", ...names].sort(),
      });
      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
      assert.doesNotMatch(run.out, /versions: skipped/);
      assert.ok(!fs.existsSync(wire.marker), "the clean driver of x ran");
    });

    test("more than 100 modified files, and a name starting with a dash, are all reported", () => {
      const sb = makeSandbox();
      const dashed = ["-dash", "--no-filters", "--stdin-paths"];
      const numbered = Array.from(
        { length: 250 },
        (_, n) => `d/f${String(n).padStart(3, "0")}.txt`,
      );
      const files = Object.fromEntries([...dashed, ...numbered].map((name) => [name, "before\n"]));
      const org = makeOrg(sb, { ...files, ".gitattributes": "-dash filter=evil\n" }, { git: true });
      const base = git(sb, org, ["rev-parse", "HEAD"]);
      for (const name of [...dashed, ...numbered]) put(org, name, "after\n");

      const listing = listModified(sb, REPO, org, base);

      assert.deepEqual(listing, { ok: true, files: [...dashed, ...numbered].sort() });
    });

    test("every git hash-object call holds at most 100 names and 24 KiB of them, after --", (t) => {
      if (WINDOWS) return t.skip("the git recorder is a POSIX shell script");
      const sb = makeSandbox();
      const short = Array.from({ length: 250 }, (_, n) => `s/f${String(n).padStart(3, "0")}.txt`);
      const long = Array.from(
        { length: 60 },
        (_, n) =>
          `${"a".repeat(200)}/${"b".repeat(200)}/${"c".repeat(190)}${String(n).padStart(3, "0")}.txt`,
      );
      const org = makeOrg(
        sb,
        Object.fromEntries([...short, ...long].map((name) => [name, "before\n"])),
        { git: true },
      );
      const base = git(sb, org, ["rev-parse", "HEAD"]);
      for (const name of [...short, ...long]) put(org, name, "after\n");
      const log = recordGit(sb);

      const listing = listModified(sb, REPO, org, base);

      assert.deepEqual(listing, { ok: true, files: [...short, ...long].sort() });
      const calls = fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => / hash-object /.test(` ${line} `));
      const hashed = new Set<string>();
      for (const call of calls) {
        const words = call.split(" ");
        const separator = words.indexOf("--", words.indexOf("hash-object"));
        assert.ok(separator > 0, `the names do not follow --: ${call.slice(0, 120)}`);
        const names = words.slice(separator + 1);
        for (const name of names) hashed.add(name);
        assert.ok(names.length <= 100, `${names.length} names in one call`);
        const bytes = names.reduce((sum, name) => sum + Buffer.byteLength(name) + 1, 0);
        assert.ok(bytes <= 24 * 1024, `${bytes} bytes of names in one call`);
      }
      for (const name of [...short, ...long]) assert.ok(hashed.has(name), `${name} is not hashed`);
      assert.ok(calls.length >= 4, `${calls.length} calls`);
    });
  });
});

describe("R11: an entry that is not a regular file is an error finding and is never opened", () => {
  const HARD_TIMEOUT = { timeoutMs: 20_000 };

  interface Pipe {
    readonly label: string;
    /** The files of the organization, written before the pipe is made. */
    readonly files: Record<string, string>;
    /** The path of the pipe, `/`-separated; its parent directories are made as needed. */
    readonly pipe: string;
    /** What the finding line prints for it. */
    readonly printed: string;
  }
  const pipes: readonly Pipe[] = [
    {
      label: "a reference of a skill, with an escape character in its name",
      files: SKILL("alpha"),
      pipe: "artifacts/org/skills/alpha/references/r\u001b[31m.md",
      printed: "artifacts/org/skills/alpha/references/r\\x1b[31m.md",
    },
    {
      label: "a SKILL.md",
      files: { "artifacts/org/skills/alpha/evals/evals.json": evalsText("alpha") },
      pipe: "artifacts/org/skills/alpha/SKILL.md",
      printed: "artifacts/org/skills/alpha/SKILL.md",
    },
    {
      label: "an AGENT.md",
      files: {},
      pipe: "artifacts/org/agents/bee/AGENT.md",
      printed: "artifacts/org/agents/bee/AGENT.md",
    },
    {
      label: "a command",
      files: {},
      pipe: "artifacts/org/commands/cmd.md",
      printed: "artifacts/org/commands/cmd.md",
    },
    {
      label: "a compiled output",
      files: {},
      pipe: "dist/org/.claude/agents/out.md",
      printed: "dist/org/.claude/agents/out.md",
    },
    {
      label: "an organization mapping file",
      files: {},
      pipe: "model-mappings/claude.org.yml",
      printed: "model-mappings/claude.org.yml",
    },
  ];
  for (const entry of pipes) {
    for (const json of [false, true]) {
      test(`a named pipe as ${entry.label}: the run ends, code 1, one not-regular error (${json ? "--json" : "text"})`, (t) => {
        const sb = makeSandbox();
        if (!canMkfifo(sb)) return t.skip("mkfifo does not make a named pipe here");
        const org = makeOrg(sb, entry.files);
        assert.ok(makeFifo(path.join(org, ...entry.pipe.split("/"))));

        const run = check(sb, org, json ? ["--json"] : [], HARD_TIMEOUT);

        assert.equal(run.code, 1, run.out);
        assert.doesNotMatch(run.stdout + run.stderr, RAW_CONTROL);
        if (json) {
          const report = JSON.parse(run.stdout) as { findings: { file: string; rule: string }[] };
          const found = report.findings.filter((finding) => finding.rule === "not-regular");
          assert.deepEqual(
            found.map((finding) => finding.file),
            [entry.printed],
          );
        } else {
          const found = findingsOf(run, "not-regular");
          assert.equal(found.length, 1, run.out);
          assert.ok(found[0]?.startsWith(`ERROR ${entry.printed} [not-regular] `), found[0]);
        }
      });
    }
  }

  test("a directory named SKILL.md is a not-regular error", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, SKILL("alpha"));
    fs.rmSync(path.join(org, "artifacts", "org", "skills", "alpha", "SKILL.md"));
    fs.mkdirSync(path.join(org, "artifacts", "org", "skills", "alpha", "SKILL.md"));

    const run = check(sb, org, [], HARD_TIMEOUT);

    assert.equal(run.code, 1, run.out);
    const found = findingsOf(run, "not-regular");
    assert.equal(found.length, 1, run.out);
    assert.ok(found[0]?.startsWith("ERROR artifacts/org/skills/alpha/SKILL.md [not-regular] "));
  });

  test("a named pipe beside a regular skill does not stop the other components from being checked", (t) => {
    const sb = makeSandbox();
    if (!canMkfifo(sb)) return t.skip("mkfifo does not make a named pipe here");
    const org = makeOrg(sb, {
      ...SKILL("alpha"),
      "artifacts/org/commands/long.md": commandText("long", { description: described(1100) }),
    });
    assert.ok(
      makeFifo(path.join(org, "artifacts", "org", "skills", "alpha", "references", "p.md")),
    );

    const run = check(sb, org, [], HARD_TIMEOUT);

    assert.equal(run.code, 1, run.out);
    assert.equal(findingsOf(run, "not-regular").length, 1, run.out);
    assert.equal(findingsOf(run, "description-length").length, 1, run.out);
  });
});

describe("R2, R12 (c): names are read alike by every git call, odd paths are skipped alone, and --strict refuses a skipped check", () => {
  const SKILL_FILE = "artifacts/org/skills/alpha/SKILL.md";
  const HARD_TIMEOUT = { timeoutMs: 20_000 };
  const POSIX = "the file names of these cases need a POSIX file system";
  const UNDER_COMPONENT =
    "versions: skipped (a path under a component location with a control character, a leading quote or a byte that is not UTF-8 is not compared)";

  const versionLines = (run: Outcome): string[] =>
    lines(run.stdout).filter((line) => line.startsWith("versions:"));

  /** An organization with the skill `alpha` and `extra`, committed; the skill is then modified without a bump. */
  function unbumped(sb: Sandbox, extra: Record<string, string> = {}): string {
    const org = makeOrg(sb, { ...SKILL("alpha"), ...extra }, { git: true });
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));
    return org;
  }

  interface Report {
    ok: boolean;
    data: { base: string | null; notices: string[] };
    findings: { rule: string }[];
  }

  // Regression of the macOS precomposition bug: with a global core.precomposeunicode=true, git precomposed the path
  // arguments of hash-object but not the names check-attr read on stdin, so an NFD file ran the filter that the
  // attributes named for its NFC spelling.
  test("macOS, global core.precomposeunicode=true: an NFD name is judged and hashed as the same bytes, no filter runs, and it is still listed", (t) => {
    if (process.platform !== "darwin") return t.skip("the NFD/NFC split of git is macOS-only");
    const sb = makeSandbox();
    const nfd = "é.md";
    const nfc = "é.md";
    let org: string;
    try {
      org = makeOrg(
        sb,
        {
          ...SKILL("alpha"),
          [nfd]: "hello\n",
          ".gitattributes": `${nfc} filter=evil\n`,
        },
        {},
      );
      git(sb, org, ["init", "-q", "-b", "main"]);
      // The base keeps the NFD spelling whatever this machine's global file says.
      git(sb, org, ["config", "core.precomposeunicode", "false"]);
      git(sb, org, ["add", "-A"]);
      git(sb, org, ["commit", "-q", "-m", "base"]);
      git(sb, org, ["config", "--unset", "core.precomposeunicode"]);
      // The global file of the child is read through HOME (the module scrubs GIT_*): a temporary one, never the real one.
      fs.writeFileSync(path.join(sb.home, ".gitconfig"), "[core]\n\tprecomposeunicode = true\n");
    } catch (error) {
      return t.skip(
        `git or the HOME configuration cannot be set here: ${String(error).slice(0, 80)}`,
      );
    }
    if (!fs.readdirSync(org).includes(nfd))
      return t.skip("this file system does not keep the NFD name");
    const wire = makeTripwire(sb, "clean");
    git(sb, org, ["config", "filter.evil.clean", wire.command]);
    const base = git(sb, org, ["rev-parse", "HEAD"]);
    put(org, nfd, "changed\n");
    put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));

    const listing = listModified(sb, REPO, org, base);
    const run = check(sb, org, ["--base", "HEAD"], HARD_TIMEOUT);

    assert.ok(!fs.existsSync(wire.marker), "the clean driver ran on the NFD file");
    assert.deepEqual(listing, { ok: true, files: [SKILL_FILE, nfd].sort() });
    assert.equal(run.code, 1, run.out);
    assert.deepEqual(versionLines(run), []);
    assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
  });

  describe("an odd name outside every component location is skipped alone", () => {
    test("docs/a<TAB>b beside an unbumped SKILL: version-not-bumped, exit 1, no notice", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = unbumped(sb, { "docs/a\tb": "x\n" });

      const run = check(sb, org, ["--base", "HEAD"], HARD_TIMEOUT);

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(versionLines(run), []);
      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
    });

    test("docs/a<TAB>b modified and nothing else: exit 0, no notice, no finding", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = makeOrg(sb, { ...SKILL("alpha"), "docs/a\tb": "x\n" }, { git: true });
      put(org, "docs/a\tb", "changed\n");

      const run = check(sb, org, ["--base", "HEAD"], HARD_TIMEOUT);

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(versionLines(run), []);
      assert.match(run.stdout, /1 component\(s\) checked: 0 error\(s\), 0 warning\(s\)/);
    });

    const odd: readonly (readonly [string, string])[] = [
      ["a leading quote", '"q.txt'],
      ["a carriage return", "cr\rname.txt"],
      ["a line break", "odd\nname.txt"],
    ];
    for (const [label, name] of odd) {
      test(`a name with ${label}: no notice, and the other sources are still judged`, (t) => {
        if (WINDOWS) return t.skip(POSIX);
        const sb = makeSandbox();
        let org: string;
        try {
          org = unbumped(sb, { [name]: "x\n" });
        } catch (error) {
          return t.skip(`this file system or git refuses the name: ${String(error).slice(0, 80)}`);
        }

        const run = check(sb, org, ["--base", "HEAD"], HARD_TIMEOUT);

        assert.equal(run.code, 1, run.out);
        assert.deepEqual(versionLines(run), []);
        assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
      });
    }

    test("a name that is not UTF-8 (put in the base by plumbing): no notice, the unbumped SKILL is judged; --strict adds nothing", () => {
      const sb = makeSandbox();
      const org = makeOrg(sb, SKILL("alpha"), { git: true });
      const base = commitWithRawName(sb, org, Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74]));
      put(org, SKILL_FILE, skillText("alpha", { body: "Changed, without a bump." }));

      const run = check(sb, org, ["--base", base, "--strict"], HARD_TIMEOUT);

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(versionLines(run), []);
      assert.equal(findingsOf(run, "version-not-bumped").length, 1, run.out);
      assert.deepEqual(findingsOf(run, "versions-skipped"), []);
    });
  });

  describe("an odd name under a component location skips the whole version check", () => {
    const ODD = "artifacts/org/skills/alpha/refs/a\tb.md";

    test("the notice, exit 0, no version-not-bumped", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = unbumped(sb, { [ODD]: "x\n" });

      const run = check(sb, org, ["--base", "HEAD"], HARD_TIMEOUT);

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(versionLines(run), [UNDER_COMPONENT]);
      assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
    });

    test("--strict: exit 1 with [versions-skipped]", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = unbumped(sb, { [ODD]: "x\n" });

      const run = check(sb, org, ["--base", "HEAD", "--strict"], HARD_TIMEOUT);

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(versionLines(run), [UNDER_COMPONENT]);
      assert.equal(findingsOf(run, "versions-skipped").length, 1, run.out);
      assert.deepEqual(findingsOf(run, "version-not-bumped"), []);
    });

    test("--strict --json: ok false, the notice, the finding, data.base null", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = unbumped(sb, { [ODD]: "x\n" });

      const run = check(sb, org, ["--base", "HEAD", "--strict", "--json"], HARD_TIMEOUT);

      assert.equal(run.code, 1, run.out);
      const report = JSON.parse(run.stdout) as Report;
      assert.equal(report.ok, false);
      assert.deepEqual(report.data.notices, [
        UNDER_COMPONENT,
        "author check: CREWRIG-COMPONENTS.md is absent; node crewrig components writes it.",
      ]);
      assert.deepEqual(
        report.findings.map((finding) => finding.rule),
        ["versions-skipped"],
      );
      assert.equal(report.data.base, null);
    });
  });

  describe("--strict makes each skipped version check an error; the default run keeps the notice and the exit status", () => {
    const reasons: readonly (readonly [
      string,
      (sb: Sandbox) => { org: string; args: string[] },
      RegExp,
    ])[] = [
      [
        "not a git work tree",
        (sb) => ({ org: makeOrg(sb, SKILL("alpha")), args: [] }),
        /^versions: skipped \(not a git work tree\)$/,
      ],
      [
        "no upstream and no --base",
        (sb) => ({ org: makeOrg(sb, SKILL("alpha"), { git: true }), args: [] }),
        /^versions: skipped \(no base: the current branch has no upstream/,
      ],
      [
        "an unresolvable --base",
        (sb) => ({
          org: makeOrg(sb, SKILL("alpha"), { git: true }),
          args: ["--base", "no-such-ref"],
        }),
        /^versions: skipped \(base no-such-ref does not resolve to a commit\)$/,
      ],
    ];
    for (const [label, setup, notice] of reasons) {
      test(`${label}: the notice and exit 0 by default, [versions-skipped] and exit 1 with --strict`, () => {
        const sb = makeSandbox();
        const { org, args } = setup(sb);

        const plain = check(sb, org, args, HARD_TIMEOUT);
        const strict = check(sb, org, [...args, "--strict"], HARD_TIMEOUT);
        const json = check(sb, org, [...args, "--strict", "--json"], HARD_TIMEOUT);

        assert.equal(plain.code, 0, plain.out);
        assert.equal(versionLines(plain).length, 1, plain.out);
        assert.match(versionLines(plain)[0] ?? "", notice);
        assert.deepEqual(findingsOf(plain, "versions-skipped"), []);
        assert.equal(strict.code, 1, strict.out);
        assert.deepEqual(versionLines(strict), versionLines(plain));
        assert.equal(findingsOf(strict, "versions-skipped").length, 1, strict.out);
        assert.equal(json.code, 1, json.out);
        const report = JSON.parse(json.stdout) as Report;
        assert.equal(report.ok, false);
        assert.equal(report.data.base, null);
        assert.deepEqual(
          report.findings.map((finding) => finding.rule),
          ["versions-skipped"],
        );
      });
    }
  });

  describe("modifiedFiles lists a modified file whatever its name looks like to git", () => {
    const names = ["*", "-dash", ":(glob)x", "[ab]"];
    test("*, -dash, :(glob)x and [ab] are listed, with their siblings untouched", (t) => {
      if (WINDOWS) return t.skip(POSIX);
      const sb = makeSandbox();
      const files = Object.fromEntries(
        [...names, "a", "b", "x", "keep.txt"].map((n) => [n, "before\n"]),
      );
      const org = makeOrg(sb, files, { git: true });
      const base = git(sb, org, ["rev-parse", "HEAD"]);
      for (const name of names) put(org, name, "after\n");

      const listing = listModified(sb, REPO, org, base);

      assert.deepEqual(listing, { ok: true, files: [...names].sort() });
    });
  });
});
