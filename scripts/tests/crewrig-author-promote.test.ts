// crewrig-author-promote.test.ts — `node crewrig author promote` (spec 0320 R1, R2, R15, R18).
//
// The `author` dispatch of scripts/crewrig-cli.ts is not in the entry file yet, so every case runs the module
// `runAuthorPromote` as a real child process (the runner of author-rig.ts imports it from a version root and prints what
// it writes), against real organization directories and real git repositories in per-test temporary trees, with a
// temporary HOME and a controlled PATH. The cases that go through the launcher (`node crewrig author promote ...`) are
// added when the dispatch lands. Nothing is mocked: the closure proof runs the same module from a per-test extraction
// of an archive built from scripts/lib/framework-release/manifest.txt alone, and removes a listed module to show that
// the run then fails naming it.
//
// What the tests do not reach: the second look just before the rename (`relisted`) and a destination that appears
// between two checks cannot be injected from outside, and the module exposes no seam for it; a realpath that differs from
// the expected path without a link on the way needs a junction or a bind mount that a fixture cannot build on every
// platform, so the link cases stand for it.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";

import { stageJsYaml } from "../lib/framework-release/vendor.ts";
import {
  REPO,
  RAW_CONTROL,
  WINDOWS,
  agentText,
  canMkfifo,
  canSymlink,
  commandText,
  commitAll,
  digest,
  disposeSandboxes,
  evalsText,
  extractArchive,
  git,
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
  type Outcome,
  type Sandbox,
} from "./lib/author-rig.ts";
import { manifestArchive } from "./lib/launcher-rig.ts";
import { CLIS, parseCommandArguments } from "../lib/crewrig-cli/command-args.ts";

before(() => {
  stageJsYaml(REPO);
});
afterEach(() => disposeSandboxes());
after(() => disposeSandboxes());

type Type = "skill" | "agent" | "command";
const TYPES: readonly Type[] = ["skill", "agent", "command"];
const DIRECTORY: Record<Type, string> = {
  skill: "skills",
  agent: "agents",
  command: "commands",
};

const promote = (
  sb: Sandbox,
  org: string,
  args: readonly string[],
  options: Parameters<typeof runAuthor>[5] = {},
): Outcome => runAuthor(sb, "promote", REPO, org, args, options);

const check = (sb: Sandbox, org: string, args: readonly string[] = []): Outcome =>
  runAuthor(sb, "check", REPO, org, args);

/** The directory entry of a component of `tier`, relative to the organization directory. */
const rootOf = (tier: string, type: Type, name: string): string =>
  `artifacts/${tier}/${DIRECTORY[type]}/${name}${type === "command" ? ".md" : ""}`;

/** A description of exactly `length` characters that still carries a `Use when` clause. */
const described = (length: number): string => `Use when needed. ${"a".repeat(length - 17)}`;

const BODY = "Run scripts/run.sh and read references/deep/guide.md.";
const BLOB = Buffer.from(Array.from({ length: 256 }, (_, index) => index));

/** The files of one valid component: nested files for a skill and an agent, so the move is seen to carry them whole. */
function component(type: Type, name: string, tier = "community"): Record<string, string> {
  const root = rootOf(tier, type, name);
  if (type === "skill") {
    return skillFiles(
      name,
      {
        body: BODY,
        files: {
          "evals/evals.json": evalsText(name),
          "scripts/run.sh": "#!/bin/sh\necho hi\r\n",
          "references/deep/guide.md": "# Guide\n",
        },
      },
      tier,
    );
  }
  if (type === "agent") {
    return {
      [`${root}/AGENT.md`]: agentText(name),
      [`${root}/notes/extra.txt`]: "extra\n",
    };
  }
  return { [root]: commandText(name) };
}

/** The binary file and the executable bit that a text fixture cannot carry; written after `makeOrg`. */
function decorate(org: string, type: Type, name: string): void {
  if (type !== "skill") return;
  const root = rootOf("community", "skill", name);
  put(org, `${root}/assets/blob.bin`, BLOB);
  if (!WINDOWS) fs.chmodSync(path.join(org, `${root}/scripts/run.sh`), 0o755);
}

/** An organization directory with the community component(s) and `extra` files; committed when `committed`. */
function orgWith(
  sb: Sandbox,
  components: readonly (readonly [Type, string])[],
  extra: Record<string, string | Buffer> = {},
  committed = false,
): string {
  const files: Record<string, string | Buffer> = { ...extra };
  for (const [type, name] of components) Object.assign(files, component(type, name));
  const org = makeOrg(sb, files);
  for (const [type, name] of components) decorate(org, type, name);
  if (committed) commitAll(sb, org);
  return org;
}

/** `git push -u` to a bare repository of the sandbox, so that the branch has an upstream (the base of the versions check). */
function addUpstream(sb: Sandbox, org: string): void {
  const remote = path.join(sb.dir("remote"), "org.git");
  git(sb, sb.root, ["init", "-q", "--bare", "-b", "main", remote]);
  git(sb, org, ["remote", "add", "origin", remote]);
  git(sb, org, ["push", "-q", "-u", "origin", "main"]);
}

type Snapshot = Record<string, string>;

/** The snapshot `before` with the paths of `from` moved to `to`. */
function moved(before: Snapshot, from: string, to: string): Snapshot {
  const out: Snapshot = {};
  for (const [key, value] of Object.entries(before)) {
    if (key === from) out[to] = value;
    else if (key.startsWith(`${from}/`)) out[`${to}${key.slice(from.length)}`] = value;
    else out[key] = value;
  }
  return out;
}

/** True when this file system treats `a` and `A` as one name (the default of macOS and Windows). */
function foldsCase(sb: Sandbox): boolean {
  const dir = sb.dir("fold");
  fs.writeFileSync(path.join(dir, "a"), "");
  return fs.existsSync(path.join(dir, "A"));
}

const lines = (text: string): string[] => text.split("\n").filter((line) => line !== "");
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The three next steps, and no `task` target, no path of the CrewRig repository. */
function assertNextSteps(out: string): void {
  assert.match(out, /Next steps:/);
  assert.match(
    out,
    /1\. Run `node crewrig build`, then `node crewrig components`, which writes or refreshes/,
  );
  assert.match(out, /2\. Commit the move for review\./);
  assert.match(
    out,
    /3\. Run `node crewrig setup --cli <cli>` again, with <cli> one of claude, gemini, copilot or antigravity: its install record removes the sandbox placement/,
  );
  assert.doesNotMatch(
    out,
    /\btask\b|ci:|docs\/|specs\/|AGENTS\.md|scripts\/|artifacts\/(core|library)/,
  );
  assert.ok(!out.includes(REPO));
  assert.doesNotMatch(out, RAW_CONTROL);
}

/** A successful promotion of `name`: the move, and nothing else, whole and byte for byte (`.git` included). */
function assertPromoted(org: string, type: Type, name: string, before: Snapshot): void {
  const from = rootOf("community", type, name);
  const to = rootOf("org", type, name);
  const after = treeSnapshot(org);
  for (const dir of ["artifacts/org", `artifacts/org/${DIRECTORY[type]}`]) {
    if (!(dir in before)) {
      assert.match(after[dir] ?? "", /^dir /, `${dir} is created`);
      delete after[dir];
    }
  }
  assert.deepEqual(after, moved(before, from, to));
  assert.ok(!fs.existsSync(path.join(org, from)), "no copy remains in the sandbox tier");
}

