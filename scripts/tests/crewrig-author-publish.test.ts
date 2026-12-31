// crewrig-author-publish.test.ts — `node crewrig author publish` (spec 0333 R1 to R8 and its scenarios). The command runs in
// this process over a stateful fake forge (lib/fake-publication-forge.ts) and real git over a local bare remote.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import { originForge } from "../lib/crewrig-cli/author/extensions/propose.ts";
import { hostMatches, remoteLocation } from "../lib/crewrig-cli/forge.ts";
import { disposeSandboxes, git, put, treeSnapshot } from "./lib/author-rig.ts";
import { LOCK, entry, extension, json, lockOf } from "./lib/author-extension-rig.ts";
import { release, writes } from "./lib/fake-publication-forge.ts";
import {
  BRANCH,
  PLACES,
  assetDigest,
  branchLock,
  hasLock,
  lockDigests,
  makeWorld,
  mergeRequest,
  publish,
  readLock,
  remoteTip,
  seedBranch,
  sha256,
  type ForgeName,
  type World,
} from "./lib/publication-rig.ts";

afterEach(() => disposeSandboxes());

const FORGES = Object.keys(PLACES) as ForgeName[];
const TGZ = "audit-1.0.0.tgz";
const TAG = "audit-v1.0.0";
const OTHER = "b".repeat(64);
/** A gzip stream that is not what `publish` would build. */
const FOREIGN = Buffer.from("H4sIAAAAAAAAAwMAAAAAAAAAAAA=", "base64");

async function ok(world: World, argv: readonly string[] = []) {
  const run = await publish(world, argv);
  assert.equal(run.code, 0, run.all);
  assert.deepEqual(world.forge.unknown, []);
  return run;
}

const lockedEntries = (text: string) =>
  (JSON.parse(text) as { extensions: Record<string, { version: string }> }).extensions;
const tags = (world: World) => world.forge.releases.map((item) => item.tag).sort();
const locked = (digest: string, name = "audit") =>
  lockOf({ [name]: entry(name, "1.0.0", { sha256: digest }) });

