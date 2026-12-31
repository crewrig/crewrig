// crewrig-author-dispatch.test.ts — `node crewrig author check|evals|promote|publish` THROUGH THE LAUNCHER (spec 0320 R1, R16, R18,
// R24 to R26 at the command level). The archive is the one of manifest.txt, served to a temporary HOME; the organization
// directory is a fixture clone of the template with its own git history; every run is `node <org>/crewrig author ...`.
// The library suites (crewrig-author-check, -evals, -promote) test each outcome on its own; these cases prove that the
// entry serves each subcommand from the manifest-only archive and that the exit codes and the refusals reach the command.
// `author format` is in crewrig-author-format.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  WINDOWS,
  commandText,
  disposeSandboxes,
  evalsText,
  makeOrg,
  makeSandbox,
  recordGit,
  skillFiles,
  skillText,
  type Sandbox,
} from "./lib/author-rig.ts";
import { gitIn, treeDigest } from "./lib/org-toolchain.ts";
import {
  digestsOf,
  newRuntimeWorld,
  requireIsolation,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

let world: RuntimeWorld;

before(() => requireIsolation(rigs));
after(() => disposeSandboxes());

/** Write files under the organization directory (repository-relative paths, `/` separators). */
function addFiles(dir: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

/** The subcommand of a recorded git call: its first word that is neither an option nor the value of `-c` or `-C`. */
function gitVerb(call: string): string | undefined {
  const words = call.split(" ");
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    if (word === "-c" || word === "-C") {
      index += 1;
      continue;
    }
    if (!word.startsWith("-")) return word;
  }
  return undefined;
}

function commit(rw: RuntimeWorld, message: string): void {
  gitIn(rw.rig, rw.org, ["add", "-A"]);
  gitIn(rw.rig, rw.org, ["commit", "-q", "-m", message]);
}

/** Run a command with `args` and check that it wrote nothing (the organization `.git` included) and started no program. */
async function runQuiet(
  rw: RuntimeWorld,
  args: readonly string[],
  env?: Record<string, string | undefined>,
) {
  const snapshot = digestsOf(rw);
  const gitBefore = treeDigest(path.join(rw.org, ".git"));
  const run = await rw.run(args, env === undefined ? {} : { env });

  assert.deepEqual(digestsOf(rw), snapshot, `${args.join(" ")} wrote something`);
  assert.equal(treeDigest(path.join(rw.org, ".git")), gitBefore, `${args.join(" ")} changed .git`);
  assert.deepEqual(rw.stubs.calls(), [], `${args.join(" ")} started a program`);
  return run;
}

before(async () => {
  world = await newRuntimeWorld(rigs, servers);
  await world.cache();
  addFiles(world.org, {
    ...skillFiles("alpha", {}, "org"),
    "artifacts/org/skills/alpha/evals/evals.json": evalsText("alpha"),
    ...skillFiles("gamma", {}, "org"),
    ...skillFiles("beta", {}, "community"),
    ...skillFiles("clash", {}, "community"),
    ...skillFiles("dup", {}, "community"),
    ...skillFiles("dup", {}, "org"),
    "artifacts/org/commands/clash.md": commandText("clash"),
    "artifacts/community/skills/bêta/SKILL.md": skillText("bêta"),
  });
  commit(world, "fixture: components of the author suites");
});

/** The message of a missing module is the one failure no refusal can explain: a subcommand is not in the archive. */
function assertNoMissingModule(run: { out: string }, what: string): void {
  assert.doesNotMatch(
    run.out,
    /Cannot find module|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/,
    `${what}: ${run.out}`,
  );
}

describe("R16: each subcommand runs from the archive of manifest.txt alone", () => {
  test("author check: the organization's components are checked, exit 0, no module missing", async () => {
    const run = await runQuiet(world, ["author", "check", "alpha"]);

    assertNoMissingModule(run, "author check");
    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /author check: 1 component\(s\) checked: 0 error\(s\)/);
  });

  test("author evals alpha --mock: the wiring runs offline, exit 0, the results under dist/evals/alpha", async () => {
    const run = await world.run(["author", "evals", "alpha", "--mock"]);

    assertNoMissingModule(run, "author evals");
    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(world.org, "dist", "evals", "alpha")), "no dist/evals/alpha");
  });

  test("author promote skill beta --dry-run: the move is printed, exit 0, nothing moved", async () => {
    const run = await runQuiet(world, ["author", "promote", "skill", "beta", "--dry-run"]);

    assertNoMissingModule(run, "author promote");
    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /artifacts\/org\/skills\/beta/);
    assert.ok(fs.existsSync(path.join(world.org, "artifacts", "community", "skills", "beta")));
  });
});

describe("spec 0333 R1: author publish runs from the archive of manifest.txt alone", () => {
  test("no extension and no lock entry: one line, exit 0; an unknown option is exit 2", async () => {
    const sandbox = makeSandbox();
    const empty = makeOrg(sandbox);

    const run = await world.run(["author", "publish", "--org-dir", empty]);
    const usage = await world.run(["author", "publish", "--bogus", "--org-dir", empty]);

    assertNoMissingModule(run, "author publish");
    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /nothing is published/);
    assert.equal(usage.code, 2, usage.out);
    sandbox.dispose();
  });
});

