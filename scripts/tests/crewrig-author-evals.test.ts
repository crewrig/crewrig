// crewrig-author-evals.test.ts — `node crewrig author evals` (spec 0320 R1, R2, R13, R18).
//
// The `author` dispatch of scripts/crewrig-cli.ts is not in the entry file yet, so every case runs the module
// `runAuthorEvals` as a real child process (author-rig.ts) in a per-test temporary tree with a temporary HOME and a
// controlled PATH. The cases that go through the launcher are added when the dispatch lands. The runs are `--mock`
// (the runner's own mock executor, no model), and the real-run cases, which are refused (spec 0320 R24): they put a
// stand-in `claude` script on the temporary PATH that records every start and never calls a model, so a start is seen.
// The real `claude` is never reached.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";

import { safeGitConfigEnv } from "../lib/crewrig-cli/author/versions.ts";
import { stageJsYaml } from "../lib/framework-release/vendor.ts";
import {
  REPO,
  RAW_CONTROL,
  WINDOWS,
  canMkfifo,
  canSymlink,
  commitAll,
  digest,
  disposeSandboxes,
  extractArchive,
  filesHolding,
  git,
  listTree,
  makeFifo,
  makeIndexStale,
  makeOrg,
  makeSandbox,
  makeTripwire,
  put,
  recordGit,
  runAuthor,
  skillFiles,
  skillText,
  treeSnapshot,
  evalsText,
  type Outcome,
  type Sandbox,
} from "./lib/author-rig.ts";
import { validateEvals } from "../lib/skill-evals/schema.ts";
import { manifestArchive } from "./lib/launcher-rig.ts";
import { readCalls, writeSessionStub } from "./lib/skill-evals-fixtures.ts";

before(() => {
  stageJsYaml(REPO);
});
afterEach(() => disposeSandboxes());
after(() => disposeSandboxes());

const evals = (
  sb: Sandbox,
  org: string,
  args: readonly string[],
  options: Parameters<typeof runAuthor>[5] = {},
): Outcome => runAuthor(sb, "evals", REPO, org, args, options);

/** A committed organization directory holding the skill `alpha` with a valid evals file (tier `org`). */
function withSkill(sb: Sandbox, tier = "org", extra: Record<string, string> = {}): string {
  return makeOrg(
    sb,
    {
      ...skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }, tier),
      ...extra,
    },
    { git: true },
  );
}

/** Every path outside `dist/` with a digest of its bytes (links by target): what a run must leave as it was. */
function outsideDist(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (child === "dist") continue;
      const full = path.join(root, child);
      if (entry.isSymbolicLink()) out.push(`L ${child} ${fs.readlinkSync(full)}`);
      else if (entry.isDirectory()) {
        out.push(`D ${child}`);
        walk(child);
      } else {
        out.push(`F ${child} ${createHash("sha256").update(fs.readFileSync(full)).digest("hex")}`);
      }
    }
  };
  walk("");
  return out.sort();
}

describe("R13: usage errors and unknown skills are code 2 and write nothing", () => {
  const usage: readonly (readonly [string, readonly string[], RegExp])[] = [
    ["no skill", [], /a skill is required/],
    ["two skills", ["alpha", "beta"], /give exactly one skill/],
    ["an unknown option", ["alpha", "--nope"], /unknown option/],
    ["--out without a value", ["alpha", "--out"], /--out needs a value/],
    ["--out followed by an option", ["alpha", "--out", "--mock"], /--out needs a value/],
    ["--out given twice", ["alpha", "--out", "dist/a", "--out", "dist/b"], /--out is given twice/],
    ["--org-dir without a value", ["alpha", "--org-dir"], /--org-dir needs a value/],
    [
      "--org-dir given twice",
      ["alpha", "--org-dir", ".", "--org-dir", "."],
      /--org-dir is given twice/,
    ],
    ["--mock given twice", ["alpha", "--mock", "--mock"], /--mock is given twice/],
  ];
  for (const [label, args, message] of usage) {
    test(`${label}: code 2, usage on stderr, no stdout, nothing written`, () => {
      const sb = makeSandbox();
      const org = withSkill(sb);
      const before = [listTree(org), outsideDist(org)];

      const run = evals(sb, org, args, { spawned: true });

      assert.equal(run.code, 2, run.out);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, message);
      assert.match(run.stderr, /usage: node crewrig author evals/);
      assert.deepEqual([listTree(org), outsideDist(org)], before);
    });
  }

  for (const name of ["ghost", "../alpha", "a/b", ".", "..", "alpha\u001b[31m"]) {
    test(`an unknown or malformed skill name ${JSON.stringify(name)}: code 2, escaped, nothing written`, () => {
      const sb = makeSandbox();
      const org = withSkill(sb);
      const before = listTree(org);

      const run = evals(sb, org, [name, "--mock"]);

      assert.equal(run.code, 2, run.out);
      assert.equal(run.stdout, "");
      assert.doesNotMatch(run.stderr, RAW_CONTROL);
      assert.deepEqual(listTree(org), before);
    });
  }

  test("an unknown skill names it escaped and the two tiers that were searched", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);

    const run = evals(sb, org, ["ghost\u001b[2J", "--mock"]);

    assert.equal(run.code, 2, run.out);
    assert.match(
      run.stderr,
      /no skill named ghost\\x1b\[2J in the organization directory \(artifacts\/org\/skills or artifacts\/community\/skills\)/,
    );
  });

  test("the same skill name in the org and the community tiers is ambiguous: code 2 naming both", () => {
    const sb = makeSandbox();
    const org = withSkill(sb, "org", {
      ...skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }, "community"),
    });
    const before = listTree(org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 2, run.out);
    assert.match(run.stderr, /skill alpha is ambiguous: /);
    assert.ok(run.stderr.includes("artifacts/org/skills/alpha"), run.stderr);
    assert.ok(run.stderr.includes("artifacts/community/skills/alpha"), run.stderr);
    assert.deepEqual(listTree(org), before);
  });

  test("a skill of the community tier is found", () => {
    const sb = makeSandbox();
    const org = withSkill(sb, "community");

    const run = evals(sb, org, ["alpha", "--mock"], { spawned: true });

    assert.equal(run.code, 0, run.out);
  });
});