describe("R3, R5, R6: a new version is released and its lock proposed", () => {
  for (const place of FORGES) {
    test(`${place}: the release, its asset, the lock of the asset's digest and one request`, async () => {
      const world = makeWorld({ place });
      const main = remoteTip(world, "main");
      const head = git(world.sb, world.repo, ["rev-parse", "HEAD"]);

      await ok(world, ["--propose"]);

      assert.deepEqual(tags(world), [TAG]);
      assert.equal(world.forge.releases[0]?.draft, false);
      assert.deepEqual(
        world.forge.releases[0]?.assets.map((asset) => asset.name),
        [TGZ],
      );
      const digest = assetDigest(world, "audit");
      assert.deepEqual(
        lockedEntries(readLock(world)).audit,
        entry("audit", "1.0.0", { sha256: digest }),
      );
      assert.equal(branchLock(world), readLock(world).trim());
      assert.deepEqual(
        world.forge.requests.map((r) => [r.head, r.base]),
        [[BRANCH, "main"]],
      );
      // One commit on the default branch that holds the lock and no other file; main, HEAD and the index stay.
      assert.equal(git(world.sb, world.bare, ["rev-parse", `${BRANCH}^`]), main);
      assert.equal(git(world.sb, world.bare, ["diff", "--name-only", "main", BRANCH]), LOCK);
      assert.equal(remoteTip(world, "main"), main);
      assert.equal(git(world.sb, world.repo, ["rev-parse", "HEAD"]), head);
      assert.equal(git(world.sb, world.repo, ["diff", "--cached", "--name-only"]), "");
      assert.equal(git(world.sb, world.repo, ["branch", "--show-current"]), "main");
    });

    test(`${place}: nothing new after the merge publishes nothing, changes nothing, opens no request`, async () => {
      const world = makeWorld({ place });
      await ok(world, ["--propose"]);
      mergeRequest(world);
      const before = treeSnapshot(world.org, [".git", "dist"]);
      const tip = remoteTip(world, BRANCH);
      world.forge.calls.length = 0;

      await ok(world, ["--propose"]);

      assert.deepEqual(writes(world.forge), []);
      assert.deepEqual(treeSnapshot(world.org, [".git", "dist"]), before);
      assert.equal(remoteTip(world, BRANCH), tip);
    });
  }

  test("a rerun before the merge updates the one open request and pushes nothing when the lock is the same", async () => {
    const world = makeWorld();
    await ok(world, ["--propose"]);
    const tip = remoteTip(world, BRANCH);

    await ok(world, ["--propose"]);

    assert.equal(remoteTip(world, BRANCH), tip);
    assert.equal(world.forge.requests.length, 1);
  });

  test("a later version replaces the one commit of the branch and keeps the one request", async () => {
    const world = makeWorld();
    await ok(world, ["--propose"]);
    for (const file of ["extension.json", "package.json"]) {
      const full = path.join(world.org, "extensions", "org", "audit", file);
      fs.writeFileSync(full, fs.readFileSync(full, "utf8").replace('"1.0.0"', '"1.1.0"'));
    }

    await ok(world, ["--propose"]);

    assert.equal(git(world.sb, world.bare, ["rev-list", "--count", `main..${BRANCH}`]), "1");
    assert.equal(lockedEntries(branchLock(world)).audit?.version, "1.1.0");
    assert.deepEqual(tags(world), [TAG, "audit-v1.1.0"]);
    assert.equal(world.forge.requests.length, 1);
  });

  test("an organization directory below the repository root: the lock of that directory is committed", async () => {
    const world = makeWorld({ subdirectory: "tools/org" });

    await ok(world, ["--propose"]);

    assert.equal(
      git(world.sb, world.bare, ["diff", "--name-only", "main", BRANCH]),
      `tools/org/${LOCK}`,
    );
  });

  test("without --propose the lock stays in the work tree and no git state changes", async () => {
    const world = makeWorld();
    const before = treeSnapshot(path.join(world.repo, ".git"));

    await ok(world);

    assert.equal(lockDigests(readLock(world)).audit, assetDigest(world, "audit"));
    assert.deepEqual(treeSnapshot(path.join(world.repo, ".git")), before);
    assert.equal(remoteTip(world, BRANCH), "");
    assert.deepEqual(world.forge.requests, []);
  });

  test("it runs no script of an extension and leaves CREWRIG-COMPONENTS.md alone (R2, R8)", async () => {
    const script = `node -e "require('fs').writeFileSync('ran','')"`;
    const scripts = Object.fromEntries(
      ["preinstall", "prepack", "build", "postpack"].map((n) => [n, script]),
    );
    const world = makeWorld({
      files: {
        ...extension("audit", {
          files: { "package.json": json({ name: "audit", version: "1.0.0", scripts }) },
        }),
        "CREWRIG-COMPONENTS.md": "# Components\n",
      },
    });

    await ok(world, ["--propose"]);

    assert.ok(!fs.existsSync(path.join(world.org, "extensions", "org", "audit", "ran")));
    assert.equal(
      fs.readFileSync(path.join(world.org, "CREWRIG-COMPONENTS.md"), "utf8"),
      "# Components\n",
    );
  });
});

