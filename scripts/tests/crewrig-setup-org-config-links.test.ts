// crewrig-setup-org-config-links.test.ts — `setup` and `build` over a `config/` entry that is a link (spec 0315
// delta-06 R32, which extends the refusal of delta-04 R16 to class (i) of the table, `organization-owned`).
//
// The template launcher runs unmodified against a local server serving an archive built from manifest.txt alone
// (scripts/tests/lib/org-rig.ts), with a temporary HOME. Every refusal is judged on the home: it holds nothing but
// the launcher's cache afterwards, so no file before or after the refused one was installed. The links are real
// symbolic links to real files under the scratch root, outside the organization directory.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";

import { homeOutsideVersions, snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { IGNORE_TEXT, newWorld, type CliName, type World } from "./lib/org-rig.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();

const SECRET = "aws_secret_access_key = DO-NOT-LEAK-THIS-LINE\n";

let world: World;

before(async () => {
  world = await newWorld(rigs, servers);
});

/** A fresh organization directory with its own home, and a secret file outside it. */
async function fresh(): Promise<{ world: World; dir: string; credentials: string }> {
  const own = await newWorld(rigs, servers);
  const dir = own.makeOrg({ gitignore: IGNORE_TEXT });
  const credentials = path.join(own.rig.home, "..", `credentials-${path.basename(dir)}`);
  fs.writeFileSync(credentials, SECRET);
  return { world: own, dir, credentials };
}

/** Replace `rel` of `dir` by a symbolic link to `target`. */
function linkAt(dir: string, rel: string, target: string, type?: "dir"): void {
  const link = path.join(dir, rel);
  fs.rmSync(link, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, type);
}

const ESCAPING = (rel: string): RegExp =>
  new RegExp(`${rel.replaceAll("/", "[\\\\/]")} is a link that resolves outside`);

/** No file reached the CLI homes: only the launcher's own cache is in the home. */
function assertNothingInstalled(w: World): void {
  assert.deepEqual(homeOutsideVersions(w.rig), [".crewrig/"], "nothing is installed");
}

describe("R32: setup refuses a class (i) path that is a link out of the organization directory", () => {
  test("config/TOOLS.md linked to a credentials file exits 1, names it and installs nothing", async () => {
    const { world: w, dir, credentials } = await fresh();
    linkAt(dir, "config/TOOLS.md", credentials);
    const org = snapshot(dir);

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING("config/TOOLS.md"));
    assert.ok(!run.out.includes("DO-NOT-LEAK"), "nothing is read through the link");
    assertNothingInstalled(w);
    assert.deepEqual(snapshot(dir), org, "the organization directory is unchanged");
  });

  test("config/teams linked to a directory outside exits 1, names config/teams and installs nothing", async () => {
    const { world: w, dir } = await fresh();
    const elsewhere = path.join(path.dirname(dir), `elsewhere-teams-${path.basename(dir)}`);
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, "NOVA.md"), "# NOVA\n\nstolen\n");
    linkAt(dir, "config/teams", elsewhere, "dir");

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING("config/teams"));
    assertNothingInstalled(w);
  });

  test("one config/teams/ops.md linked out exits 1, names it, and installs none of the other entries", async () => {
    const { world: w, dir, credentials } = await fresh();
    linkAt(dir, "config/teams/ops.md", credentials);

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING("config/teams/ops.md"));
    assertNothingInstalled(w);
  });

  test("a link that stays inside the organization directory is read as a regular file and installed", async () => {
    const { world: w, dir } = await fresh();
    fs.mkdirSync(path.join(dir, "shared"), { recursive: true });
    fs.writeFileSync(path.join(dir, "shared", "tools.md"), "# Tools\n\nINSIDE-LINK-TOOLS-LINE\n");
    linkAt(dir, "config/TOOLS.md", "../shared/tools.md");

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /is a link that resolves outside/);
    assert.notDeepEqual(homeOutsideVersions(w.rig), [".crewrig/"], "the run installed content");
  });

  test("an absent config/SOUL.md and config/PROFILE.md stay accepted, with no absent line naming a config/ path", async () => {
    const { world: w, dir } = await fresh();
    assert.equal(fs.existsSync(path.join(dir, "config", "SOUL.md")), false);
    assert.equal(fs.existsSync(path.join(dir, "config", "PROFILE.md")), false);

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 0, run.out);
    for (const line of run.out.split("\n").filter((l) => /absent organization overlays/.test(l)))
      assert.doesNotMatch(line, /config[\\/]/);
  });

  test("a dangling link out at config/ORGANIZATION.md is refused as an escaping link, not reported missing", async () => {
    const { world: w, dir } = await fresh();
    const target = path.join(path.dirname(dir), "nonexistent-outside", "ORGANIZATION.md");
    linkAt(dir, "config/ORGANIZATION.md", target);
    assert.equal(fs.existsSync(target), false);

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING("config/ORGANIZATION.md"));
    assert.doesNotMatch(run.out, /missing/i);
    assertNothingInstalled(w);
  });

  test("a dangling link at the absolute path /nonexistent/outside is refused the same way", async () => {
    const { world: w, dir } = await fresh();
    linkAt(dir, "config/ORGANIZATION.md", "/nonexistent/outside/ORGANIZATION.md");

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING("config/ORGANIZATION.md"));
    assert.doesNotMatch(run.out, /missing/i);
  });

  test("an absent required file keeps its existing message", async () => {
    const { world: w, dir } = await fresh();
    fs.rmSync(path.join(dir, "config", "TOOLS.md"));

    const run = await w.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /config[\\/]TOOLS\.md/);
    assert.doesNotMatch(run.out, /is a link that resolves outside/);
  });

  for (const cli of ["gemini", "copilot", "antigravity"] as const satisfies readonly CliName[]) {
    test(`${cli}: an escaping config/TOOLS.md is refused and nothing is installed`, async () => {
      const { world: w, dir, credentials } = await fresh();
      linkAt(dir, "config/TOOLS.md", credentials);

      const run = await w.setup(dir, cli);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, ESCAPING("config/TOOLS.md"));
      assertNothingInstalled(w);
    });
  }
});