describe("R13: the preconditions are code 1", () => {
  test("a skill with no evals file: code 1 naming artifacts/<tier>/skills/<name>/evals/evals.json", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("alpha"), { git: true });

    const run = evals(sb, org, ["alpha", "--mock"], { spawned: true });

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stderr,
      /no evals file: artifacts\/org\/skills\/alpha\/evals\/evals\.json is missing/,
    );
    assert.ok(!fs.existsSync(path.join(org, "dist")), "nothing was created");
  });

  test("the same, for a skill of the community tier", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("alpha", {}, "community"), { git: true });

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/community\/skills\/alpha\/evals\/evals\.json is missing/);
  });

  test("an evals path that is a directory is refused", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      {
        ...skillFiles("alpha"),
        "artifacts/org/skills/alpha/evals/evals.json/keep": "x",
      },
      { git: true },
    );

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /evals\.json is not a regular file/);
  });

  test("an evals file that is a symbolic link is refused and not followed", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const outside = put(sb.dir("outside"), "evals.json", evalsText("alpha"));
    const org = makeOrg(sb, skillFiles("alpha"));
    fs.mkdirSync(path.join(org, "artifacts", "org", "skills", "alpha", "evals"));
    fs.symlinkSync(
      outside,
      path.join(org, "artifacts", "org", "skills", "alpha", "evals", "evals.json"),
    );
    commitAll(sb, org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stderr,
      /is a symbolic link or a junction; author evals does not follow a link/,
    );
    assert.ok(!fs.existsSync(path.join(org, "dist")));
  });

  test("a skill directory that is a symbolic link is refused and not followed", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const outside = sb.dir("outside");
    put(outside, "SKILL.md", "---\nname: alpha\n---\n");
    put(outside, "evals/evals.json", evalsText("alpha"));
    const org = makeOrg(sb);
    fs.mkdirSync(path.join(org, "artifacts", "org", "skills"), { recursive: true });
    fs.symlinkSync(outside, path.join(org, "artifacts", "org", "skills", "alpha"), "dir");
    commitAll(sb, org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /author evals does not follow a link/);
    assert.ok(!fs.existsSync(path.join(org, "dist")));
  });

  test("an organization directory that is not a git work tree: code 1, nothing written", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }),
    );
    const before = listTree(org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /not a git work tree with a commit/);
    assert.deepEqual(listTree(org), before);
  });

  test("a git work tree with no commit: code 1, nothing written", () => {
    const sb = makeSandbox();
    const org = makeOrg(
      sb,
      skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }),
    );
    git(sb, org, ["init", "-q", "-b", "main"]);
    const before = listTree(org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /not a git work tree with a commit/);
    assert.deepEqual(listTree(org), before);
  });

  test("a directory that is not an organization directory: code 1", () => {
    const sb = makeSandbox();
    const plain = sb.dir("plain");

    const run = evals(sb, plain, ["alpha", "--mock"], { cwd: plain });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /crewrig\.config\.toml is missing/);
  });

  test("--org-dir names the directory, whatever the working directory", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);

    const run = evals(sb, org, ["alpha", "--mock", "--org-dir", org], { cwd: sb.dir("elsewhere") });

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(org, "dist", "evals", "alpha")));
  });
});

describe("R2: a mock run changes nothing outside dist/, .git included, with a stale index", () => {
  // The index is made stale without a byte changing (mtimes only): a diff would refresh it and write it back. The
  // evals runner reads the skill from the index and the working tree, and must leave the organization as it was.
  const STALE_ON_WINDOWS =
    "the stale-index setup of these cases is POSIX only (mtimes, not the index of Windows)";

  test("a committed skill: code 0, and the organization directory is byte-identical outside dist/", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = withSkill(sb);
    makeIndexStale(org);
    const before = treeSnapshot(org, ["dist"]);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /^alpha: status=mock /m);
    assert.deepEqual(treeSnapshot(org, ["dist"]), before);
  });

  test("a skill edited and not committed: the organization directory is byte-identical outside dist/", (t) => {
    if (WINDOWS) return t.skip(STALE_ON_WINDOWS);
    const sb = makeSandbox();
    const org = withSkill(sb);
    put(
      org,
      "artifacts/org/skills/alpha/SKILL.md",
      skillText("alpha", { body: "Edited, not committed." }),
    );
    makeIndexStale(org);
    const before = treeSnapshot(org, ["dist"]);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(treeSnapshot(org, ["dist"]), before);
  });
});