describe("R15: a component moves whole, byte for byte, and nothing else changes", () => {
  for (const type of TYPES) {
    test(`${type}: moved with its nested files and modes, the source gone, the rest of the tree (.git included) identical`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], component("skill", "other", "org"), true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha"], { spawned: true });

      assert.equal(run.code, 0, run.out);
      assertPromoted(org, type, "alpha", before);
      assert.match(
        run.stdout,
        new RegExp(
          `Promoted ${type} alpha: ${escapeRe(rootOf("community", type, "alpha"))} -> ${escapeRe(rootOf("org", type, "alpha"))}`,
        ),
      );
      assertNextSteps(run.out);
      assert.equal(run.stderr, "");
    });
  }

  test("a skill keeps its binary file, its CRLF line and its executable bit", (t) => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]]);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 0, run.out);
    const root = path.join(org, rootOf("org", "skill", "alpha"));
    assert.ok(fs.readFileSync(path.join(root, "assets", "blob.bin")).equals(BLOB));
    assert.equal(
      fs.readFileSync(path.join(root, "scripts", "run.sh"), "utf8"),
      "#!/bin/sh\necho hi\r\n",
    );
    if (WINDOWS) return t.diagnostic("the executable bit is not checked on Windows");
    assert.equal(fs.statSync(path.join(root, "scripts", "run.sh")).mode & 0o777, 0o755);
  });

  for (const type of TYPES) {
    test(`${type}: artifacts/org/ and its type directory are created when absent (absence is not an error)`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], {}, true);
      const before = treeSnapshot(org);
      assert.ok(!("artifacts/org" in before));

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 0, run.out);
      assertPromoted(org, type, "alpha", before);
    });

    test(`${type}: with artifacts/org/ present and the type directory absent, only the type directory is created`, () => {
      const sb = makeSandbox();
      const otherType = type === "skill" ? "agent" : "skill";
      const org = orgWith(sb, [[type, "alpha"]], component(otherType, "kept", "org"), true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 0, run.out);
      assertPromoted(org, type, "alpha", before);
    });

    test(`${type}: next to another component of the destination, that component is untouched`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], component(type, "beta", "org"), true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 0, run.out);
      assertPromoted(org, type, "alpha", before);
    });
  }

  test("an agent and a skill of the same name are not a collision: each promotes", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [
      ["skill", "same"],
      ["agent", "same"],
    ]);

    const first = promote(sb, org, ["skill", "same"]);
    const second = promote(sb, org, ["agent", "same"]);

    assert.equal(first.code, 0, first.out);
    assert.equal(second.code, 0, second.out);
    assert.ok(fs.existsSync(path.join(org, rootOf("org", "skill", "same"), "SKILL.md")));
    assert.ok(fs.existsSync(path.join(org, rootOf("org", "agent", "same"), "AGENT.md")));
    assert.ok(!fs.existsSync(path.join(org, "artifacts", "community", "skills", "same")));
    assert.ok(!fs.existsSync(path.join(org, "artifacts", "community", "agents", "same")));
  });

  test("a promotion by move: the next `author check` reports no version error and git sees renames", () => {
    const sb = makeSandbox();
    const org = orgWith(
      sb,
      [["skill", "alpha"]],
      { ...component("skill", "touched", "org") },
      true,
    );
    addUpstream(sb, org);
    // The check is live: an organization skill edited without a bump is an error against the same base.
    put(org, "artifacts/org/skills/touched/SKILL.md", skillText("touched", { body: "Changed." }));
    git(sb, org, ["commit", "-q", "-a", "-m", "touch", "--allow-empty"]);
    const base = git(sb, org, ["rev-parse", "HEAD"]);
    put(org, "artifacts/org/skills/touched/SKILL.md", skillText("touched", { body: "Again." }));
    const control = check(sb, org, ["--base", base]);
    assert.match(control.stdout, /\[version-not-bumped\]/, control.out);
    fs.writeFileSync(
      path.join(org, "artifacts/org/skills/touched/SKILL.md"),
      skillText("touched", { body: "Changed." }),
    );

    const run = promote(sb, org, ["skill", "alpha"]);
    const after = check(sb, org, ["--base", base]);

    assert.equal(run.code, 0, run.out);
    assert.equal(after.code, 0, after.out);
    assert.doesNotMatch(after.stdout, /version-not-bumped/);
    assert.doesNotMatch(after.stdout, /versions: skipped/);
    git(sb, org, ["add", "-A"]);
    git(sb, org, ["commit", "-q", "-m", "promote alpha"]);
    const status = git(sb, org, ["show", "-M", "--name-status", "--format=", "HEAD"]);
    const renames = lines(status).filter((line) => line.startsWith("R100"));
    assert.equal(renames.length, 5, status);
    assert.ok(
      lines(status).every((line) => line.startsWith("R100")),
      status,
    );
    assert.ok(
      renames.every((line) => line.includes("artifacts/community/skills/alpha/")),
      status,
    );
    assert.ok(
      renames.every((line) => line.includes("artifacts/org/skills/alpha/")),
      status,
    );
  });
});

describe("R15 (c): --dry-run prints the move and creates nothing", () => {
  for (const type of TYPES) {
    test(`${type}: code 0, the move and the next steps printed, no directory created, the tree identical`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], {}, true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha", "--dry-run"]);

      assert.equal(run.code, 0, run.out);
      assert.equal(
        run.stdout.includes(
          `Dry run: would move ${rootOf("community", type, "alpha")} to ${rootOf("org", type, "alpha")}; nothing was written.`,
        ),
        true,
        run.out,
      );
      assertNextSteps(run.out);
      assert.ok(!fs.existsSync(path.join(org, "artifacts", "org")), "no artifacts/org");
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("--dry-run in front of the positionals is the same, and a dry run still refuses when a check reports an error", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {}, true);
    put(
      org,
      "artifacts/community/skills/alpha/SKILL.md",
      skillText("alpha", { description: described(1025) }),
    );
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["--dry-run", "skill", "alpha"], { spawned: true });

    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.stdout, /Dry run/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a dry run refuses a destination that exists, as the real run does", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], component("skill", "alpha", "org"), true);
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha", "--dry-run"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/org\/skills\/alpha already exists/);
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R1: the arguments are decided before any I/O (code 2, nothing written)", () => {
  const refusals: readonly (readonly [string, readonly string[], RegExp])[] = [
    ["an unknown option", ["skill", "alpha", "--nope"], /unknown option/],
    ["a short unknown option", ["skill", "alpha", "-x"], /unknown option/],
    ["--org-dir without a value", ["skill", "alpha", "--org-dir"], /--org-dir needs a value/],
    [
      "--org-dir with an empty value",
      ["skill", "alpha", "--org-dir", ""],
      /--org-dir needs a value/,
    ],
    [
      "--org-dir followed by an option",
      ["skill", "alpha", "--org-dir", "--dry-run"],
      /--org-dir needs a value/,
    ],
    [
      "--org-dir given twice",
      ["skill", "alpha", "--org-dir", ".", "--org-dir", "."],
      /--org-dir is given twice/,
    ],
    [
      "--dry-run given twice",
      ["skill", "alpha", "--dry-run", "--dry-run"],
      /--dry-run is given twice/,
    ],
    ["a bad type", ["plugin", "alpha"], /the type is skill, agent or command/],
    ["a type in capitals", ["Skill", "alpha"], /the type is skill, agent or command/],
    ["no positional at all", [], /a type and a name are required/],
    ["a type without a name", ["skill"], /a type and a name are required/],
    ["only options", ["--dry-run"], /a type and a name are required/],
    ["an extra positional", ["skill", "alpha", "beta"], /give exactly one type and one name/],
  ];
  for (const [label, args, message] of refusals) {
    test(`${label}: code 2, usage on stderr, no stdout, nothing written`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["skill", "alpha"]], {}, true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, args, { spawned: true });

      assert.equal(run.code, 2, run.out);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, message);
      assert.match(run.stderr, /usage: node crewrig author promote <skill\|agent\|command> <name>/);
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("a usage error wins over an organization directory that is not one (code 2, not 1)", () => {
    const sb = makeSandbox();
    const empty = sb.dir("not-an-org");

    const run = promote(sb, empty, ["skill"]);

    assert.equal(run.code, 2, run.out);
    assert.deepEqual(fs.readdirSync(empty), []);
  });

  test("a directory that is not an organization directory: code 1 naming the file, nothing written", () => {
    const sb = makeSandbox();
    const empty = sb.dir("not-an-org");

    const run = promote(sb, empty, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /crewrig\.config\.toml is missing/);
    assert.deepEqual(fs.readdirSync(empty), []);
  });

  test("--org-dir names the organization directory, wherever the command runs", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]]);
    const elsewhere = sb.dir("elsewhere");

    const run = promote(sb, org, ["skill", "alpha", "--org-dir", org], {
      cwd: elsewhere,
    });

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(org, rootOf("org", "skill", "alpha"), "SKILL.md")));
    assert.deepEqual(fs.readdirSync(elsewhere), []);
  });

  const names: readonly (readonly [string, string, RegExp])[] = [
    ["an empty name", "", /it is empty/],
    ["a double dot", "..", /use A-Z, a-z, 0-9/],
    ["a single dot", ".", /use A-Z, a-z, 0-9/],
    ["a slash", "a/b", /use A-Z, a-z, 0-9/],
    ["a backslash", "a\\b", /use A-Z, a-z, 0-9/],
    ["a parent path", "../x", /use A-Z, a-z, 0-9/],
    ["a leading dash", "-a", /unknown option/],
    ["a leading dot", ".a", /use A-Z, a-z, 0-9/],
    ["a leading underscore", "_a", /use A-Z, a-z, 0-9/],
    ["a trailing dot", "a.", /ends with a dot/],
    ["a trailing space", "a ", /use A-Z, a-z, 0-9/],
    ["a leading space", " a", /use A-Z, a-z, 0-9/],
    ["a colon", "a:b", /use A-Z, a-z, 0-9/],
    ["a non-ASCII letter", "café", /use A-Z, a-z, 0-9/],
    ["an escape character", "a\u001b[31mb", /use A-Z, a-z, 0-9/],
    ["a line break", "a\nb", /use A-Z, a-z, 0-9/],
    ["a DEL character", "a\u007fb", /use A-Z, a-z, 0-9/],
    ["a bidirectional override", "a‮b", /use A-Z, a-z, 0-9/],
    ["a bidirectional mark", "a‏b", /use A-Z, a-z, 0-9/],
    ["CON", "CON", /reserved device name/],
    ["con in lower case", "con", /reserved device name/],
    ["nul.txt", "nul.txt", /reserved device name/],
    ["NUL.TXT", "NUL.TXT", /reserved device name/],
    ["COM1", "COM1", /reserved device name/],
    ["com9", "com9", /reserved device name/],
    ["LPT9", "LPT9", /reserved device name/],
    ["lpt1.cmd", "lpt1.cmd", /reserved device name/],
    ["PRN", "PRN", /reserved device name/],
    ["aux", "aux", /reserved device name/],
  ];
  for (const [label, name, message] of names) {
    for (const type of ["skill", "command"] as const) {
      test(`${label} as a ${type} name: code 2, the name printed escaped on one line, nothing written`, () => {
        const sb = makeSandbox();
        const org = orgWith(sb, [["skill", "alpha"]], {}, true);
        const before = treeSnapshot(org);

        const run = promote(sb, org, [type, name]);

        assert.equal(run.code, 2, run.out);
        assert.equal(run.stdout, "");
        assert.match(run.stderr, message);
        assert.doesNotMatch(run.out, RAW_CONTROL);
        assert.equal(lines(run.stderr).length, 1, "one line");
        assert.deepEqual(treeSnapshot(org), before);
      });
    }
  }

  test("a control or bidirectional character of a name is printed as an escape, never raw", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]]);

    const run = promote(sb, org, ["skill", "x\u001b[31m‮‏y"]);

    assert.equal(run.code, 2, run.out);
    assert.ok(!run.stderr.includes("\u001b"));
    assert.ok(!run.stderr.includes("‮"));
    assert.ok(!run.stderr.includes("‏"));
    assert.match(run.stderr, /x\\u001b\[31m\\u202e\\u200fy|x\\x1b\[31m/i);
  });

  const allowed = ["a".repeat(128), "COM10", "CONSOLE", "v1.2_x-y", "A", "9lives"];
  for (const name of allowed) {
    test(`the name ${name.length > 20 ? `of ${name.length} characters` : name} is a valid name`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["command", name]]);

      const run = promote(sb, org, ["command", name, "--dry-run"]);

      assert.equal(run.code, 0, run.out);
    });
  }
});