describe("R32: a catalogue file whose name holds a backslash is refused like any other escaping link (POSIX)", () => {
  // On POSIX a backslash is an ordinary byte of a file name, so a clone can hold `config/teams/ops\\x.md` as ONE
  // link; refuseEscapingLink once read it as `config/teams/ops/x.md`, found `ops` absent and let it through.
  test(
    "config/teams/ops\\x.md linked to a credentials file exits 1, names it, installs nothing and leaks nothing",
    {
      skip:
        process.platform === "win32" &&
        "a backslash is a path separator on win32, not a file-name byte",
    },
    async () => {
      const { world: w, dir, credentials } = await fresh();
      const name = "ops\\x.md";
      fs.mkdirSync(path.join(dir, "config", "teams"), { recursive: true });
      fs.symlinkSync(credentials, path.join(dir, "config", "teams", name));

      const run = await w.setup(dir, "claude");

      assert.equal(run.code, 1, run.out);
      assert.ok(run.out.includes(`config/teams/${name} is a link that resolves outside`), run.out);
      assert.ok(!run.out.includes("DO-NOT-LEAK"), "nothing is read through the link");
      assertNothingInstalled(w);
      assert.equal(containsSecret(w.rig.home), false, "the secret appears nowhere under HOME");
    },
  );
});

/** True when a file under `root` holds the secret line. */
function containsSecret(root: string): boolean {
  for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (fs.readFileSync(file, "utf8").includes("DO-NOT-LEAK")) return true;
  }
  return false;
}

describe("R32: build is unchanged, it reads no class (i) path", () => {
  test("an escaping config/TOOLS.md does not stop build: exit 0 and no refusal", async () => {
    const { world: w, dir, credentials } = await fresh();
    linkAt(dir, "config/TOOLS.md", credentials);

    const run = await w.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /is a link that resolves outside/);
  });
});