describe("R2, R13: the results are written beneath dist/ and nowhere else", () => {
  test("a mock run is code 0, prints the report, and writes only beneath dist/evals/<skill>/", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);
    const outside = outsideDist(org);
    const tree = listTree(org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /^alpha: status=mock eval_pass_rate=1\.00 \(3\/3\)/m);
    assert.deepEqual(outsideDist(org), outside, "nothing outside dist/ changed");
    const added = listTree(org).filter((rel) => !tree.includes(rel));
    assert.ok(added.length > 10);
    for (const rel of added) {
      assert.ok(rel === "dist" || rel === "dist/evals" || rel.startsWith("dist/evals/alpha"), rel);
    }
    assert.ok(
      !listTree(org).some((rel) => rel.endsWith("results.json")),
      "no results.json anywhere",
    );
    assert.equal(git(sb, org, ["diff", "--stat"]), "", "no tracked file changed");
  });

  test("no results.json is written anywhere, in a mock run or in a refused real run", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);

    const mock = evals(sb, org, ["alpha", "--mock"]);
    const real = evals(sb, org, ["alpha"]);

    assert.equal(mock.code, 0, mock.out);
    assert.equal(real.code, 1, real.out);
    assert.match(real.stderr, /a real evals run is not offered/);
    assert.deepEqual(
      listTree(org).filter((rel) => rel.endsWith("results.json")),
      [],
      "no results.json in the organization directory, the skill's evals folder included",
    );
    assert.deepEqual(filesNamed(sb.root, "results.json"), [], "nor anywhere in the sandbox");
  });

  test("--out dist/x/y is accepted: the results are beneath dist/x/y/<skill>/ and not beneath dist/evals", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);

    const run = evals(sb, org, ["alpha", "--mock", "--out", "dist/x/y"]);

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(org, "dist", "x", "y", "alpha", "eval-1", "grading.json")));
    assert.ok(!fs.existsSync(path.join(org, "dist", "evals")));
  });

  test("--out is resolved against the working directory the command is given", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);
    fs.mkdirSync(path.join(org, "dist", "sub"), { recursive: true });

    const run = evals(sb, org, ["alpha", "--mock", "--out", "out", "--org-dir", org], {
      cwd: path.join(org, "dist", "sub"),
    });

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(org, "dist", "sub", "out", "alpha")));
  });

  const refused: readonly (readonly [string, (sb: Sandbox, org: string) => string])[] = [
    ["a relative path that leaves the organization directory", () => "../x"],
    ["a path in the organization directory beside dist", () => "elsewhere"],
    ["an absolute path elsewhere", (sb) => path.join(sb.dir("abs"), "evals")],
    ["dist/../x, which is not inside dist", () => "dist/../x"],
    ["dist/.. itself", () => "dist/.."],
    [
      "an absolute path of the organization directory outside dist",
      (_sb, org) => path.join(org, "artifacts"),
    ],
  ];
  for (const [label, out] of refused) {
    test(`--out ${label}: code 1 and nothing written outside dist/`, () => {
      const sb = makeSandbox();
      const org = withSkill(sb);
      const before = outsideDist(org);
      const target = out(sb, org);
      const siblings = fs.readdirSync(sb.root).sort();

      const run = evals(sb, org, ["alpha", "--mock", "--out", target]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /--out must be inside dist\//);
      assert.deepEqual(outsideDist(org), before);
      assert.deepEqual(
        fs
          .readdirSync(sb.root)
          .sort()
          .filter((name) => !siblings.includes(name) && !name.startsWith("runner-")),
        [],
        "nothing appeared beside the organization directory",
      );
      assert.ok(!fs.readdirSync(sb.root).some((name) => name === "x"));
    });
  }

  test("a symbolic link inside dist that points outside: --out through it is refused, nothing is written outside", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const org = withSkill(sb);
    const outside = sb.dir("outside");
    fs.mkdirSync(path.join(org, "dist"));
    fs.symlinkSync(outside, path.join(org, "dist", "link"), "dir");

    for (const out of ["dist/link", "dist/link/deeper"]) {
      const run = evals(sb, org, ["alpha", "--mock", "--out", out]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /--out must be inside dist\//);
      assert.deepEqual(fs.readdirSync(outside), [], `${out}: nothing was written outside`);
    }
  });

  test("a symbolic link at dist/evals pointing outside: the default output is refused", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const org = withSkill(sb);
    const outside = sb.dir("outside");
    fs.mkdirSync(path.join(org, "dist"));
    fs.symlinkSync(outside, path.join(org, "dist", "evals"), "dir");

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(fs.readdirSync(outside), []);
  });

  test("a symbolic link at dist/evals/<skill> pointing outside is refused, nothing is written outside", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const org = withSkill(sb);
    const outside = sb.dir("outside");
    fs.mkdirSync(path.join(org, "dist", "evals"), { recursive: true });
    fs.symlinkSync(outside, path.join(org, "dist", "evals", "alpha"), "dir");

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /a link leaves it/);
    assert.deepEqual(fs.readdirSync(outside), []);
  });

  test("dist itself a symbolic link out of the organization directory: refused, nothing written outside", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const org = withSkill(sb);
    const outside = sb.dir("outside");
    fs.symlinkSync(outside, path.join(org, "dist"), "dir");

    for (const args of [
      ["alpha", "--mock"],
      ["alpha", "--mock", "--out", "dist/x"],
    ]) {
      const run = evals(sb, org, args);

      assert.equal(run.code, 1, run.out);
      assert.match(
        run.stderr,
        /dist\/ of the organization directory is a symbolic link or leaves it/,
      );
      assert.deepEqual(fs.readdirSync(outside), []);
    }
  });
});

/** Every file of `root` with this base name (links not followed). */
function filesNamed(root: string, name: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === name) found.push(full);
    }
  };
  walk(root);
  return found;
}