describe("R3: an interrupted or partial publication is completed", () => {
  for (const place of FORGES) {
    test(`${place}: a release with no asset receives it`, async () => {
      const world = makeWorld({ place });
      world.forge.releases.push(release(TAG));

      await ok(world);

      assert.deepEqual(
        world.forge.releases.map((r) => [r.tag, r.draft, r.assets.length]),
        [[TAG, false, 1]],
      );
      assert.equal(lockDigests(readLock(world)).audit, assetDigest(world, "audit"));
    });
  }

  for (const place of ["github", "gitea"] as const) {
    test(`${place}: a draft with no asset receives it and is published`, async () => {
      const world = makeWorld({ place });
      world.forge.releases.push(release(TAG, {}, { draft: true }));

      await ok(world);

      assert.deepEqual(
        world.forge.releases.map((r) => [r.draft, r.assets.length]),
        [[false, 1]],
      );
    });

    test(`${place}: a draft that holds its asset is published, the asset untouched`, async () => {
      const world = makeWorld({ place });
      world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }, { draft: true }));

      await ok(world);

      assert.equal(world.forge.releases[0]?.draft, false);
      assert.equal(lockDigests(readLock(world)).audit, sha256(FOREIGN));
    });
  }

  test("a published asset is never replaced: the lock takes its bytes, not a fresh build's", async () => {
    const world = makeWorld();
    world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }));

    await ok(world);

    assert.deepEqual(writes(world.forge), []);
    assert.equal(lockDigests(readLock(world)).audit, sha256(FOREIGN));
    assert.ok(!fs.existsSync(path.join(world.org, "dist", "extensions", TGZ)), "nothing to pack");
  });

  test("an incompletely uploaded asset ends the run and publishes nothing", async () => {
    const world = makeWorld({ extensions: ["audit", "beta"] });
    world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }, { state: "new" }));

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.match(run.err, /audit-1\.0\.0\.tgz.*audit-v1\.0\.0.*by hand/);
    assert.deepEqual(writes(world.forge), []);
    assert.ok(!hasLock(world));
  });
});

describe("R3, R5: what a locked version holds never changes", () => {
  test("a replaced asset: exit 1 naming extension and version, its entry kept, the others written", async () => {
    const world = makeWorld({ extensions: ["audit", "beta"], files: locked(OTHER) });
    world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }));

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.match(run.err, /audit 1\.0\.0/);
    assert.deepEqual(lockDigests(readLock(world)), {
      audit: OTHER,
      beta: assetDigest(world, "beta"),
    });
    assert.deepEqual(lockDigests(branchLock(world)), lockDigests(readLock(world)));
  });

  for (const [what, releases] of [
    ["the release is gone", []],
    ["the release holds no asset", [release(TAG)]],
  ] as const) {
    test(`a locked asset whose ${what.replace("the ", "")}: nothing published, exit 1, entry kept`, async () => {
      const world = makeWorld({ files: locked(OTHER) });
      world.forge.releases.push(...structuredClone(releases));
      const before = readLock(world);

      const run = await publish(world, ["--propose"]);

      assert.equal(run.code, 1, run.all);
      assert.match(run.err, /audit 1\.0\.0/);
      assert.deepEqual(
        writes(world.forge).filter((call) => call.startsWith("gh release")),
        [],
      );
      assert.equal(readLock(world), before);
    });
  }

  for (const propose of [true, false]) {
    test(`a digest that only the dedicated branch holds counts ${propose ? "after the fetch of --propose" : "as last fetched"}`, async () => {
      const world = makeWorld();
      seedBranch(world, { audit: entry("audit", "1.0.0", { sha256: OTHER }) });
      if (!propose) git(world.sb, world.repo, ["fetch", "-q", "origin", BRANCH]);

      const run = await publish(world, propose ? ["--propose"] : []);

      assert.equal(run.code, 1, run.all);
      assert.deepEqual(
        writes(world.forge).filter((call) => call.startsWith("gh release")),
        [],
      );
      assert.equal(lockDigests(readLock(world)).audit, OTHER);
    });
  }

  test("without --propose a branch never fetched holds no digest", async () => {
    const world = makeWorld();
    seedBranch(world, { audit: entry("audit", "1.0.0", { sha256: OTHER }) });

    await ok(world);

    assert.equal(lockDigests(readLock(world)).audit, assetDigest(world, "audit"));
  });

  // R5: "so that no later proposal drops it". A download that fails must not cost the branch its recorded digest.
  test("a refused download does not drop the digest that only the dedicated branch records", async () => {
    const world = makeWorld({ extensions: ["audit", "beta"] });
    seedBranch(world, { audit: entry("audit", "1.0.0", { sha256: OTHER }) });
    world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }));
    world.forge.failMatch = "release download audit-v1.0.0";

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.equal(lockDigests(branchLock(world)).audit, OTHER, run.all);
  });

  test("a download that is not the uploaded file writes no entry and exits 1", async () => {
    const world = makeWorld();
    world.forge.served[TGZ] = FOREIGN.toString("base64");

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.ok(!hasLock(world));
    assert.equal(remoteTip(world, BRANCH), "");
  });

  test("an older asset that is no archive (a sign-in page) writes no entry and exits 1", async () => {
    const world = makeWorld();
    world.forge.releases.push(release(TAG, { [TGZ]: Buffer.from("<html>sign in</html>") }));

    const run = await publish(world);

    assert.equal(run.code, 1, run.all);
    assert.ok(!hasLock(world));
  });

  test("a lock that is already right stays byte-identical, CRLF and layout included", async () => {
    const world = makeWorld();
    world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }));
    const text = JSON.stringify(
      {
        schemaVersion: 1,
        extensions: { audit: entry("audit", "1.0.0", { sha256: sha256(FOREIGN) }) },
      },
      null,
      4,
    ).replaceAll("\n", "\r\n");
    put(world.org, LOCK, text);

    await ok(world);

    assert.equal(readLock(world), text);
  });
});