describe("R15 (a): the source", () => {
  const missing: readonly (readonly [string, Type, (sb: Sandbox) => string])[] = [
    ["no community tier at all", "skill", (sb) => makeOrg(sb, {})],
    ["a community tier without the type directory", "agent", (sb) => orgWith(sb, [["skill", "x"]])],
    ["an absent skill", "skill", (sb) => orgWith(sb, [["skill", "other"]])],
    ["an absent agent", "agent", (sb) => orgWith(sb, [["agent", "other"]])],
    ["an absent command", "command", (sb) => orgWith(sb, [["command", "other"]])],
    [
      "a skill directory without SKILL.md",
      "skill",
      (sb) => makeOrg(sb, { "artifacts/community/skills/alpha/notes.md": "x\n" }),
    ],
    [
      "an agent directory without AGENT.md",
      "agent",
      (sb) => makeOrg(sb, { "artifacts/community/agents/alpha/notes.md": "x\n" }),
    ],
    [
      "a skill that is a file where a directory is expected",
      "skill",
      (sb) =>
        makeOrg(sb, {
          "artifacts/community/skills/alpha": "not a directory\n",
        }),
    ],
    [
      "an agent that is a file where a directory is expected",
      "agent",
      (sb) =>
        makeOrg(sb, {
          "artifacts/community/agents/alpha": "not a directory\n",
        }),
    ],
    [
      "a command that is a directory where a file is expected",
      "command",
      (sb) => makeOrg(sb, { "artifacts/community/commands/alpha.md/x.txt": "x\n" }),
    ],
    [
      "a skill that exists in the other tier only",
      "skill",
      (sb) => makeOrg(sb, component("skill", "alpha", "org")),
    ],
    [
      "a command named alpha.md.md",
      "command",
      (sb) =>
        makeOrg(sb, {
          "artifacts/community/commands/alpha.md.md": commandText("alpha"),
        }),
    ],
  ];
  for (const [label, type, build] of missing) {
    test(`${label}: code 1 naming the source, nothing written`, () => {
      const sb = makeSandbox();
      const org = build(sb);
      commitAll(sb, org);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.ok(
        run.stderr.includes(
          `${rootOf("community", type, "alpha")} does not exist. Nothing was written.`,
        ),
        run.stderr,
      );
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("a missing source is reported before a link, a destination that exists and a collision", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...component("skill", "alpha", "org"),
      "artifacts/community/commands/alpha.md": commandText("alpha"),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/community\/skills\/alpha does not exist/);
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R15 (a): no link, on the path or inside the component (0315 R16)", () => {
  /** Move `rel` out of the organization directory into `outside` and put a link to it in its place. */
  function relink(org: string, outside: string, rel: string): string {
    const here = path.join(org, ...rel.split("/"));
    const there = path.join(outside, rel.replaceAll("/", "__"));
    fs.renameSync(here, there);
    fs.symlinkSync(there, here, fs.statSync(there).isDirectory() ? "dir" : "file");
    return there;
  }

  interface LinkCase {
    readonly label: string;
    readonly type: Type;
    /** Builds the link; returns the path the message must name. */
    readonly build: (org: string, outside: string) => string;
    /** The message names it as inside the component, rather than on the way to it. */
    readonly inside?: boolean;
  }
  const comm = (type: Type, name = "alpha"): string => rootOf("community", type, name);
  const cases: readonly LinkCase[] = [
    {
      label: "artifacts",
      type: "skill",
      build: (org, out) => (relink(org, out, "artifacts"), "artifacts"),
    },
    {
      label: "artifacts/community",
      type: "skill",
      build: (org, out) => (relink(org, out, "artifacts/community"), "artifacts/community"),
    },
    {
      label: "the skills directory",
      type: "skill",
      build: (org, out) => (
        relink(org, out, "artifacts/community/skills"),
        "artifacts/community/skills"
      ),
    },
    {
      label: "the agents directory",
      type: "agent",
      build: (org, out) => (
        relink(org, out, "artifacts/community/agents"),
        "artifacts/community/agents"
      ),
    },
    {
      label: "the commands directory",
      type: "command",
      build: (org, out) => (
        relink(org, out, "artifacts/community/commands"),
        "artifacts/community/commands"
      ),
    },
    {
      label: "the skill directory",
      type: "skill",
      build: (org, out) => (relink(org, out, comm("skill")), comm("skill")),
    },
    {
      label: "the agent directory",
      type: "agent",
      build: (org, out) => (relink(org, out, comm("agent")), comm("agent")),
    },
    {
      label: "the command file",
      type: "command",
      build: (org, out) => (relink(org, out, comm("command")), comm("command")),
    },
    {
      label: "a dangling link in place of the skill directory",
      type: "skill",
      build: (org) => {
        const here = path.join(org, comm("skill"));
        fs.rmSync(here, { recursive: true });
        fs.symlinkSync(path.join(org, "gone"), here, "dir");
        return comm("skill");
      },
    },
    {
      label: "a dangling link in place of the command file",
      type: "command",
      build: (org) => {
        const here = path.join(org, comm("command"));
        fs.rmSync(here);
        fs.symlinkSync(path.join(org, "gone.md"), here, "file");
        return comm("command");
      },
    },
    {
      label: "SKILL.md",
      type: "skill",
      inside: true,
      build: (org, out) => (
        relink(org, out, `${comm("skill")}/SKILL.md`),
        `${comm("skill")}/SKILL.md`
      ),
    },
    {
      label: "AGENT.md",
      type: "agent",
      inside: true,
      build: (org, out) => (
        relink(org, out, `${comm("agent")}/AGENT.md`),
        `${comm("agent")}/AGENT.md`
      ),
    },
    {
      label: "a nested file of a skill",
      type: "skill",
      inside: true,
      build: (org, out) => (
        relink(org, out, `${comm("skill")}/references/deep/guide.md`),
        `${comm("skill")}/references/deep/guide.md`
      ),
    },
    {
      label: "a nested directory of a skill",
      type: "skill",
      inside: true,
      build: (org, out) => (
        relink(org, out, `${comm("skill")}/references/deep`),
        `${comm("skill")}/references/deep`
      ),
    },
    {
      label: "a nested file of an agent",
      type: "agent",
      inside: true,
      build: (org, out) => (
        relink(org, out, `${comm("agent")}/notes/extra.txt`),
        `${comm("agent")}/notes/extra.txt`
      ),
    },
    {
      label: "a dangling link inside a skill",
      type: "skill",
      inside: true,
      build: (org) => {
        fs.symlinkSync(
          path.join(org, "gone"),
          path.join(org, `${comm("skill")}/scripts/gone`),
          "file",
        );
        return `${comm("skill")}/scripts/gone`;
      },
    },
  ];
  for (const { label, type, build, inside } of cases) {
    test(`a link at ${label}: code 1 naming it, nothing written, nothing written through the link`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("this process cannot create a symbolic link");
      const org = orgWith(sb, [[type, "alpha"]], {}, true);
      const outside = sb.dir("outside");
      const linked = build(org, outside);
      const before = treeSnapshot(org);
      const beyond = treeSnapshot(outside);

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.match(
        run.stderr,
        new RegExp(
          `${escapeRe(linked)} is a symbolic link or a junction${inside === true ? " inside the component" : "; a component is not moved through a link"}\\. Nothing was written\\.`,
        ),
      );
      assert.deepEqual(treeSnapshot(org), before);
      assert.deepEqual(treeSnapshot(outside), beyond);
      assert.ok(!fs.existsSync(path.join(org, "artifacts", "org")) || label === "artifacts");
    });
  }

  test("a link whose name holds control and bidirectional characters is named escaped", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this process cannot create a symbolic link");
    const org = orgWith(sb, [["skill", "alpha"]]);
    const hostile = "scripts/l\u001b[31m‮ink";
    try {
      fs.symlinkSync(
        path.join(org, "gone"),
        path.join(org, comm("skill"), ...hostile.split("/")),
        "file",
      );
    } catch {
      return t.skip("this file system refuses such a name");
    }

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.out, RAW_CONTROL);
    assert.match(run.stderr, /scripts\/l\\x1b\[31m\\u202eink is a symbolic link/);
  });

  test("a link on the way beats a destination that exists", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this process cannot create a symbolic link");
    const org = orgWith(sb, [["skill", "alpha"]], component("skill", "alpha", "org"));
    relink(org, sb.dir("outside"), comm("skill"));
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/community\/skills\/alpha is a symbolic link/);
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R15 (a): the destination exists, or a link is on its path", () => {
  const exists: readonly (readonly [string, Type, Record<string, string>])[] = [
    ["a skill directory", "skill", component("skill", "alpha", "org")],
    ["an empty skill directory", "skill", { "artifacts/org/skills/alpha/.keep": "" }],
    ["a file named like the skill", "skill", { "artifacts/org/skills/alpha": "a file\n" }],
    ["an agent directory", "agent", component("agent", "alpha", "org")],
    ["a file named like the agent", "agent", { "artifacts/org/agents/alpha": "a file\n" }],
    ["a command file", "command", component("command", "alpha", "org")],
    [
      "a directory named like the command file",
      "command",
      { "artifacts/org/commands/alpha.md/x": "x\n" },
    ],
  ];
  for (const [label, type, files] of exists) {
    test(`${label}: code 1 naming the destination, no overwrite, no merge, nothing written`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], files, true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.ok(
        run.stderr.includes(
          `${rootOf("org", type, "alpha")} already exists; a promotion never overwrites or merges. Nothing was written.`,
        ),
        run.stderr,
      );
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  interface DestinationLink {
    readonly label: string;
    readonly type: Type;
    readonly build: (org: string, outside: string) => string;
  }
  const dest = (type: Type): string => rootOf("org", type, "alpha");
  const linkCases: readonly DestinationLink[] = [
    {
      label: "artifacts/org to a directory",
      type: "skill",
      build: (org, out) => (
        fs.symlinkSync(out, path.join(org, "artifacts", "org"), "dir"),
        "artifacts/org"
      ),
    },
    {
      label: "artifacts/org to nothing (dangling)",
      type: "skill",
      build: (org, out) => (
        fs.symlinkSync(path.join(out, "gone"), path.join(org, "artifacts", "org"), "dir"),
        "artifacts/org"
      ),
    },
    {
      label: "artifacts/org/skills to a directory",
      type: "skill",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org"), { recursive: true });
        fs.symlinkSync(out, path.join(org, "artifacts", "org", "skills"), "dir");
        return "artifacts/org/skills";
      },
    },
    {
      label: "artifacts/org/agents to a directory",
      type: "agent",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org"), { recursive: true });
        fs.symlinkSync(out, path.join(org, "artifacts", "org", "agents"), "dir");
        return "artifacts/org/agents";
      },
    },
    {
      label: "artifacts/org/commands to nothing (dangling)",
      type: "command",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org"), { recursive: true });
        fs.symlinkSync(
          path.join(out, "gone"),
          path.join(org, "artifacts", "org", "commands"),
          "dir",
        );
        return "artifacts/org/commands";
      },
    },
    {
      label: "the skill destination to a directory",
      type: "skill",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "skills"), {
          recursive: true,
        });
        fs.symlinkSync(out, path.join(org, dest("skill")), "dir");
        return dest("skill");
      },
    },
    {
      label: "the skill destination to nothing (dangling)",
      type: "skill",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "skills"), {
          recursive: true,
        });
        fs.symlinkSync(path.join(out, "gone"), path.join(org, dest("skill")), "dir");
        return dest("skill");
      },
    },
    {
      label: "the agent destination to a directory",
      type: "agent",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "agents"), {
          recursive: true,
        });
        fs.symlinkSync(out, path.join(org, dest("agent")), "dir");
        return dest("agent");
      },
    },
    {
      label: "the command destination to a file",
      type: "command",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "commands"), {
          recursive: true,
        });
        fs.writeFileSync(path.join(out, "target.md"), "x\n");
        fs.symlinkSync(path.join(out, "target.md"), path.join(org, dest("command")), "file");
        return dest("command");
      },
    },
    {
      label: "the command destination to nothing (dangling)",
      type: "command",
      build: (org, out) => {
        fs.mkdirSync(path.join(org, "artifacts", "org", "commands"), {
          recursive: true,
        });
        fs.symlinkSync(path.join(out, "gone.md"), path.join(org, dest("command")), "file");
        return dest("command");
      },
    },
  ];
  for (const { label, type, build } of linkCases) {
    test(`a link at ${label}: code 1 naming it, nothing written, nothing written through it`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("this process cannot create a symbolic link");
      const org = orgWith(sb, [[type, "alpha"]], {}, true);
      const outside = sb.dir("outside");
      const linked = build(org, outside);
      const before = treeSnapshot(org);
      const beyond = treeSnapshot(outside);

      const run = promote(sb, org, [type, "alpha"]);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.match(
        run.stderr,
        new RegExp(
          `${escapeRe(linked)} is a symbolic link or a junction on the destination path\\. Nothing was written\\.`,
        ),
      );
      assert.deepEqual(treeSnapshot(org), before);
      assert.deepEqual(treeSnapshot(outside), beyond);
    });
  }
});