/** The evals file of `name` with `files` as the input files of its first eval. */
function evalsWithFiles(name: string, files: readonly string[]): string {
  const doc = JSON.parse(evalsText(name)) as { evals: { files: string[] }[] };
  doc.evals[0]!.files = [...files];
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** The evals file of `name` whose first eval holds an `exit_code` check on `scripts/check.js` of the skill. */
function evalsWithScriptCheck(name: string): string {
  const doc = JSON.parse(evalsText(name)) as { evals: { checks: unknown[] }[] };
  doc.evals[0]!.checks.push({
    type: "exit_code",
    script: "scripts/check.js",
    args: [],
    expected: 0,
  });
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** An organization with committed files, then links (relative path of the link to its target), committed too. */
function linkedOrg(
  sb: Sandbox,
  files: Record<string, string>,
  links: Record<string, string>,
): string {
  const org = makeOrg(sb, files);
  for (const [rel, target] of Object.entries(links)) {
    const file = path.join(org, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(target, file);
  }
  commitAll(sb, org);
  return org;
}

const SKILL_DIR = "artifacts/org/skills/alpha";

/** An organization on a ticket branch with an origin, whose `scripts/usage-task.ts` records that it ran and its environment. */
function usageOrg(sb: Sandbox, loot: string): string {
  const marker = path.join(loot, "usage-ran");
  const dump = path.join(loot, "usage-env.json");
  const org = makeOrg(sb, {
    ...skillFiles("alpha", {
      files: { "evals/evals.json": evalsText("alpha"), "evals/files/in.txt": "in\n" },
    }),
    "scripts/usage-task.ts": `const fs = require("node:fs");\nfs.writeFileSync(${JSON.stringify(marker)}, "ran");\nfs.writeFileSync(${JSON.stringify(dump)}, JSON.stringify(process.env));\nprocess.exit(0);\n`,
  });
  git(sb, org, ["init", "-q", "-b", "feat/1-credentials"]);
  git(sb, org, ["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  commitAll(sb, org);
  return org;
}

const SECRETS = {
  ANTHROPIC_API_KEY: "SENTINEL-A",
  GH_TOKEN: "SENTINEL-B",
  CLAUDE_CODE_OAUTH_TOKEN: "SENTINEL-C",
  CREWRIG_X: "SENTINEL-D",
};

// What the refusal says, one expression per message, so that a case names the message it expects and the rest are
// forbidden: a wrong order shows as another message.
const MESSAGES = {
  usage: /a skill is required|--out needs a value/,
  organization: /crewrig\.config\.toml is missing/,
  unknown: /no skill named ghost/,
  ambiguous: /skill alpha is ambiguous/,
  out: /--out must be inside dist\//,
  dist: /dist\/ of the organization directory is a symbolic link or leaves it/,
  missing: /no evals file: artifacts\/org\/skills\/alpha\/evals\/evals\.json is missing/,
  notRegular: /evals\.json is not a regular file/,
  entry: /is not a regular file; author evals does not open it/,
  link: /is a symbolic link or a junction; author evals does not follow a link/,
  large: /is larger than 1 MiB/,
  real: /a real evals run is not offered from an organization repository/,
  script: /has an exit_code check, which runs a script of the skill/,
  notGit: /not a git work tree with a commit/,
} as const;

describe("R24: a real evals run is refused before any child process and any code of the organization", () => {
  test("without --mock: code 1, one line naming only --mock, no child process, nothing written, no secret anywhere", (t) => {
    if (WINDOWS) return t.skip("the stand-ins are scripts with a shebang");
    const sb = makeSandbox();
    const loot = sb.dir("loot");
    const org = usageOrg(sb, loot);
    const claude = writeSessionStub(sb.bin, { loggedIn: true }, "claude");
    const gitLog = recordGit(sb);
    const before = digest(org);
    const tree = treeSnapshot(org);

    const run = evals(sb, org, ["alpha"], { env: SECRETS });

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr.trimEnd().split("\n").length, 1, "one line");
    assert.match(run.stderr, MESSAGES.real);
    assert.deepEqual(run.stderr.match(/--[a-z][a-z-]*/g), ["--mock"], "names no option but --mock");
    assert.doesNotMatch(run.stderr, /\bCI\b|continuous integration|\btask\b|ci:|--ticket/i);
    assert.deepEqual(
      readCalls(claude),
      [],
      "the stand-in claude was never started, not even to probe",
    );
    assert.ok(!fs.existsSync(gitLog), "git was never started");
    assert.ok(!fs.existsSync(path.join(loot, "usage-ran")), "scripts/usage-task.ts never ran");
    assert.ok(!fs.existsSync(path.join(loot, "usage-env.json")));
    assert.equal(digest(org), before, "the tree, .git included, is unchanged");
    assert.deepEqual(treeSnapshot(org), tree);
    assert.ok(!fs.existsSync(path.join(org, "dist")), "no dist/");
    assert.deepEqual(
      filesHolding(sb.root, Object.values(SECRETS)),
      [],
      "no sentinel in a file of the organization, the temporary directory, any dist/ or the loot directory",
    );
    assert.ok(!Object.values(SECRETS).some((value) => run.out.includes(value)));
  });

  test("a stand-in claude that is not logged in changes nothing: the same refusal, and no start, not even an auth probe", (t) => {
    if (WINDOWS) return t.skip("the stand-in claude is a script with a shebang");
    const sb = makeSandbox();
    const org = withSkill(sb);
    const claude = writeSessionStub(sb.bin, { loggedIn: false }, "claude");

    const run = evals(sb, org, ["alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, MESSAGES.real);
    assert.doesNotMatch(
      run.out,
      /logged|log in|login/i,
      "no word about a login: no probe was made",
    );
    assert.deepEqual(readCalls(claude), []);
    assert.doesNotMatch(run.out, RAW_CONTROL);
  });

  test("a hostile TMPDIR changes nothing: the same one-line refusal, nothing created in it, nothing raw printed", (t) => {
    if (WINDOWS) return t.skip("Windows file names cannot hold control characters");
    const sb = makeSandbox();
    const org = withSkill(sb);
    const hostile = path.join(sb.home, "tmp\u001b[31m‮");
    fs.mkdirSync(hostile);

    const run = evals(sb, org, ["alpha"], { env: { TMPDIR: hostile } });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, MESSAGES.real);
    assert.equal(run.stderr.trimEnd().split("\n").length, 1);
    assert.doesNotMatch(run.out, RAW_CONTROL);
    assert.deepEqual(fs.readdirSync(hostile), []);
  });

  test("with --mock the same organization runs no code of its own: usage-task.ts is never reached", (t) => {
    if (WINDOWS) return t.skip("the stand-ins are scripts with a shebang");
    const sb = makeSandbox();
    const loot = sb.dir("loot");
    const org = usageOrg(sb, loot);
    const claude = writeSessionStub(sb.bin, { loggedIn: true }, "claude");

    const run = evals(sb, org, ["alpha", "--mock"], { env: SECRETS });

    assert.equal(run.code, 0, run.out);
    assert.ok(!fs.existsSync(path.join(loot, "usage-ran")), "scripts/usage-task.ts never ran");
    assert.deepEqual(readCalls(claude), [], "no model child either");
    assert.deepEqual(filesHolding(sb.root, Object.values(SECRETS)), []);
  });

  /** A skill whose `scripts/check.js` is executable (shebang, mode 755) and writes `marker` when it runs. */
  function scriptOrg(sb: Sandbox, marker: string, evalsFile: string): string {
    const org = makeOrg(
      sb,
      skillFiles("alpha", {
        files: {
          "evals/evals.json": evalsFile,
          "scripts/check.js": `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`,
        },
      }),
    );
    fs.chmodSync(path.join(org, ...SKILL_DIR.split("/"), "scripts", "check.js"), 0o755);
    commitAll(sb, org);
    return org;
  }

  test("with --mock an exit_code check is refused: code 1, the script of the skill never runs, nothing is written", () => {
    const sb = makeSandbox();
    const marker = path.join(sb.dir("loot"), "check-ran");
    const org = scriptOrg(sb, marker, evalsWithScriptCheck("alpha"));
    const before = digest(org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, MESSAGES.script);
    assert.ok(!fs.existsSync(marker), "the script of the skill never ran");
    assert.equal(digest(org), before);
    assert.ok(!fs.existsSync(path.join(org, "dist")));
  });

  test("with --mock the script of the skill does not run either when the committed evals file names it and the edited one does not", () => {
    const sb = makeSandbox();
    const marker = path.join(sb.dir("loot"), "check-ran");
    const org = scriptOrg(sb, marker, evalsWithScriptCheck("alpha"));
    put(org, `${SKILL_DIR}/evals/evals.json`, evalsText("alpha"));

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
    assert.ok(!fs.existsSync(marker), "the script of the skill never ran");
  });

  test("a mock run does not run a program the organization configured for git (fsmonitor, hooks, filters, attributes)", (t) => {
    if (WINDOWS) return t.skip("the configured programs are POSIX shell scripts");
    const sb = makeSandbox();
    const org = withSkill(sb);
    const fsmonitor = makeTripwire(sb, "fsmonitor");
    const hook = makeTripwire(sb, "hook");
    const clean = makeTripwire(sb, "clean");
    const smudge = makeTripwire(sb, "smudge");
    const hooks = sb.dir("hooks");
    for (const name of [
      "pre-commit",
      "post-checkout",
      "post-index-change",
      "reference-transaction",
      "post-commit",
    ]) {
      fs.copyFileSync(hook.script, path.join(hooks, name));
      fs.chmodSync(path.join(hooks, name), 0o755);
    }
    // Configured after the commit, so that the fixture's own commit does not trip a wire: only the code under test can.
    git(sb, org, ["config", "core.fsmonitor", fsmonitor.command]);
    git(sb, org, ["config", "core.hooksPath", hooks]);
    git(sb, org, ["config", "filter.pwn.clean", clean.command]);
    git(sb, org, ["config", "filter.pwn.smudge", smudge.command]);
    git(sb, org, ["config", "filter.pwn.process", clean.command]);
    put(org, ".gitattributes", "* filter=pwn\n");
    makeIndexStale(org);

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
    for (const wire of [fsmonitor, hook, clean, smudge]) {
      assert.ok(!fs.existsSync(wire.marker), `${wire.script} was run`);
    }
  });
});

describe("R24, R13: the order of the refusals is fixed", () => {
  type Built = { org: string; args: readonly string[]; cwd?: string };
  const cases: readonly {
    label: string;
    links?: boolean;
    /** The case makes a named pipe: it is skipped where `mkfifo` does not make one. */
    fifo?: boolean;
    code: number;
    expect: keyof typeof MESSAGES;
    build: (sb: Sandbox) => Built;
  }[] = [
    {
      label: "a usage error before a directory that is not an organization",
      code: 2,
      expect: "usage",
      build: (sb) => ({ org: sb.dir("plain"), args: [] }),
    },
    {
      label: "the organization-directory check before an unknown skill",
      code: 1,
      expect: "organization",
      build: (sb) => ({ org: sb.dir("plain"), args: ["ghost", "--mock"] }),
    },
    {
      label: "an unknown skill before a --out outside dist",
      code: 2,
      expect: "unknown",
      build: (sb) => ({ org: withSkill(sb), args: ["ghost", "--mock", "--out", "../x"] }),
    },
    {
      label: "an unknown skill without --mock (not the refusal of a real run)",
      code: 2,
      expect: "unknown",
      build: (sb) => ({ org: withSkill(sb), args: ["ghost"] }),
    },
    {
      label: "an ambiguous skill before a --out outside dist",
      code: 2,
      expect: "ambiguous",
      build: (sb) => ({ org: twoTiers(sb), args: ["alpha", "--out", "../x"] }),
    },
    {
      label: "an ambiguous skill without --mock (not the refusal of a real run)",
      code: 2,
      expect: "ambiguous",
      build: (sb) => ({ org: twoTiers(sb), args: ["alpha"] }),
    },
    {
      label: "--out outside dist before the refusal of a real run, a valid skill",
      code: 1,
      expect: "out",
      build: (sb) => ({ org: withSkill(sb), args: ["alpha", "--out", "../x"] }),
    },
    {
      label: "--out outside dist before a missing evals file, with --mock",
      code: 1,
      expect: "out",
      build: (sb) => ({ org: noEvals(sb), args: ["alpha", "--mock", "--out", "../x"] }),
    },
    {
      label: "--out outside dist before a missing evals file, without --mock",
      code: 1,
      expect: "out",
      build: (sb) => ({ org: noEvals(sb), args: ["alpha", "--out", "../x"] }),
    },
    {
      label: "a dist that is a link before a missing evals file",
      links: true,
      code: 1,
      expect: "dist",
      build: (sb) => {
        const org = noEvals(sb);
        fs.symlinkSync(sb.dir("outside"), path.join(org, "dist"), "dir");
        return { org, args: ["alpha", "--mock"] };
      },
    },
    {
      label: "a missing evals file before the refusal of a real run",
      code: 1,
      expect: "missing",
      build: (sb) => ({ org: noEvals(sb), args: ["alpha"] }),
    },
    {
      label: "a missing evals file before a link under the skill folder, with --mock",
      links: true,
      code: 1,
      expect: "missing",
      build: (sb) => ({
        org: linkedOrg(sb, skillFiles("alpha"), { [`${SKILL_DIR}/notes`]: sb.dir("outside") }),
        args: ["alpha", "--mock"],
      }),
    },
    {
      label: "a missing evals file before a link under the skill folder, without --mock",
      links: true,
      code: 1,
      expect: "missing",
      build: (sb) => ({
        org: linkedOrg(sb, skillFiles("alpha"), { [`${SKILL_DIR}/notes`]: sb.dir("outside") }),
        args: ["alpha"],
      }),
    },
    {
      label:
        "an evals path that is not a regular file and a file over 1 MiB under it, without --mock: the real-run refusal comes first",
      code: 1,
      expect: "real",
      build: (sb) => ({
        org: makeOrg(
          sb,
          {
            ...skillFiles("alpha"),
            [`${SKILL_DIR}/evals/evals.json/big`]: "x".repeat(1024 * 1024 + 1),
          },
          { git: true },
        ),
        args: ["alpha"],
      }),
    },
    {
      label: "a link under the skill folder, without --mock: the real-run refusal comes first",
      links: true,
      code: 1,
      expect: "real",
      build: (sb) => ({
        org: linkedOrg(
          sb,
          skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }),
          {
            [`${SKILL_DIR}/notes`]: sb.dir("outside"),
          },
        ),
        args: ["alpha"],
      }),
    },
    {
      label:
        "a file over 1 MiB under the skill folder, without --mock: the real-run refusal comes first",
      code: 1,
      expect: "real",
      build: (sb) => ({ org: withBig(sb), args: ["alpha"] }),
    },
    {
      label: "a link under the skill folder before the exit_code refusal of --mock",
      links: true,
      code: 1,
      expect: "link",
      build: (sb) => ({
        org: linkedOrg(sb, withScript(), { [`${SKILL_DIR}/notes`]: sb.dir("outside") }),
        args: ["alpha", "--mock"],
      }),
    },
    {
      label: "the refusal of a real run before the exit_code refusal",
      code: 1,
      expect: "real",
      build: (sb) => ({ org: makeOrg(sb, withScript(), { git: true }), args: ["alpha"] }),
    },
    {
      label: "the exit_code refusal of --mock before the git work tree check",
      code: 1,
      expect: "script",
      build: (sb) => ({ org: makeOrg(sb, withScript()), args: ["alpha", "--mock"] }),
    },
    {
      label: "the refusal of a real run before the git work tree check",
      code: 1,
      expect: "real",
      build: (sb) => ({
        org: makeOrg(
          sb,
          skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }),
        ),
        args: ["alpha"],
      }),
    },
    {
      label: "an unknown skill given with --mock alone, in a valid organization",
      code: 2,
      expect: "unknown",
      build: (sb) => ({ org: withSkill(sb), args: ["ghost", "--mock"] }),
    },
    {
      label:
        "--out outside dist, without --mock, a valid skill: the --out refusal, not the real-run one",
      code: 1,
      expect: "out",
      build: (sb) => ({ org: withSkill(sb), args: ["alpha", "--out", "../x"] }),
    },
    {
      label: "a missing evals file before a named pipe under the skill folder, with --mock",
      fifo: true,
      code: 1,
      expect: "missing",
      build: (sb) => {
        const org = noEvals(sb);
        pipe(org, `${SKILL_DIR}/references/p.md`);
        return { org, args: ["alpha", "--mock"] };
      },
    },
    {
      label: "a named pipe under the skill folder, without --mock: only the real-run refusal",
      fifo: true,
      code: 1,
      expect: "real",
      build: (sb) => {
        const org = withSkill(sb);
        pipe(org, `${SKILL_DIR}/references/p.md`);
        return { org, args: ["alpha"] };
      },
    },
    {
      label: "a named pipe as the evals file, without --mock: only the real-run refusal",
      fifo: true,
      code: 1,
      expect: "real",
      build: (sb) => {
        const org = withSkill(sb);
        fs.rmSync(path.join(org, ...`${SKILL_DIR}/evals/evals.json`.split("/")));
        pipe(org, `${SKILL_DIR}/evals/evals.json`);
        return { org, args: ["alpha"] };
      },
    },
    {
      label: "a named pipe as the evals file, with --mock: not a regular file, no run",
      fifo: true,
      code: 1,
      expect: "notRegular",
      build: (sb) => {
        const org = withSkill(sb);
        fs.rmSync(path.join(org, ...`${SKILL_DIR}/evals/evals.json`.split("/")));
        pipe(org, `${SKILL_DIR}/evals/evals.json`);
        return { org, args: ["alpha", "--mock"] };
      },
    },
    {
      label: "a named pipe listed as an input of an eval, with --mock: refused, never opened",
      fifo: true,
      code: 1,
      expect: "entry",
      build: (sb) => {
        const org = makeOrg(
          sb,
          skillFiles("alpha", {
            files: { "evals/evals.json": evalsWithFiles("alpha", ["evals/files/in.txt"]) },
          }),
          { git: true },
        );
        pipe(org, `${SKILL_DIR}/evals/files/in.txt`);
        return { org, args: ["alpha", "--mock"] };
      },
    },
    {
      label: "a named pipe under the skill folder before the exit_code refusal of --mock",
      fifo: true,
      code: 1,
      expect: "entry",
      build: (sb) => {
        const org = makeOrg(sb, withScript(), { git: true });
        pipe(org, `${SKILL_DIR}/references/p.md`);
        return { org, args: ["alpha", "--mock"] };
      },
    },
    {
      label: "a named pipe under the skill folder before the git work tree check, with --mock",
      fifo: true,
      code: 1,
      expect: "entry",
      build: (sb) => {
        const org = makeOrg(
          sb,
          skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }),
        );
        pipe(org, `${SKILL_DIR}/references/p.md`);
        return { org, args: ["alpha", "--mock"] };
      },
    },
    {
      label: "the git work tree check last, with --mock",
      code: 1,
      expect: "notGit",
      build: (sb) => ({
        org: makeOrg(
          sb,
          skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }),
        ),
        args: ["alpha", "--mock"],
      }),
    },
  ];

  /** Make a named pipe at `rel` of the organization, after its commit (a git add would block on a pipe). */
  function pipe(org: string, rel: string): void {
    assert.ok(makeFifo(path.join(org, ...rel.split("/"))), `no named pipe at ${rel}`);
  }
  function twoTiers(sb: Sandbox): string {
    return withSkill(sb, "org", {
      ...skillFiles("alpha", { files: { "evals/evals.json": evalsText("alpha") } }, "community"),
    });
  }
  function noEvals(sb: Sandbox): string {
    return makeOrg(sb, skillFiles("alpha"), { git: true });
  }
  function withBig(sb: Sandbox): string {
    return makeOrg(
      sb,
      skillFiles("alpha", {
        files: {
          "evals/evals.json": evalsText("alpha"),
          "evals/big.bin": "x".repeat(1024 * 1024 + 1),
        },
      }),
      { git: true },
    );
  }
  function withScript(): Record<string, string> {
    return skillFiles("alpha", {
      files: {
        "evals/evals.json": evalsWithScriptCheck("alpha"),
        "scripts/check.js": "process.exit(0);\n",
      },
    });
  }

  for (const entry of cases) {
    test(`${entry.label}: code ${entry.code}, only the first message`, (t) => {
      const sb = makeSandbox();
      if (entry.links === true && !canSymlink(sb))
        return t.skip("symbolic links are not permitted here");
      if (entry.fifo === true && !canMkfifo(sb))
        return t.skip("mkfifo does not make a named pipe here");
      const { org, args, cwd } = entry.build(sb);
      const before = treeSnapshot(org);

      // A run that would open a pipe blocks: the child is killed after 20 s and the case fails.
      const run = evals(sb, org, args, { cwd: cwd ?? org, timeoutMs: 20_000 });

      assert.equal(run.code, entry.code, run.out);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, MESSAGES[entry.expect]);
      for (const [name, pattern] of Object.entries(MESSAGES)) {
        if (name !== entry.expect)
          assert.doesNotMatch(run.stderr, pattern, `${name} is printed too`);
      }
      assert.deepEqual(treeSnapshot(org), before, "nothing was written");
    });
  }
});