describe("R24: a real evals run is refused, and the other refusals come first", () => {
  test("author evals alpha without --mock: exit 1 with the refusal, no program started, nothing written", async () => {
    const run = await runQuiet(world, ["author", "evals", "alpha"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /a real evals run is not offered from an organization repository/);
    assert.match(run.stderr, /--mock checks the wiring offline/);
    assert.equal(run.stdout, "");
  });

  test("an unknown skill is exit 2 before the refusal, with or without --mock", async () => {
    for (const args of [
      ["author", "evals", "ghost"],
      ["author", "evals", "ghost", "--mock"],
    ]) {
      const run = await runQuiet(world, args);

      assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
      assert.match(run.stderr, /no skill named ghost/, args.join(" "));
      assert.doesNotMatch(run.stderr, /not offered/, args.join(" "));
    }
  });

  test("a skill with no evals file is exit 1 naming the expected path, not the refusal", async () => {
    const run = await runQuiet(world, ["author", "evals", "gamma"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/org\/skills\/gamma\/evals\/evals\.json is missing/);
    assert.doesNotMatch(run.stderr, /not offered/);
  });

  test("an --out outside dist/ is exit 1 with the --out refusal, not the refusal of a real run", async () => {
    const run = await runQuiet(world, ["author", "evals", "alpha", "--out", "../x"]);

    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.stderr, /not offered/);
  });
});

describe("R25: a version check that did not run is a notice, and an error under --strict", () => {
  let sandbox: Sandbox;
  let plain: string;

  before(() => {
    sandbox = makeSandbox();
    plain = makeOrg(sandbox, skillFiles("alpha", {}, "org"));
  });

  test("a directory that is not a git work tree: the notice, exit 0", async () => {
    const run = await world.run(["author", "check", "--org-dir", plain]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /versions: skipped \(/);
    assert.doesNotMatch(run.stdout, /\[versions-skipped\]/);
  });

  test("the same directory under --strict: the notice and the versions-skipped error, exit 1", async () => {
    const run = await world.run(["author", "check", "--strict", "--org-dir", plain]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /versions: skipped \(/);
    assert.match(run.stdout, /\[versions-skipped\]/);
  });
});

describe("R26: promote runs no state-changing git, and its refusals reach the command in order", () => {
  test("a git shim records every call: all read-only, .git unchanged, the skill moved", async (t) => {
    const sandbox = makeSandbox();
    // The recorder is a POSIX script (a shebang): on Windows the move and .git are still checked, the calls are not.
    const log = WINDOWS ? undefined : recordGit(sandbox);
    const env =
      log === undefined ? {} : { PATH: `${sandbox.bin}${path.delimiter}${world.env().PATH ?? ""}` };
    const gitBefore = treeDigest(path.join(world.org, ".git"));

    const run = await world.run(["author", "promote", "skill", "beta"], { env });

    assert.equal(run.code, 0, run.out);
    if (log === undefined) {
      t.diagnostic(
        "the git recorder is a POSIX script: the recorded calls are not checked on Windows",
      );
    } else {
      assert.ok(fs.existsSync(log), "git was never started through the shim");
      const calls = fs
        .readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== "");
      const readOnly = new Set(["rev-parse", "ls-tree", "check-attr", "hash-object", "cat-file"]);
      for (const call of calls) {
        const verb = gitVerb(call);
        assert.ok(verb !== undefined && readOnly.has(verb), `git ${call} is not read-only`);
      }
    }
    assert.equal(treeDigest(path.join(world.org, ".git")), gitBefore, ".git changed");
    assert.ok(
      fs.existsSync(path.join(world.org, "artifacts", "org", "skills", "beta", "SKILL.md")),
    );
    assert.ok(!fs.existsSync(path.join(world.org, "artifacts", "community", "skills", "beta")));
    sandbox.dispose();
  });

  test("a name that is not ASCII is a usage error, exit 2, nothing written", async () => {
    const run = await runQuiet(world, ["author", "promote", "skill", "bêta"]);

    assert.equal(run.code, 2, run.out);
    assert.match(run.stderr, /usage: node crewrig author promote/);
  });

  test("a destination that exists is exit 1 naming the path, nothing written", async () => {
    const run = await runQuiet(world, ["author", "promote", "skill", "dup"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/org\/skills\/dup/);
  });

  test("a command of the same name in the landing zone is a collision: exit 1 naming it", async () => {
    const run = await runQuiet(world, ["author", "promote", "skill", "clash"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /artifacts\/org\/commands\/clash\.md/);
  });

  test("a source that does not exist is exit 1 naming the path", async () => {
    const run = await runQuiet(world, ["author", "promote", "skill", "ghost"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /ghost/);
  });
});
