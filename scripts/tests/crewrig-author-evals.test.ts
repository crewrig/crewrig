// crewrig-author-evals.test.ts — `node crewrig author evals` (spec 0320 R1, R2, R13, R18).
//
// The `author` dispatch of scripts/crewrig-cli.ts is not in the entry file yet, so every case runs the module
// `runAuthorEvals` as a real child process (author-rig.ts) in a per-test temporary tree with a temporary HOME and a
// controlled PATH. The cases that go through the launcher are added when the dispatch lands. The runs are `--mock`
// (the runner's own mock executor, no model) except the credential cases, which put a stand-in `claude` script on the
// temporary PATH: it records its argv and environment and never calls a model. The real `claude` is never reached.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";

import { stageJsYaml } from "../lib/framework-release/vendor.ts";
import {
  REPO,
  RAW_CONTROL,
  WINDOWS,
  canSymlink,
  commitAll,
  disposeSandboxes,
  extractArchive,
  git,
  listTree,
  makeIndexStale,
  makeOrg,
  makeSandbox,
  put,
  runAuthor,
  skillFiles,
  skillText,
  treeSnapshot,
  evalsText,
  type Outcome,
  type Sandbox,
} from "./lib/author-rig.ts";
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

      const run = evals(sb, org, args);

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

    const run = evals(sb, org, ["alpha", "--mock"]);

    assert.equal(run.code, 0, run.out);
  });
});