describe("R1, R2: the checks come before any write", () => {
  test("one invalid extension of two: exit 1 naming it, neither published, nothing written", async () => {
    const world = makeWorld({ files: extension("broken", { files: { "dist/index.js": null } }) });
    const before = treeSnapshot(world.org, [".git"]);

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.match(run.all, /broken/);
    assert.deepEqual(writes(world.forge), []);
    assert.deepEqual(treeSnapshot(world.org, [".git"]), before);
    assert.equal(remoteTip(world, BRANCH), "");
  });

  test("a lock of the wrong shape ends the run", async () => {
    const world = makeWorld({ files: { [LOCK]: json({ schemaVersion: 2, extensions: {} }) } });

    const run = await publish(world);

    assert.equal(run.code, 1, run.all);
    assert.deepEqual(world.forge.calls, []);
  });

  test("an unchanged version and a stale lock entry do not block: the stale entry is removed", async () => {
    const world = makeWorld({ files: lockOf({ gone: entry("gone") }) });

    await ok(world);

    assert.deepEqual(Object.keys(lockDigests(readLock(world))), ["audit"]);
  });

  test("no extension and no lock entry: one line, exit 0, no call, nothing written", async () => {
    const world = makeWorld({ extensions: [], declared: false });
    const before = treeSnapshot(world.org, [".git"]);

    const run = await ok(world, ["--propose"]);

    assert.equal(run.all.split("\n").length, 1, run.all);
    assert.deepEqual(world.forge.calls, []);
    assert.deepEqual(treeSnapshot(world.org, [".git"]), before);
  });

  for (const declared of [true, false]) {
    test(`lock entries and no extension, ${declared ? "with" : "without"} declarations: removed and proposed`, async () => {
      const world = makeWorld({ extensions: [], declared, files: lockOf({ gone: entry("gone") }) });

      await ok(world, ["--propose"]);

      assert.deepEqual(lockDigests(readLock(world)), {});
      assert.deepEqual(lockDigests(branchLock(world)), {});
      assert.equal(world.forge.requests.length, 1);
      assert.deepEqual(
        world.forge.calls.filter((call) => call[1] === "release" || call[1] === "api"),
        [],
      );
    });
  }

  for (const argv of [
    ["audit"],
    ["--force"],
    ["--dry-run", "--dry-run"],
    ["--dry-run", "--propose"],
    ["--org-dir"],
  ]) {
    test(`a usage error exits 2 and does nothing: ${argv.join(" ")}`, async () => {
      const world = makeWorld();

      const run = await publish(world, argv);

      assert.equal(run.code, 2, run.all);
      assert.match(run.err, /usage: node crewrig author publish/);
      assert.deepEqual(world.forge.calls, []);
    });
  }

  test("--org-dir names the organization directory", async () => {
    const world = makeWorld();

    const run = await publish({ ...world, org: world.sb.root }, ["--org-dir", world.org]);

    assert.equal(run.code, 0, run.all);
    assert.ok(hasLock(world));
  });
});