describe("R15 (a): a name collision is decided by name, not by what the file system folds", () => {
  interface Collision {
    readonly label: string;
    readonly type: Type;
    readonly name: string;
    /** Files already there, besides the community source. */
    readonly existing: Record<string, string>;
    /** The entry the message must name. */
    readonly entry: string;
    /** The destination path itself may fold to the entry on a file system that folds case: then `already exists` is also right. */
    readonly folded?: boolean;
  }
  const kelvin = "K";
  const cases: readonly Collision[] = [
    {
      label: "Foo against foo (skill)",
      type: "skill",
      name: "foo",
      existing: component("skill", "Foo", "org"),
      entry: "artifacts/org/skills/Foo",
      folded: true,
    },
    {
      label: "foo against Foo (skill)",
      type: "skill",
      name: "Foo",
      existing: component("skill", "foo", "org"),
      entry: "artifacts/org/skills/foo",
      folded: true,
    },
    {
      label: "FOO against foo (agent)",
      type: "agent",
      name: "foo",
      existing: component("agent", "FOO", "org"),
      entry: "artifacts/org/agents/FOO",
      folded: true,
    },
    {
      label: "Foo.md against foo (command)",
      type: "command",
      name: "foo",
      existing: component("command", "Foo", "org"),
      entry: "artifacts/org/commands/Foo.md",
      folded: true,
    },
    {
      label: "KELVIN SIGN against k (skill)",
      type: "skill",
      name: "kit",
      existing: { [`artifacts/org/skills/${kelvin}it/keep.txt`]: "x\n" },
      entry: `artifacts/org/skills/${kelvin}it`,
      folded: true,
    },
    {
      label: "KELVIN SIGN against k (command)",
      type: "command",
      name: "kit",
      existing: {
        [`artifacts/org/commands/${kelvin}it.md`]: commandText("kit"),
      },
      entry: `artifacts/org/commands/${kelvin}it.md`,
      folded: true,
    },
    {
      label: "an upper case file whose stem is the name (command)",
      type: "command",
      name: "foo",
      existing: {
        "artifacts/org/commands/FOO.MD": "x\n",
        "artifacts/org/commands/Foo.md": "y\n",
      },
      entry: "artifacts/org/commands/Foo.md",
      folded: true,
    },
    {
      label: "a command x.md against the skill x",
      type: "skill",
      name: "x",
      existing: component("command", "x", "org"),
      entry: "artifacts/org/commands/x.md",
    },
    {
      label: "a skill x against the command x",
      type: "command",
      name: "x",
      existing: component("skill", "x", "org"),
      entry: "artifacts/org/skills/x",
    },
    {
      label: "a command X.md against the skill x (case and type)",
      type: "skill",
      name: "x",
      existing: component("command", "X", "org"),
      entry: "artifacts/org/commands/X.md",
    },
    {
      label: "a skill X against the command x (case and type)",
      type: "command",
      name: "x",
      existing: component("skill", "X", "org"),
      entry: "artifacts/org/skills/X",
    },
    {
      label: "a command of the community tier that stays, against the skill",
      type: "skill",
      name: "x",
      existing: component("command", "x"),
      entry: "artifacts/community/commands/x.md",
    },
    {
      label: "a skill of the community tier that stays, against the command",
      type: "command",
      name: "x",
      existing: component("skill", "x"),
      entry: "artifacts/community/skills/x",
    },
    {
      label: "a community command X.md that stays, against the skill x",
      type: "skill",
      name: "x",
      existing: component("command", "X"),
      entry: "artifacts/community/commands/X.md",
    },
    {
      label: "a stray file named like the skill in the destination directory",
      type: "skill",
      name: "readme",
      existing: { "artifacts/org/skills/README": "text\n" },
      entry: "artifacts/org/skills/README",
      folded: true,
    },
  ];
  for (const item of cases) {
    test(`${item.label}: code 1 naming the entry, nothing written, on this file system and on any other`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[item.type, item.name]], item.existing, true);
      const before = treeSnapshot(org);
      const folding = foldsCase(sb);

      const run = promote(sb, org, [item.type, item.name]);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.doesNotMatch(run.stderr, RAW_CONTROL);
      if (item.folded === true && folding) {
        // The file system folds the destination onto the entry: the refusal may be the destination that exists.
        assert.match(run.stderr, /collides with the name|already exists/);
      } else {
        assert.ok(
          run.stderr.includes(
            `${item.entry} collides with the name ${item.name} (compared case-folded and normalized). Nothing was written.`,
          ),
          run.stderr,
        );
      }
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  const free: readonly (readonly [string, Type, Record<string, string>])[] = [
    [
      "an agent against a skill of the same name in the destination",
      "agent",
      component("skill", "x", "org"),
    ],
    [
      "a skill against an agent of the same name in the destination",
      "skill",
      component("agent", "x", "org"),
    ],
    [
      "an agent against a skill of the same name in the sandbox tier",
      "agent",
      component("skill", "x"),
    ],
    [
      "a skill against an agent of the same name in the sandbox tier",
      "skill",
      component("agent", "x"),
    ],
    ["a skill against a skill of another name", "skill", component("skill", "xy", "org")],
    ["an agent against a command of the same name", "agent", component("command", "x", "org")],
    ["a command against an agent of the same name", "command", component("agent", "x", "org")],
    ["a skill against the skill of the same name in the sandbox tier (itself)", "skill", {}],
  ];
  for (const [label, type, existing] of free) {
    test(`${label}: no collision, it promotes`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "x"]], existing, true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "x"]);

      assert.equal(run.code, 0, run.out);
      assertPromoted(org, type, "x", before);
    });
  }

  test("a collision is reported after a destination that exists and before the checks", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/skills/x/SKILL.md": skillText("x", {
        description: described(1025),
      }),
      ...component("command", "x", "org"),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "x"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "", "the checks did not run");
    assert.match(run.stderr, /artifacts\/org\/commands\/x\.md collides with the name x/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a destination that exists is reported before a collision and before the checks", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/skills/x/SKILL.md": skillText("x", {
        description: described(1025),
      }),
      ...component("skill", "x", "org"),
      ...component("command", "x", "org"),
    });

    const run = promote(sb, org, ["skill", "x"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /artifacts\/org\/skills\/x already exists/);
  });
});