describe("R13: the preconditions are code 1", () => {
  test("a skill with no evals file: code 1 naming artifacts/<tier>/skills/<name>/evals/evals.json", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("alpha"), { git: true });

    const run = evals(sb, org, ["alpha", "--mock"]);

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

  // Obsolete under spec 0320 R24: a real run is refused before the runner, so the R32 guard is not reached from author
  // evals. Its own cases are in skill-evals-claude-child.test.ts. Kept skipped until a test of the refusal replaces it.
  test.skip("a runner precondition (a temporary directory inside HOME, code 3) is code 1 with the message escaped", (t) => {
    if (WINDOWS) return t.skip("Windows file names cannot hold control characters");
    const sb = makeSandbox();
    const org = withSkill(sb);
    const hostile = path.join(sb.home, "tmp\u001b[31m‮");
    fs.mkdirSync(hostile);

    const run = evals(sb, org, ["alpha"], { env: { TMPDIR: hostile } });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /inside|HOME|home/i);
    assert.match(run.stderr, /tmp\\x1b\[31m\\u202e/);
    assert.doesNotMatch(run.stdout + run.stderr, RAW_CONTROL);
  });

  test("a real run when Claude Code is not logged in is a precondition: code 1, no model call", (t) => {
    if (WINDOWS) return t.skip("the stand-in claude is a script with a shebang");
    const sb = makeSandbox();
    const org = realRunOrg(sb);
    const claude = writeSessionStub(sb.bin, { loggedIn: false }, "claude");

    const run = evals(sb, org, ["alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(
      readCalls(claude).filter((call) => call.kind !== "auth"),
      [],
    );
    assert.doesNotMatch(run.stdout + run.stderr, RAW_CONTROL);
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

  test("the skill evals file is not given a results file, with or without --mock", () => {
    const sb = makeSandbox();
    const org = withSkill(sb);

    evals(sb, org, ["alpha", "--mock"]);

    assert.ok(
      !fs.existsSync(
        path.join(org, "artifacts", "org", "skills", "alpha", "evals", "results.json"),
      ),
    );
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

/** An organization the stand-in `claude` can serve: a ticket branch, an origin, a usage script that exits 0. */
function realRunOrg(sb: Sandbox): string {
  const org = makeOrg(sb, {
    ...skillFiles("alpha", {
      files: { "evals/evals.json": evalsText("alpha"), "evals/files/in.txt": "in\n" },
    }),
    "scripts/usage-task.ts": "process.exit(0);\n",
  });
  git(sb, org, ["init", "-q", "-b", "feat/1-credentials"]);
  git(sb, org, ["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  commitAll(sb, org);
  return org;
}

describe("R13: the credential reaches the child's environment only", () => {
  const SENTINEL = "SENTINEL-oauth-token-0123456789";
  const KEY = "SENTINEL-api-key-9876543210";

  /** Every file of `root` whose bytes contain `needle`. */
  function filesHolding(root: string, needle: string, skip: (file: string) => boolean): string[] {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && !skip(full) && fs.readFileSync(full).includes(needle))
          found.push(full);
      }
    };
    walk(root);
    return found;
  }

  // Obsolete under spec 0320 R24: author evals passes no credential to the runner, and a real run is refused. Kept skipped
  // until a test of the refusal replaces these three.
  test.skip("the token is in the child's environment, never in an argument, a file under dist/, stdout or stderr", (t) => {
    if (WINDOWS) return t.skip("the stand-in claude is a script with a shebang");
    const sb = makeSandbox();
    const org = realRunOrg(sb);
    const claude = writeSessionStub(sb.bin, { loggedIn: true }, "claude");
    const decoy = writeSessionStub(sb.dir("decoy"), { loggedIn: true }, "decoy-claude.js");

    const run = evals(sb, org, ["alpha"], {
      env: {
        CLAUDE_CODE_OAUTH_TOKEN: SENTINEL,
        ANTHROPIC_API_KEY: KEY,
        CREWRIG_RELEASE_BASE_URL: "http://127.0.0.1:1",
        CREWRIG_USAGE_ROOT: sb.dir("usage"),
        SKILL_EVALS_CLAUDE_BIN: decoy,
      },
    });

    assert.equal(run.code, 0, run.out);
    const calls = readCalls(claude);
    assert.ok(
      calls.some((call) => call.kind === "executor"),
      "the stand-in ran an executor",
    );
    assert.ok(
      calls.some((call) => call.kind === "judge"),
      "the stand-in ran a judge",
    );
    assert.deepEqual(readCalls(decoy), [], "a runner test seam of the caller is not honoured");
    for (const call of calls) {
      assert.equal(call.env["CLAUDE_CODE_OAUTH_TOKEN"], SENTINEL, `${call.kind} gets the token`);
      assert.equal(call.env["ANTHROPIC_API_KEY"], undefined, `${call.kind}: no API key`);
      assert.deepEqual(
        Object.keys(call.env).filter((name) => /^(CREWRIG_|SKILL_EVALS_)/.test(name)),
        [],
        `${call.kind}: no CREWRIG_* and no seam`,
      );
      assert.ok(
        !call.argv.join("\0").includes(SENTINEL),
        `${call.kind}: the token is not an argument`,
      );
      assert.ok(!call.argv.join("\0").includes(KEY));
      assert.ok(!(call.input ?? "").includes(SENTINEL), `${call.kind}: nor an input`);
    }
    assert.ok(!run.out.includes(SENTINEL) && !run.out.includes(KEY));
    const skipCalls = (file: string): boolean => file.startsWith(sb.bin);
    assert.deepEqual(
      filesHolding(org, SENTINEL, skipCalls),
      [],
      "no file of the organization holds the token",
    );
    assert.deepEqual(filesHolding(org, KEY, skipCalls), []);
    assert.deepEqual(filesHolding(sb.tmp, SENTINEL, skipCalls), [], "no temporary file holds it");
    assert.ok(fs.existsSync(path.join(org, "dist", "evals", "alpha")));
    assert.ok(
      !listTree(org).some((rel) => rel.endsWith("results.json")),
      "no results.json is recorded",
    );
    assert.deepEqual(
      git(sb, org, ["status", "--porcelain"])
        .split("\n")
        .filter((line) => line !== "" && !line.startsWith("?? dist/")),
      [],
      "git sees nothing but dist/",
    );
    assert.equal(git(sb, org, ["diff", "--stat"]), "", "no tracked file changed");
  });

  test.skip("without a token the child gets none, and a token set to the empty string is not passed", (t) => {
    if (WINDOWS) return t.skip("the stand-in claude is a script with a shebang");
    const sb = makeSandbox();
    const org = realRunOrg(sb);
    const claude = writeSessionStub(sb.bin, { loggedIn: true }, "claude");

    const run = evals(sb, org, ["alpha"], { env: { CLAUDE_CODE_OAUTH_TOKEN: "" } });

    assert.equal(run.code, 0, run.out);
    for (const call of readCalls(claude)) {
      assert.equal(call.env["CLAUDE_CODE_OAUTH_TOKEN"], undefined);
    }
  });

  test.skip("the HOME and the PATH the child sees are the sandbox's, never the caller's", (t) => {
    if (WINDOWS) return t.skip("the stand-in claude is a script with a shebang");
    const sb = makeSandbox();
    const org = realRunOrg(sb);
    const claude = writeSessionStub(sb.bin, { loggedIn: true }, "claude");

    const run = evals(sb, org, ["alpha"]);

    assert.equal(run.code, 0, run.out);
    for (const call of readCalls(claude)) {
      assert.equal(call.env["HOME"], sb.home);
      assert.ok(String(call.env["PATH"]).startsWith(sb.bin));
    }
  });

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