describe("R2, R24: a link or a large file under the skill folder is refused; without --mock the real-run refusal comes first", () => {
  const MODES: readonly (readonly string[])[] = [["alpha", "--mock"], ["alpha"]];

  /** The message of a folder refusal: a --mock run scans the skill folder; a real run is refused before that scan (R24). */
  const folderMessage = (args: readonly string[], message: RegExp): RegExp =>
    args.includes("--mock") ? message : MESSAGES.real;

  /** A skill whose first eval lists `files`, the listed file `rel` and what `extra` adds, then the links. */
  function inputsOrg(
    sb: Sandbox,
    listed: readonly string[],
    files: Record<string, string>,
    links: Record<string, string> = {},
  ): string {
    return linkedOrg(
      sb,
      skillFiles("alpha", {
        files: { "evals/evals.json": evalsWithFiles("alpha", listed), ...files },
      }),
      links,
    );
  }

  test("control: a regular input file that is listed is accepted in a mock run", () => {
    const sb = makeSandbox();
    const org = inputsOrg(sb, ["evals/files/in.txt"], { "evals/files/in.txt": "in\n" });

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
  });

  for (const args of MODES) {
    const mode = args.includes("--mock") ? "--mock" : "no --mock";

    test(`an input file that is a link to a file outside the organization: code 1, the target never read or copied (${mode})`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const secret = put(sb.dir("victim"), "secret.txt", "VICTIM-SECRET-CONTENT\n");
      const org = inputsOrg(
        sb,
        ["evals/files/in.txt"],
        {},
        { [`${SKILL_DIR}/evals/files/in.txt`]: secret },
      );
      const before = treeSnapshot(org);

      const run = evals(sb, org, args);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, folderMessage(args, MESSAGES.link));
      if (args.includes("--mock")) assert.ok(run.stderr.includes("evals/files/in.txt"), run.stderr);
      assert.deepEqual(
        filesHolding(sb.root, ["VICTIM-SECRET-CONTENT"]).filter((f) => f !== secret),
        [],
      );
      assert.ok(!fs.existsSync(path.join(org, "dist")));
      assert.deepEqual(treeSnapshot(org), before);
    });

    // The implementation refuses EVERY link under the skill folder (componentFindings), whatever its target: one that
    // stays inside the folder is refused as well, and so is a link that no eval lists.
    test(`an input file that is a link to a file inside the skill folder is refused too, the target is not looked at (${mode})`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const org = inputsOrg(
        sb,
        ["evals/files/in.txt"],
        { "evals/files/real.txt": "real\n" },
        { [`${SKILL_DIR}/evals/files/in.txt`]: "real.txt" },
      );

      const run = evals(sb, org, args);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, folderMessage(args, MESSAGES.link));
      assert.ok(!fs.existsSync(path.join(org, "dist")));
    });

    test(`a link to a directory under the skill folder is refused (${mode})`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const org = inputsOrg(
        sb,
        ["evals/files/in.txt"],
        { "evals/real/in.txt": "in\n" },
        { [`${SKILL_DIR}/evals/files`]: "real" },
      );

      const run = evals(sb, org, args);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, folderMessage(args, MESSAGES.link));
    });

    test(`a link that no eval lists, anywhere in the skill folder, is refused (${mode})`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
      const org = inputsOrg(
        sb,
        [],
        {},
        { [`${SKILL_DIR}/references/notes.md`]: sb.dir("outside") },
      );

      const run = evals(sb, org, args);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, folderMessage(args, MESSAGES.link));
    });

    test(`a file over 1 MiB under the skill folder is refused, listed or not (${mode})`, () => {
      const sb = makeSandbox();
      const listed = inputsOrg(sb, ["evals/files/big.bin"], {
        "evals/files/big.bin": "x".repeat(1024 * 1024 + 1),
      });
      const unlisted = inputsOrg(sb, [], { "references/big.md": "x".repeat(1024 * 1024 + 1) });

      for (const org of [listed, unlisted]) {
        const run = evals(sb, org, args);

        assert.equal(run.code, 1, run.out);
        assert.match(run.stderr, folderMessage(args, MESSAGES.large));
        assert.ok(!fs.existsSync(path.join(org, "dist")));
      }
    });
  }

  test("a file of exactly 1 MiB is accepted, and a link outside the skill folder is not this command's business", () => {
    const sb = makeSandbox();
    const org = inputsOrg(sb, ["evals/files/edge.bin"], {
      "evals/files/edge.bin": "x".repeat(1024 * 1024),
    });
    if (canSymlink(sb)) fs.symlinkSync(sb.dir("outside"), path.join(org, "docs-link"), "dir");

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
  });

  test("a link in the skill folder is refused by the unit of the schema too: a files entry that leaves the skill folder", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const secret = put(sb.dir("victim"), "secret.txt", "VICTIM-SECRET-CONTENT\n");
    const org = inputsOrg(sb, ["evals/files/in.txt", "evals/files/ok.txt"], {
      "evals/files/ok.txt": "ok\n",
    });
    fs.symlinkSync(secret, path.join(org, ...SKILL_DIR.split("/"), "evals", "files", "in.txt"));
    const skillDir = path.join(org, ...SKILL_DIR.split("/"));

    const result = validateEvals(
      fs.readFileSync(path.join(skillDir, "evals", "evals.json"), "utf8"),
      { file: "evals/evals.json", skillDir, skillName: "alpha" },
    );

    assert.equal(result.evals, undefined);
    assert.deepEqual(
      result.violations.map((v) => `${v.path} ${v.message}`),
      ['$.evals[0].files[0] "evals/files/in.txt" is a link that leaves the skill directory'],
    );
  });

  test("a files entry that is a link staying inside the skill folder is accepted by the schema (the author command refuses it earlier)", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
    const org = inputsOrg(sb, ["evals/files/in.txt"], { "evals/real.txt": "real\n" });
    const skillDir = path.join(org, ...SKILL_DIR.split("/"));
    fs.mkdirSync(path.join(skillDir, "evals", "files"), { recursive: true });
    fs.symlinkSync("../real.txt", path.join(skillDir, "evals", "files", "in.txt"));

    const result = validateEvals(
      fs.readFileSync(path.join(skillDir, "evals", "evals.json"), "utf8"),
      { file: "evals/evals.json", skillDir, skillName: "alpha" },
    );

    assert.deepEqual(result.violations, []);
  });
});