describe("R7: a dry run", () => {
  test("prints what it would publish and writes nothing, on the forge or on disk", async () => {
    const world = makeWorld();
    const before = treeSnapshot(world.org);

    const run = await ok(world, ["--dry-run"]);

    assert.match(run.out, /audit-v1\.0\.0/);
    assert.match(run.out, /would change for audit 1\.0\.0/);
    assert.deepEqual(writes(world.forge), []);
    assert.deepEqual(treeSnapshot(world.org), before);
  });

  test("a launched file that is not built fails it", async () => {
    const world = makeWorld({
      extensions: [],
      files: extension("broken", { files: { "dist/index.js": null } }),
    });

    const run = await publish(world, ["--dry-run"]);

    assert.equal(run.code, 1, run.all);
    assert.match(run.all, /broken/);
  });

  // Removing the entry of a removed extension is known without publishing anything.
  test("says the lock would change when it holds an entry that no extension names", async () => {
    const world = makeWorld({
      files: lockOf({
        audit: entry("audit", "1.0.0", { sha256: sha256(FOREIGN) }),
        gone: entry("gone"),
      }),
    });
    world.forge.releases.push(release(TAG, { [TGZ]: FOREIGN }));

    const run = await ok(world, ["--dry-run"]);

    assert.doesNotMatch(run.out, /the lock would not change/);
  });
});

describe("R4: a failure, then a rerun that completes what is missing and repeats nothing", () => {
  for (const place of FORGES) {
    test(`${place}: a refusal of each call in turn`, async () => {
      const options = { place, extensions: ["audit", "beta"] };
      const clean = makeWorld(options);
      await ok(clean, ["--propose"]);
      const calls = clean.forge.calls.length;
      assert.ok(calls >= 8, `${calls} calls`);

      for (let failing = 1; failing <= calls; failing += 1) {
        const world = makeWorld(options);
        const at = `call ${failing}: ${clean.forge.calls[failing - 1]?.slice(0, 3).join(" ")}`;
        world.forge.failCall = failing;

        const first = await publish(world, ["--propose"]);
        assert.equal(first.code, 1, `${at}\n${first.all}`);
        assert.match(
          first.err,
          new RegExp(`\\b${place === "github" ? "gh" : place === "gitlab" ? "glab" : "tea"}\\b`),
          at,
        );
        world.forge.failCall = undefined;
        const second = await publish(world, ["--propose"]);

        assert.equal(second.code, 0, `${at}\n${second.all}`);
        assert.deepEqual(world.forge.unknown, [], at);
        assert.deepEqual(
          world.forge.releases.map((r) => [r.tag, r.draft, r.assets.length]).sort(),
          [
            [TAG, false, 1],
            ["beta-v1.0.0", false, 1],
          ],
          at,
        );
        assert.deepEqual(
          lockDigests(branchLock(world)),
          { audit: assetDigest(world, "audit"), beta: assetDigest(world, "beta") },
          at,
        );
        assert.equal(world.forge.requests.length, 1, at);
        disposeSandboxes();
      }
    });
  }

  test("a tool that is not installed: exit 1 naming the tool, the extension and the operation", async () => {
    const world = makeWorld();
    const missing = { missing: true, status: null, stdout: "", stderr: "" };

    const run = await publish(world, [], {
      run: (_tool, args) =>
        args[0] === "api" ? { missing: false, status: 0, stdout: "[]", stderr: "" } : missing,
    });

    assert.equal(run.code, 1, run.all);
    assert.match(run.err, /audit-v1\.0\.0.*\bgh\b.*creating the release/);
  });

  test("Gitea with no login for the host is a missing authentication", async () => {
    const world = makeWorld({ place: "gitea" });

    const run = await publish(world, [], {
      run: () => ({ missing: false, status: 0, stdout: "[]", stderr: "" }),
    });

    assert.equal(run.code, 1, run.all);
    assert.match(run.err, /tea|Gitea/);
    assert.match(run.err, /authentication/);
  });

  // Every variable that gh, glab or tea reads a token from.
  for (const name of [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "GITLAB_TOKEN",
    "GITLAB_ACCESS_TOKEN",
    "OAUTH_TOKEN",
    "GITEA_TOKEN",
  ]) {
    test(`a refused call never prints the value of ${name}`, async () => {
      const world = makeWorld();
      const secret = "s3cr3t-token-value";
      world.forge.failMatch = "release create";
      world.forge.failText = `bad credentials ${secret} at https://user:${secret}@github.com/x`;

      const run = await publish(world, [], { env: { [name]: secret } });

      assert.equal(run.code, 1, run.all);
      assert.ok(!run.all.includes(secret), run.all);
    });
  }
});