describe("R15 (b): the checks of R12 run on the component, an error refuses, warnings alone do not", () => {
  test("a skill description over 1024 characters: code 1, the findings of author check printed, nothing moved", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/skills/alpha/SKILL.md": skillText("alpha", {
        description: described(1025),
      }),
    });
    commitAll(sb, org);
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"]);
    const reference = check(sb, org, ["alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(reference.code, 1, reference.out);
    assert.match(run.stdout, /ERROR artifacts\/community\/skills\/alpha\/SKILL\.md/);
    assert.equal(run.stdout, reference.stdout, "the same findings, the same summary");
    assert.match(
      run.stderr,
      /artifacts\/community\/skills\/alpha is not promoted: the checks of author check report errors\. Nothing was written\./,
    );
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a command description over 1024 characters: code 1, findings printed, nothing moved", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/commands/alpha.md": commandText("alpha", {
        description: "a".repeat(1025),
      }),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["command", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /ERROR artifacts\/community\/commands\/alpha\.md/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("an agent with an invalid metadata.model: code 1, findings printed, nothing moved", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/agents/alpha/AGENT.md": agentText("alpha", {
        model: "    intelligence: bogus\n",
      }),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["agent", "alpha"]);
    const reference = check(sb, org, ["alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /ERROR artifacts\/community\/agents\/alpha\/AGENT\.md/);
    assert.equal(run.stdout, reference.stdout);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("an agent that is fine but another component that is not: only the component is judged", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...component("agent", "alpha"),
      "artifacts/community/agents/broken/AGENT.md": agentText("broken", {
        model: "    intelligence: bogus\n",
      }),
      "artifacts/org/skills/bad/SKILL.md": skillText("bad", {
        description: described(1025),
      }),
    });

    const run = promote(sb, org, ["agent", "alpha"]);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stdout, /broken|bad/);
  });

  test("warnings alone promote, and the warning is printed", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, skillFiles("alpha", {}, "community"));
    const reference = check(sb, org, ["alpha"]);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(reference.code, 0, reference.out);
    assert.match(reference.stdout, /WARN /);
    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /WARN /);
    assert.ok(fs.existsSync(path.join(org, rootOf("org", "skill", "alpha"), "SKILL.md")));
    assert.ok(!fs.existsSync(path.join(org, rootOf("community", "skill", "alpha"))));
  });

  test("a component that build skips (no name): code 1, not-built printed, nothing moved", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/commands/alpha.md": commandText("alpha").replace("name: alpha\n", ""),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["command", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /ERROR artifacts\/community\/commands\/alpha\.md \[not-built\]/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a version that is not a SemVer: code 1, nothing moved", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      "artifacts/community/commands/alpha.md": commandText("alpha", {
        version: '"x"',
      }),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["command", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /\[provenance-version\]/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  describe("the versions check, with an upstream to compare with", () => {
    const edited = skillText("alpha", { body: "Edited." });

    test("a source edited without a bump: code 1, version-not-bumped printed, nothing moved", () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["skill", "alpha"]], {}, true);
      addUpstream(sb, org);
      put(org, "artifacts/community/skills/alpha/SKILL.md", edited);
      const before = treeSnapshot(org);

      const run = promote(sb, org, ["skill", "alpha"]);

      assert.equal(run.code, 1, run.out);
      assert.match(
        run.stdout,
        /ERROR artifacts\/community\/skills\/alpha\/SKILL\.md \[version-not-bumped\]/,
      );
      assert.deepEqual(treeSnapshot(org), before);
    });

    test("a source edited with a bump promotes", () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["skill", "alpha"]], {}, true);
      addUpstream(sb, org);
      put(
        org,
        "artifacts/community/skills/alpha/SKILL.md",
        skillText("alpha", { body: "Edited.", version: '"1.0.1"' }),
      );
      const before = treeSnapshot(org);

      const run = promote(sb, org, ["skill", "alpha"]);

      assert.equal(run.code, 0, run.out);
      assertPromoted(org, "skill", "alpha", before);
    });

    test("an unedited source promotes with the versions check running (no skip notice)", () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["skill", "alpha"]], {}, true);
      addUpstream(sb, org);
      const before = treeSnapshot(org);

      const run = promote(sb, org, ["skill", "alpha"]);

      assert.equal(run.code, 0, run.out);
      assert.doesNotMatch(run.stdout, /versions: skipped/);
      assertPromoted(org, "skill", "alpha", before);
    });

    test("without an upstream the versions check is skipped with one notice, and the component promotes", () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["skill", "alpha"]], {}, true);
      put(org, "artifacts/community/skills/alpha/SKILL.md", edited);

      const run = promote(sb, org, ["skill", "alpha"]);

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /versions: skipped \(no base/);
    });
  });
});

describe("R15 (d): a failed move leaves the tree as it was", () => {
  const POSIX = "a read-only directory is a POSIX permission";

  /** Run `body` with `dir` read-only, and restore it, so that the sandbox can be removed. */
  function readOnly(dir: string, body: () => void): void {
    fs.chmodSync(dir, 0o555);
    try {
      body();
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  }

  const unprivileged = (): boolean => !WINDOWS && process.getuid?.() !== 0;

  for (const type of TYPES) {
    test(`${type}: a read-only source directory fails the rename: code 1 naming EACCES, the directories this run created removed, the tree identical`, (t) => {
      if (!unprivileged()) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], {}, true);
      const sourceDir = path.join(org, "artifacts", "community", DIRECTORY[type]);

      readOnly(sourceDir, () => {
        const before = treeSnapshot(org);

        const run = promote(sb, org, [type, "alpha"]);

        assert.equal(run.code, 1, run.out);
        assert.match(run.stdout, /author check: 1 component\(s\) checked: 0 error\(s\)/);
        assert.doesNotMatch(run.stdout, /Promoted/);
        assert.match(
          run.stderr,
          new RegExp(
            `the move of ${escapeRe(rootOf("community", type, "alpha"))} to ${escapeRe(rootOf("org", type, "alpha"))} failed \\((EACCES|EPERM)\\); nothing was moved\\.`,
          ),
        );
        assert.deepEqual(treeSnapshot(org), before);
        assert.ok(
          !fs.existsSync(path.join(org, "artifacts", "org")),
          "artifacts/org was removed again",
        );
      });
    });

    test(`${type}: a read-only destination directory fails the rename: code 1, the tree identical, the existing directory kept`, (t) => {
      if (!unprivileged()) return t.skip(POSIX);
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], component(type, "beta", "org"), true);
      const destinationDir = path.join(org, "artifacts", "org", DIRECTORY[type]);

      readOnly(destinationDir, () => {
        const before = treeSnapshot(org);

        const run = promote(sb, org, [type, "alpha"]);

        assert.equal(run.code, 1, run.out);
        assert.match(run.stderr, /failed \((EACCES|EPERM)\); nothing was moved\./);
        assert.deepEqual(treeSnapshot(org), before);
      });
    });
  }

  test("a read-only artifacts directory refuses the creation of artifacts/org: code 1, the tree identical", (t) => {
    if (!unprivileged()) return t.skip(POSIX);
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {}, true);

    readOnly(path.join(org, "artifacts"), () => {
      const before = treeSnapshot(org);

      const run = promote(sb, org, ["skill", "alpha"]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /failed \((EACCES|EPERM)\); nothing was moved\./);
      assert.deepEqual(treeSnapshot(org), before);
    });
  });
});