describe("R2: a dist that is a symbolic link is refused, whatever it points at", () => {
  const targets: readonly (readonly [string, (sb: Sandbox) => string])[] = [
    ["the .git directory of the organization", () => ".git"],
    ["a skill source of the organization", () => SKILL_DIR],
    ["the organization directory itself", () => "."],
    ["a directory outside the organization", (sb) => sb.dir("outside")],
  ];
  for (const [label, target] of targets) {
    for (const args of [["alpha", "--mock"], ["alpha", "--mock", "--out", "dist/x"], ["alpha"]]) {
      test(`dist -> ${label}, ${args.slice(1).join(" ") || "no option"}: code 1, nothing written`, (t) => {
        const sb = makeSandbox();
        if (!canSymlink(sb)) return t.skip("symbolic links are not permitted here");
        const org = withSkill(sb);
        fs.symlinkSync(target(sb), path.join(org, "dist"), "dir");
        const before = treeSnapshot(org);

        const run = evals(sb, org, args);

        assert.equal(run.code, 1, run.out);
        assert.match(run.stderr, MESSAGES.dist);
        assert.deepEqual(
          treeSnapshot(org),
          before,
          ".git, the sources and the link are as they were",
        );
        assert.ok(fs.lstatSync(path.join(org, "dist")).isSymbolicLink());
      });
    }
  }
});