describe("R6: the organization repository and its forge", () => {
  test("an undetermined forge: published, nothing pushed, exit 1 with the way to propose by hand", async () => {
    const world = makeWorld({ origin: "https://code.example.net/acme/org.git" });

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.deepEqual(tags(world), [TAG]);
    assert.equal(remoteTip(world, BRANCH), "");
    assert.match(run.err, /by hand/);
    assert.equal(lockDigests(readLock(world)).audit, assetDigest(world, "audit"));
  });

  test("a publication place on another forge: the request is opened on the forge of origin", async () => {
    const world = makeWorld({ place: "gitlab", origin: "git@github.com:acme/org.git" });

    await ok(world, ["--propose"]);

    const request = world.forge.calls.find((call) => call[1] === "pr" && call[2] === "create");
    assert.equal(request?.[0], "gh");
    assert.equal(request?.[4], "github.com/acme/org");
  });

  test("a refused request: the release stays, exit 1 says how, the default branch untouched", async () => {
    const world = makeWorld();
    const main = remoteTip(world, "main");
    world.forge.failMatch = "pr create";

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.deepEqual(tags(world), [TAG]);
    assert.match(run.err, /by hand/);
    assert.equal(remoteTip(world, "main"), main);
  });

  test("a refused push: exit 1 says how, no request", async () => {
    const world = makeWorld();
    git(world.sb, world.repo, [
      "config",
      "remote.origin.pushurl",
      path.join(world.sb.root, "absent"),
    ]);

    const run = await publish(world, ["--propose"]);

    assert.equal(run.code, 1, run.all);
    assert.deepEqual(tags(world), [TAG]);
    assert.match(run.err, /by hand/);
    assert.deepEqual(world.forge.requests, []);
  });

  test("with no git identity the commit is still written", async () => {
    const world = makeWorld();

    await ok(world, ["--propose"]);

    assert.notEqual(git(world.sb, world.bare, ["log", "-1", "--format=%an", BRANCH]), "");
  });

  test("the forge of a remote: the publication host, github.com, gitlab hosts, else none", () => {
    const at = (url: string) => remoteLocation(url)!;
    const place = { forge: "gitea", host: "git.example.com:3000", repository: "a/b" } as const;

    assert.equal(originForge(at("https://git.example.com:3000/a/b.git"), place), "gitea");
    assert.equal(originForge(at("ssh://git@git.example.com:22/a/b.git"), place), "gitea");
    assert.equal(originForge(at("git@git.example.com:a/b.git"), place), "gitea");
    assert.equal(originForge(at("https://git.example.com:4000/a/b.git"), place), undefined);
    assert.equal(originForge(at("https://github.com/a/b"), place), "github");
    assert.equal(originForge(at("https://gitlab.com/a/b"), undefined), "gitlab");
    assert.equal(originForge(at("git@gitlab.corp.example:a/b.git"), undefined), "gitlab");
    assert.equal(originForge(at("https://code.example.net/a/b"), undefined), undefined);
    assert.ok(hostMatches("Git.Example.com:443", at("https://git.example.com/a/b")));
  });
});