describe("R2: only the two paths of R15 are written, git state included, and no git command changes state", () => {
  test("a promotion with a racy index: .git is byte-identical, only read-only git plumbing ran", (t) => {
    if (WINDOWS) return t.skip("the git recorder is a script with a shebang");
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], component("skill", "beta", "org"), true);
    addUpstream(sb, org);
    makeIndexStale(org);
    const before = treeSnapshot(org);
    const log = recordGit(sb);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 0, run.out);
    assertPromoted(org, "skill", "alpha", before);
    const calls = lines(fs.readFileSync(log, "utf8"));
    assert.ok(calls.length > 0, "git was run (the versions check is live)");
    const allowed = new Set([
      "rev-parse",
      "ls-tree",
      "check-attr",
      "hash-object",
      "cat-file",
      "merge-base",
    ]);
    for (const call of calls) {
      const words = call.split(" ");
      const index = words.findIndex(
        (word, position) =>
          !word.startsWith("-") && !(position > 0 && words[position - 1] === "-c"),
      );
      assert.ok(
        allowed.has(words[index] ?? ""),
        `a git command that is not read-only plumbing: ${call}`,
      );
    }
    assert.ok(calls.some((call) => call.includes("rev-parse")));
    assert.ok(calls.some((call) => call.includes("ls-tree")));
  });

  test("a refusal by the checks with a racy index: nothing is written, .git included", (t) => {
    if (WINDOWS) return t.skip("the git recorder is a script with a shebang");
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {}, true);
    addUpstream(sb, org);
    put(org, "artifacts/community/skills/alpha/SKILL.md", skillText("alpha", { body: "Edited." }));
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /version-not-bumped/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a dry run with a racy index writes nothing, .git included", (t) => {
    if (WINDOWS) return t.skip("the git recorder is a script with a shebang");
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {}, true);
    addUpstream(sb, org);
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha", "--dry-run"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a hostile git configuration runs no program of the organization during a promotion", (t) => {
    if (WINDOWS) return t.skip("the tripwires are POSIX scripts");
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], { ".gitattributes": "*.md filter=pwn\n" }, true);
    addUpstream(sb, org);
    const wires = {
      clean: makeTripwire(sb, "clean"),
      smudge: makeTripwire(sb, "smudge"),
      fsmonitor: makeTripwire(sb, "fsmonitor"),
      hook: makeTripwire(sb, "hook"),
    };
    git(sb, org, ["config", "filter.pwn.clean", wires.clean.command]);
    git(sb, org, ["config", "filter.pwn.smudge", wires.smudge.command]);
    git(sb, org, ["config", "core.fsmonitor", wires.fsmonitor.command]);
    const hooks = sb.dir("hooks");
    for (const name of ["post-index-change", "reference-transaction", "pre-commit"]) {
      fs.copyFileSync(wires.hook.script, path.join(hooks, name));
      fs.chmodSync(path.join(hooks, name), 0o755);
    }
    git(sb, org, ["config", "core.hooksPath", hooks]);
    makeIndexStale(org);
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 0, run.out);
    assertPromoted(org, "skill", "alpha", before);
    for (const [name, wire] of Object.entries(wires)) {
      assert.ok(!fs.existsSync(wire.marker), `the ${name} program ran`);
    }
  });

  test("the files that the command may not touch keep their bytes: crewrig.config.toml and the pin", () => {
    const sb = makeSandbox();
    const org = orgWith(
      sb,
      [["skill", "alpha"]],
      { "crewrig.pin.json": '{"version":"1.0.0"}\n' },
      true,
    );
    const pin = fs.readFileSync(path.join(org, "crewrig.pin.json"));
    const config = fs.readFileSync(path.join(org, "crewrig.config.toml"));

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.readFileSync(path.join(org, "crewrig.pin.json")).equals(pin));
    assert.ok(fs.readFileSync(path.join(org, "crewrig.config.toml")).equals(config));
    assert.ok(!fs.existsSync(path.join(org, "dist")));
  });
});

describe("R15: the component's name in a bug-prone case", () => {
  // `author check <name>` selects every component of that name, in both tiers and of every type; the promotion runs it on
  // one component. An agent and a skill may share a name (they promote independently), so an error of the agent must not
  // refuse the skill.
  test("a skill promotes when an agent of the same name has an error of its own", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...component("skill", "same"),
      "artifacts/community/agents/same/AGENT.md": agentText("same", {
        model: "    intelligence: bogus\n",
      }),
    });

    const run = promote(sb, org, ["skill", "same"]);

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(org, rootOf("org", "skill", "same"), "SKILL.md")));
    assert.doesNotMatch(run.stdout, /ERROR/);
  });

  test("a skill whose name the check rejects is refused with the check's own finding, not a crash", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, component("skill", "Bad_Name"));
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "Bad_Name"]);
    const reference = check(sb, org, ["Bad_Name"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(reference.code, 1, reference.out);
    assert.match(run.stdout, /^ERROR artifacts\/community\/skills\/Bad_Name\/SKILL\.md \[name\]/m);
    assert.equal(run.stdout, reference.stdout, "the same findings, the same summary");
    assert.match(
      run.stderr,
      /artifacts\/community\/skills\/Bad_Name is not promoted: the checks of author check report errors\. Nothing was written\./,
    );
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R15 (b): the checks of a promotion are the checks of its component", () => {
  test("an invalid mapping file does not refuse a promotion; author check still reports it", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {
      "model-mappings/claude.org.yml": "target: claude\nbogus-key: 1\n",
    });

    const run = promote(sb, org, ["skill", "alpha"]);
    const reference = check(sb, org, ["alpha"]);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stdout, /model-mappings/);
    assert.equal(reference.code, 1, reference.out);
    assert.match(reference.stdout, /^ERROR model-mappings\/claude\.org\.yml \[model-mapping\]/m);
    assert.ok(fs.existsSync(path.join(org, rootOf("org", "skill", "alpha"), "SKILL.md")));
  });

  test("a compiled output of another type or of another name does not refuse", () => {
    const sb = makeSandbox();
    const long = described(1025);
    const org = orgWith(sb, [["skill", "alpha"]], {
      "dist/community/.claude/agents/alpha.md": agentText("alpha", { description: long }),
      "dist/community/.claude/skills/beta/SKILL.md": skillText("beta", { description: long }),
    });

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stdout, /dist\//);
  });

  test("a compiled output of the component itself, in its tier, is checked: an error refuses", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {
      "dist/community/.claude/skills/alpha/SKILL.md": skillText("alpha", {
        description: described(1025),
      }),
    });
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stdout,
      /^ERROR dist\/community\/\.claude\/skills\/alpha\/SKILL\.md \[description-length\]/m,
    );
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R18: the closure of the archive", () => {
  test("run from an extracted archive, a promotion works and prints what the checkout prints", () => {
    const sb = makeSandbox();
    const orgA = orgWith(sb, [["skill", "alpha"]], {}, true);
    const orgB = orgWith(sb, [["skill", "alpha"]], {}, true);
    const version = extractArchive(sb, manifestArchive().file);

    const extracted = runAuthor(sb, "promote", version, orgA, ["skill", "alpha"]);
    const checkout = promote(sb, orgB, ["skill", "alpha"]);

    assert.equal(extracted.code, 0, extracted.out);
    assert.equal(extracted.stdout, checkout.stdout);
    assert.equal(extracted.stderr, checkout.stderr);
    assert.deepEqual(treeSnapshot(orgA, [".git"]), treeSnapshot(orgB, [".git"]));
    assert.ok(fs.existsSync(path.join(orgA, rootOf("org", "skill", "alpha"), "SKILL.md")));
    assert.ok(!path.resolve(version).startsWith(REPO));
    assert.ok(!fs.existsSync(path.join(version, "node_modules")));
  });

  test("run from an extracted archive, a refusal prints what the checkout prints and writes nothing", () => {
    const sb = makeSandbox();
    const files = {
      "artifacts/community/skills/alpha/SKILL.md": skillText("alpha", {
        description: described(1025),
      }),
    };
    const orgA = makeOrg(sb, files);
    const orgB = makeOrg(sb, files);
    const version = extractArchive(sb, manifestArchive().file);
    const before = treeSnapshot(orgA);

    const extracted = runAuthor(sb, "promote", version, orgA, ["skill", "alpha"]);
    const checkout = promote(sb, orgB, ["skill", "alpha"]);

    assert.equal(extracted.code, 1, extracted.out);
    assert.equal(extracted.stdout, checkout.stdout);
    assert.equal(extracted.stderr, checkout.stderr);
    assert.match(extracted.stdout, /\[description-length\]|description/);
    assert.deepEqual(treeSnapshot(orgA), before);
  });

  const modules = [
    "scripts/lib/crewrig-cli/author/promote.ts",
    "scripts/lib/crewrig-cli/author/check.ts",
    "scripts/lib/crewrig-cli/author/components.ts",
    "scripts/lib/crewrig-cli/author/output.ts",
    "scripts/lib/crewrig-cli/org-dir.ts",
  ];
  for (const module of modules) {
    test(`an archive without ${path.basename(module)} fails the run, naming it, writing nothing`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [["skill", "alpha"]], {}, true);
      const version = extractArchive(sb, manifestArchive().file);
      assert.ok(
        fs.existsSync(path.join(version, ...module.split("/"))),
        `${module} is in the archive`,
      );
      fs.rmSync(path.join(version, ...module.split("/")));
      const before = digest(org);

      const run = runAuthor(sb, "promote", version, org, ["skill", "alpha"]);

      assert.notEqual(run.code, 0, run.out);
      assert.ok(run.out.includes(path.basename(module)), run.out);
      assert.equal(digest(org), before);
    });
  }
});

// ------------------------------------------------------------------------------------ spec 0320 (R26)