describe("R24: the caller's environment has no effect on a mock run", () => {
  test("a CREWRIG_* variable of the caller has no effect on a mock run", () => {
    const sb = makeSandbox();
    const quiet = withSkill(sb);
    const loud = withSkill(sb);

    const plain = evals(sb, quiet, ["alpha", "--mock"]);
    const noisy = evals(sb, loud, ["alpha", "--mock"], {
      env: {
        CREWRIG_USAGE_ROOT: sb.dir("usage"),
        CREWRIG_RELEASE_BASE_URL: "http://127.0.0.1:1",
        CREWRIG_TLS_CA: "/nonexistent",
        CREWRIG_SKILL_EVALS_MODEL: "x",
        SKILL_EVALS_CLAUDE_BIN: "/nonexistent",
        SKILL_EVALS_FORCE: "1",
      },
    });

    assert.equal(plain.code, 0, plain.out);
    assert.equal(noisy.code, 0, noisy.out);
    assert.equal(noisy.stdout, plain.stdout);
    assert.equal(noisy.stderr, plain.stderr);
    assert.deepEqual(listTree(loud), listTree(quiet));
  });
});

describe("R24, R2: the git environment of the author commands keeps the protections that run on every platform", () => {
  test("it pins the file-system monitor and the optional locks off, and nulls no configuration file", () => {
    // A null device is not a configuration path git reads on Windows: the global and system files stay as the user has them.
    assert.deepEqual(safeGitConfigEnv(), {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.fsmonitor",
      GIT_CONFIG_VALUE_0: "false",
      GIT_OPTIONAL_LOCKS: "0",
    });
  });

  test("a GIT_DIR of the caller does not steer a mock run", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);
    const other = sb.dir("other");
    git(sb, other, ["init", "-q", "-b", "main"]);

    const plain = evals(sb, org, ["alpha", "--mock"]);
    const steered = evals(sb, org, ["alpha", "--mock"], {
      env: { GIT_DIR: path.join(other, ".git") },
    });

    assert.equal(plain.code, 0, plain.out);
    assert.equal(steered.code, 0, steered.out);
    assert.equal(steered.stdout, plain.stdout);
  });
});