describe("R26: next step 3 is a command that setup accepts", () => {
  for (const type of TYPES) {
    for (const dry of [false, true]) {
      test(`${type}${dry ? " (--dry-run)" : ""}: the line names setup --cli <cli> and the four CLIs, and no bare setup appears`, () => {
        const sb = makeSandbox();
        const org = orgWith(sb, [[type, "alpha"]], {}, true);

        const run = promote(sb, org, [type, "alpha", ...(dry ? ["--dry-run"] : [])]);

        assert.equal(run.code, 0, run.out);
        const step = lines(run.stdout).find((line) => line.includes("setup"));
        assert.ok(step !== undefined, run.stdout);
        assert.match(
          step,
          /^ {2}3\. Run `node crewrig setup --cli <cli>` again, with <cli> one of /,
        );
        for (const cli of ["claude", "gemini", "copilot", "antigravity"]) {
          assert.ok(step.includes(cli), `${cli} is named`);
        }
        assert.equal(
          run.out.match(/node crewrig setup(?! --cli <cli>)/g),
          null,
          "no setup without --cli",
        );
        assert.equal(run.out.match(/node crewrig setup/g)?.length, 1);
      });
    }
  }

  test("the printed form is accepted by the argument parser of setup, for each CLI it names, and the old form is not", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {}, true);
    const run = promote(sb, org, ["skill", "alpha", "--dry-run"]);
    const step = lines(run.stdout).find((line) => line.includes("setup")) ?? "";
    const printed = /`node crewrig setup ([^`]*)`/.exec(step)?.[1];
    const named = /one of ([a-z, ]+(?: or [a-z]+)?):/.exec(step)?.[1] ?? "";
    assert.ok(printed !== undefined, step);

    const clis = named.split(/,| or /).map((word) => word.trim());

    assert.deepEqual([...clis].sort(), [...CLIS].sort());
    for (const cli of clis) {
      const parsed = parseCommandArguments(
        "setup",
        printed.split(" ").map((arg) => (arg === "<cli>" ? cli : arg)),
      );
      assert.equal(parsed.ok, true, cli);
      if (parsed.ok) assert.equal(parsed.cli, cli);
    }
    assert.equal(parseCommandArguments("setup", []).ok, false, "setup without --cli is refused");
  });
});

describe("R26 (4): a pipe is refused by its path and never opened", () => {
  const TIMEOUT = { timeoutMs: 20_000 };
  const NEITHER = "is neither a regular file nor a directory";
  type Prepare = (org: string) => void;
  const at = (org: string, rel: string): string => path.join(org, ...rel.split("/"));
  const swap = (org: string, rel: string): void => {
    fs.rmSync(at(org, rel), { recursive: true, force: true });
    assert.ok(makeFifo(at(org, rel)), "a pipe was made");
  };
  const skill = "artifacts/community/skills/alpha";
  const agent = "artifacts/community/agents/alpha";
  const cases: readonly (readonly [string, Type, Prepare, string])[] = [
    [
      "a sibling file of a skill",
      "skill",
      (o) => makeFifo(at(o, `${skill}/pipe`)),
      `${skill}/pipe`,
    ],
    [
      "a nested file of a skill",
      "skill",
      (o) => makeFifo(at(o, `${skill}/references/deep/pipe`)),
      `${skill}/references/deep/pipe`,
    ],
    [
      "a file of a skill that was a regular file",
      "skill",
      (o) => swap(o, `${skill}/scripts/run.sh`),
      `${skill}/scripts/run.sh`,
    ],
    [
      "a sibling file of an agent",
      "agent",
      (o) => makeFifo(at(o, `${agent}/pipe`)),
      `${agent}/pipe`,
    ],
    [
      "a nested file of an agent",
      "agent",
      (o) => makeFifo(at(o, `${agent}/notes/pipe`)),
      `${agent}/notes/pipe`,
    ],
    [
      "the command file at its path",
      "command",
      (o) => swap(o, "artifacts/community/commands/alpha.md"),
      "artifacts/community/commands/alpha.md",
    ],
    ["the skill root", "skill", (o) => swap(o, skill), skill],
    ["the agent root", "agent", (o) => swap(o, agent), agent],
    ["SKILL.md", "skill", (o) => swap(o, `${skill}/SKILL.md`), `${skill}/SKILL.md`],
    ["AGENT.md", "agent", (o) => swap(o, `${agent}/AGENT.md`), `${agent}/AGENT.md`],
  ];
  // A pipe AT the root, the command path, SKILL.md or AGENT.md is a special entry, not a missing one: the existence check
  // reads only its lstat, and it is refused as "neither a regular file nor a directory" (R26 (4)).
  const AT_COMPONENT = /root|command file|SKILL\.md|AGENT\.md/;
  for (const [label, type, prepare, entry] of cases) {
    for (const dry of [false, true]) {
      test(`${label}${dry ? " (--dry-run)" : ""}: code 1 naming the path, written nothing, opened nothing`, (t) => {
        const sb = makeSandbox();
        if (!canMkfifo(sb))
          return t.skip("a named pipe cannot be made here (no mkfifo, or Windows)");
        const org = orgWith(sb, [[type, "alpha"]]);
        prepare(org);
        const before = treeSnapshot(org);

        const run = promote(sb, org, [type, "alpha", ...(dry ? ["--dry-run"] : [])], TIMEOUT);

        assert.equal(run.code, 1, run.out);
        assert.equal(run.stdout, "");
        assert.ok(run.stderr.includes(`${entry} ${NEITHER}`), run.stderr);
        assert.match(run.stderr, /Nothing was written|never opened/);
        assert.deepEqual(treeSnapshot(org), before);
      });
    }
  }

  for (const [label, type, prepare] of cases.filter(([name]) => AT_COMPONENT.test(name))) {
    test(`${label} as a pipe: code 1, nothing written, the run does not hang`, (t) => {
      const sb = makeSandbox();
      if (!canMkfifo(sb)) return t.skip("a named pipe cannot be made here (no mkfifo, or Windows)");
      const org = orgWith(sb, [[type, "alpha"]]);
      prepare(org);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "alpha"], TIMEOUT);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("a pipe whose name holds a control character is named escaped, never raw", (t) => {
    const sb = makeSandbox();
    if (!canMkfifo(sb)) return t.skip("a named pipe cannot be made here");
    const org = orgWith(sb, [["skill", "alpha"]]);
    makeFifo(path.join(org, ...`${skill}/p\u001b[31mx`.split("/")));

    const run = promote(sb, org, ["skill", "alpha"], TIMEOUT);

    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.out, RAW_CONTROL);
    assert.match(run.stderr, /p\\(u001b|x1b)\[31mx is neither a regular file nor a directory/i);
  });

  test("a skill with no SKILL.md that holds a pipe does not exist, and the pipe is not opened", (t) => {
    const sb = makeSandbox();
    if (!canMkfifo(sb)) return t.skip("a named pipe cannot be made here");
    const org = makeOrg(sb, { [`${skill}/notes.md`]: "x\n" });
    makeFifo(path.join(org, ...`${skill}/pipe`.split("/")));
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"], TIMEOUT);

    assert.equal(run.code, 1, run.out);
    assert.ok(run.stderr.includes(`${skill} does not exist. Nothing was written.`), run.stderr);
    assert.doesNotMatch(run.stderr, /neither a regular file/);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a link and a pipe in one skill: the link is named", (t) => {
    const sb = makeSandbox();
    if (!canMkfifo(sb)) return t.skip("a named pipe cannot be made here");
    if (!canSymlink(sb)) return t.skip("this process cannot create a symbolic link");
    const org = orgWith(sb, [["skill", "alpha"]]);
    fs.symlinkSync(sb.dir("elsewhere"), path.join(org, ...`${skill}/zz-link`.split("/")), "dir");
    makeFifo(path.join(org, ...`${skill}/aa-pipe`.split("/")));
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "alpha"], TIMEOUT);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /zz-link is a symbolic link or a junction inside the component/);
    assert.doesNotMatch(run.stderr, /neither a regular file/);
    assert.deepEqual(treeSnapshot(org), before);
  });
});

describe("R26 (4): a regular file with several names is refused", () => {
  const skill = "artifacts/community/skills/alpha";
  const agent = "artifacts/community/agents/alpha";
  /** Replace `rel` by a hard link to a file kept at `other` (outside or inside the organization directory). */
  function linkAs(org: string, rel: string, other: string): boolean {
    const target = path.join(org, ...rel.split("/"));
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.copyFileSync(target, other);
    fs.rmSync(target);
    try {
      fs.linkSync(other, target);
    } catch {
      return false;
    }
    return fs.lstatSync(target).nlink > 1;
  }
  const cases: readonly (readonly [string, Type, string])[] = [
    ["a file inside a skill", "skill", `${skill}/scripts/run.sh`],
    ["a file inside an agent", "agent", `${agent}/notes/extra.txt`],
    ["SKILL.md", "skill", `${skill}/SKILL.md`],
    ["AGENT.md", "agent", `${agent}/AGENT.md`],
    ["the command file", "command", "artifacts/community/commands/alpha.md"],
  ];
  for (const [label, type, rel] of cases) {
    for (const where of ["outside", "inside"] as const) {
      test(`${label}, the other name ${where} the organization directory: code 1, 2 names, nothing moved`, (t) => {
        const sb = makeSandbox();
        const org = orgWith(sb, [[type, "alpha"]]);
        const other =
          where === "outside"
            ? path.join(sb.dir("outside"), "other-name.txt")
            : path.join(org, "docs", "other-name.txt");
        if (!linkAs(org, rel, other))
          return t.skip("hard links are not available here (no link, or nlink not reported)");
        const before = treeSnapshot(org);

        const run = promote(sb, org, [type, "alpha"]);

        assert.equal(run.code, 1, run.out);
        assert.equal(run.stdout, "");
        assert.ok(run.stderr.includes(`${rel} is a regular file with 2 names`), run.stderr);
        assert.match(run.stderr, /Nothing was written\./);
        assert.deepEqual(treeSnapshot(org), before);
        assert.ok(!fs.existsSync(path.join(org, "artifacts", "org")));
      });
    }
  }
});

describe("R26: the name rule and the removed length cap", () => {
  for (const type of TYPES) {
    test(`${type}: a 300-character name passes the rule and ends as a missing source, no crash`, () => {
      const sb = makeSandbox();
      const org = orgWith(sb, [[type, "alpha"]], {}, true);
      const before = treeSnapshot(org);
      const long = "a".repeat(300);

      const run = promote(sb, org, [type, long]);

      assert.equal(run.code, 1, run.out);
      assert.equal(run.stdout, "");
      assert.ok(
        run.stderr.includes(
          `${rootOf("community", type, long)} does not exist. Nothing was written.`,
        ),
        run.stderr,
      );
      assert.doesNotMatch(run.stderr, /RangeError|ENAMETOOLONG|at .*\.ts:\d+|Error:/);
      assert.deepEqual(treeSnapshot(org), before);
    });

    for (const name of ["COM10", "CONSOLE"]) {
      test(`${type}: ${name} is accepted by the name rule (a missing source, not a usage error)`, () => {
        const sb = makeSandbox();
        const org = orgWith(sb, [[type, "alpha"]], {}, true);

        const run = promote(sb, org, [type, name]);

        assert.equal(run.code, 1, run.out);
        assert.match(run.stderr, /does not exist/);
      });
    }

    for (const name of ["con", "CON.txt", "Lpt1.cmd", "nul", "a.", "a "]) {
      test(`${type}: ${JSON.stringify(name)} is a usage error, exit 2, nothing written`, () => {
        const sb = makeSandbox();
        const org = orgWith(sb, [[type, "alpha"]], {}, true);
        const before = treeSnapshot(org);

        const run = promote(sb, org, [type, name]);

        assert.equal(run.code, 2, run.out);
        assert.equal(run.stdout, "");
        assert.match(run.stderr, /is refused/);
        assert.deepEqual(treeSnapshot(org), before);
      });
    }
  }
});

describe("R26: the collision rule", () => {
  test("an organization skill directory foo.md does not block the skill foo", () => {
    const sb = makeSandbox();
    const org = orgWith(
      sb,
      [["skill", "foo"]],
      { "artifacts/org/skills/foo.md/keep.txt": "x\n" },
      true,
    );
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "foo"]);

    assert.equal(run.code, 0, run.out);
    assertPromoted(org, "skill", "foo", before);
  });

  test("an organization agent entry foo.md does not block the agent foo", () => {
    const sb = makeSandbox();
    const org = orgWith(
      sb,
      [["agent", "foo"]],
      { "artifacts/org/agents/foo.md/AGENT.md": agentText("foo") },
      true,
    );
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["agent", "foo"]);

    assert.equal(run.code, 0, run.out);
    assertPromoted(org, "agent", "foo", before);
  });

  for (const tier of ["org", "community"]) {
    test(`a ${tier} command foo.md blocks the skill foo, naming it`, () => {
      const sb = makeSandbox();
      const org = orgWith(
        sb,
        [["skill", "foo"]],
        { [`artifacts/${tier}/commands/foo.md`]: commandText("foo") },
        true,
      );
      const before = treeSnapshot(org);

      const run = promote(sb, org, ["skill", "foo"]);

      assert.equal(run.code, 1, run.out);
      assert.ok(
        run.stderr.includes(`artifacts/${tier}/commands/foo.md collides with the name foo`),
        run.stderr,
      );
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("a community command foo.md blocks promoting the command's pair, the skill foo, even beside an organization skill of another name", () => {
    const sb = makeSandbox();
    const org = orgWith(
      sb,
      [["skill", "foo"]],
      { ...component("command", "foo"), ...component("skill", "bar", "org") },
      true,
    );

    const run = promote(sb, org, ["skill", "foo"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/community\/commands\/foo\.md collides/);
  });

  test("Foo blocks foo in the same directory, by name (skipped where the file system folds the case)", (t) => {
    const sb = makeSandbox();
    if (foldsCase(sb)) return t.skip("this file system folds case: Foo and foo are one path");
    for (const type of ["skill", "agent"] as const) {
      const org = orgWith(sb, [[type, "foo"]], component(type, "Foo", "org"), true);
      const before = treeSnapshot(org);

      const run = promote(sb, org, [type, "foo"]);

      assert.equal(run.code, 1, run.out);
      assert.ok(
        run.stderr.includes(`${rootOf("org", type, "Foo")} collides with the name foo`),
        run.stderr,
      );
      assert.deepEqual(treeSnapshot(org), before);
    }
  });

  test("Foo.md of the organization commands blocks the skill foo on every file system (another directory)", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "foo"]], component("command", "Foo", "org"), true);

    const run = promote(sb, org, ["skill", "foo"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/org\/commands\/Foo\.md collides with the name foo/);
  });

  test("an entry with the KELVIN SIGN folds equal to the ASCII name: it blocks k, by name", () => {
    const sb = makeSandbox();
    const kelvin = "K";
    const org = orgWith(
      sb,
      [["skill", "kit"]],
      { [`artifacts/org/commands/${kelvin}it.md`]: commandText("kit") },
      true,
    );
    const before = treeSnapshot(org);

    const run = promote(sb, org, ["skill", "kit"]);

    assert.equal(run.code, 1, run.out);
    assert.ok(run.stderr.includes(`${kelvin}it.md collides with the name kit`), run.stderr);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("control: an NFD entry that does not fold equal to the ASCII name (cafe + U+0301) does not block it", () => {
    const sb = makeSandbox();
    const org = orgWith(
      sb,
      [["skill", "cafe"]],
      { "artifacts/org/commands/café.md": commandText("cafe") },
      true,
    );

    const run = promote(sb, org, ["skill", "cafe"]);

    assert.equal(run.code, 0, run.out);
  });
});

describe("R26: the order of the refusals, pair by pair", () => {
  const skill = "artifacts/community/skills/alpha";
  const LONG = {
    "artifacts/community/skills/alpha/SKILL.md": skillText("alpha", {
      description: described(1025),
    }),
  };

  test("1 usage (2) before 2 organization directory (1)", () => {
    const sb = makeSandbox();
    const empty = sb.dir("not-an-org");

    const run = promote(sb, empty, ["skill", "con"]);

    assert.equal(run.code, 2, run.out);
    assert.match(run.stderr, /reserved device name/);
    assert.doesNotMatch(run.stderr, /crewrig\.config\.toml/);
  });

  test("2 organization directory before 3 missing source", () => {
    const sb = makeSandbox();
    const empty = sb.dir("not-an-org");

    const run = promote(sb, empty, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /crewrig\.config\.toml is missing/);
    assert.doesNotMatch(run.stderr, /does not exist/);
  });

  test("3 missing source before 4 a pipe, a hard link, a link", (t) => {
    const sb = makeSandbox();
    const org = makeOrg(sb, { [`${skill}/notes.md`]: "x\n" });
    const other = path.join(sb.dir("outside"), "n.txt");
    fs.writeFileSync(other, "x\n");
    let held = false;
    try {
      fs.linkSync(other, path.join(org, ...`${skill}/hard.txt`.split("/")));
      held = fs.statSync(other).nlink > 1;
    } catch {
      held = false;
    }
    if (!held) return t.skip("hard links are not available here");

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /alpha does not exist/);
    assert.doesNotMatch(run.stderr, /names|symbolic|neither/);
  });

  test("4 a link before a hard link (the link is named)", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this process cannot create a symbolic link");
    const org = orgWith(sb, [["skill", "alpha"]]);
    const other = path.join(sb.dir("outside"), "n.txt");
    fs.writeFileSync(other, "x\n");
    try {
      fs.linkSync(other, path.join(org, ...`${skill}/aa-hard.txt`.split("/")));
    } catch {
      return t.skip("hard links are not available here");
    }
    if (fs.statSync(other).nlink < 2) return t.skip("nlink is not reported here");
    fs.symlinkSync(sb.dir("elsewhere"), path.join(org, ...`${skill}/zz-link`.split("/")), "dir");

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /zz-link is a symbolic link or a junction inside the component/);
    assert.doesNotMatch(run.stderr, /names/);
  });

  test("4 a hard link before 5 a destination that exists", (t) => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], component("skill", "alpha", "org"));
    const other = path.join(sb.dir("outside"), "n.txt");
    fs.writeFileSync(other, "x\n");
    try {
      fs.linkSync(other, path.join(org, ...`${skill}/hard.txt`.split("/")));
    } catch {
      return t.skip("hard links are not available here");
    }
    if (fs.statSync(other).nlink < 2) return t.skip("nlink is not reported here");

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /hard\.txt is a regular file with 2 names/);
    assert.doesNotMatch(run.stderr, /already exists/);
  });

  test("4 a pipe before 5 a destination that exists", (t) => {
    const sb = makeSandbox();
    if (!canMkfifo(sb)) return t.skip("a named pipe cannot be made here");
    const org = orgWith(sb, [["skill", "alpha"]], component("skill", "alpha", "org"));
    makeFifo(path.join(org, ...`${skill}/pipe`.split("/")));

    const run = promote(sb, org, ["skill", "alpha"], { timeoutMs: 20_000 });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /pipe is neither a regular file nor a directory/);
    assert.doesNotMatch(run.stderr, /already exists/);
  });

  test("5 a destination that exists before 6 a collision", () => {
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {
      ...component("skill", "alpha", "org"),
      ...component("command", "alpha", "org"),
    });

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/org\/skills\/alpha already exists/);
    assert.doesNotMatch(run.stderr, /collides/);
  });

  test("6 a collision before 7 the checks", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, {
      ...LONG,
      ...component("command", "alpha", "org"),
    });

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "", "the checks did not run");
    assert.match(run.stderr, /collides with the name alpha/);
    assert.doesNotMatch(run.stderr, /not promoted/);
  });

  test("7 the checks come last: with nothing else wrong they refuse", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, LONG);

    const run = promote(sb, org, ["skill", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /is not promoted: the checks of author check report errors/);
  });

  test("a subdirectory of a skill that cannot be read is refused by name (EACCES), not a crash", (t) => {
    if (WINDOWS || process.getuid?.() === 0)
      return t.skip("chmod 000 is a POSIX permission, and root ignores it");
    const sb = makeSandbox();
    const org = orgWith(sb, [["skill", "alpha"]], {}, true);
    const locked = path.join(org, ...`${skill}/references/deep`.split("/"));
    const before = treeSnapshot(org);
    fs.chmodSync(locked, 0o000);
    let run: Outcome;
    try {
      run = promote(sb, org, ["skill", "alpha"]);
    } finally {
      fs.chmodSync(locked, 0o755);
    }

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    assert.ok(run.stderr.includes(`${skill}/references/deep cannot be read (EACCES)`), run.stderr);
    assert.doesNotMatch(run.stderr, /at .*\.ts:\d+/);
    assert.deepEqual(treeSnapshot(org), before);
  });
});