describe("R18: the closure of the archive", () => {
  test("run from an extracted archive, --mock works and prints what the checkout prints", () => {
    const sb = makeSandbox();
    const inCheckout = withSkill(sb);
    const inArchive = withSkill(sb);
    const version = extractArchive(sb, manifestArchive().file);

    const extracted = runAuthor(sb, "evals", version, inArchive, ["alpha", "--mock"]);
    const checkout = evals(sb, inCheckout, ["alpha", "--mock"]);

    assert.equal(extracted.code, 0, extracted.out);
    assert.equal(extracted.stdout, checkout.stdout);
    assert.equal(extracted.stderr, checkout.stderr);
    assert.deepEqual(listTree(inArchive), listTree(inCheckout));
    assert.ok(!path.resolve(version).startsWith(REPO));
    assert.ok(!fs.existsSync(path.join(version, "node_modules")));
  });

  const modules = [
    "scripts/lib/crewrig-cli/author/evals.ts",
    "scripts/lib/skill-evals/cli.ts",
    "scripts/lib/skill-evals/run.ts",
    "scripts/lib/skill-evals/select.ts",
    "scripts/lib/skill-evals/claude-child.ts",
    "scripts/lib/skill-evals/executor/mock.ts",
    "scripts/lib/skill-evals/report.ts",
    "scripts/lib/governance/git-run.ts",
    "scripts/lib/skill-evals/schema.ts",
  ];
  for (const module of modules) {
    test(`an archive without ${path.basename(module)} fails the run, naming it`, () => {
      const sb = makeSandbox();
      const org = withSkill(sb);
      const version = extractArchive(sb, manifestArchive().file);
      fs.rmSync(path.join(version, ...module.split("/")));
      const before = listTree(org);

      const run = runAuthor(sb, "evals", version, org, ["alpha", "--mock"]);

      assert.notEqual(run.code, 0, run.out);
      assert.ok(run.out.includes(path.basename(module)), run.out);
      assert.deepEqual(listTree(org), before, "nothing is written");
    });
  }
});
