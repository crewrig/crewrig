// packaging-release-live-changelog.test.ts — no committed test stores the live changelog of
// hello-world (issue #2638). A release rewrites CHANGELOG.md, so a golden or a test that holds its
// hash or its first release heading breaks at the next release. The positive control obtains each
// form that a golden stores for the live file through the real observation path (the build/ digest,
// the archive entry digest, the <VERSION> heading and the raw heading) and asserts that a needle
// holds it, so a needle set that misses a form fails here. The raw sha256 has no writer: a golden
// holds the normalised text of a text file and the hashes of that text, so only the git grep
// covers it. It also holds the unit tests of pinHelloWorld, the remedy that the guard's failure
// message names.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { writeArchive } from "../lib/packaging/tar-writer.ts";
import {
  type FileMap,
  HELLO_WORLD_CHANGELOG,
  HELLO_WORLD_VERSION,
  pinHelloWorld,
} from "./lib/extension-trees.ts";
import { buildDigest, goldenFiles } from "./lib/packaging-release-golden.ts";
import { contentHash, normalise, observeFile } from "./lib/packaging-release-observe.ts";
import type { Names } from "./lib/packaging-release-observe.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const EXT = "extensions/core/hello-world";
const CHANGELOG = path.join(REPO, EXT, "CHANGELOG.md");
/** The environment of the git call: a GIT_* variable a hook exports would point git elsewhere. */
const GIT_ENV: NodeJS.ProcessEnv = {
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  HOME: os.homedir(),
  TMPDIR: os.tmpdir(),
  LC_ALL: "C",
};

/** The names a golden of the live extension is written with: its version, and the repository root. */
function liveNames(): Names {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, EXT, "extension.json"), "utf8")) as {
    version: string;
  };
  return { root: REPO, version: manifest.version };
}

/** The first release heading of the changelog, up to the bracket that closes its version. */
const HEADING = /^## \[hello-world-extension-v[^\]\n]*\]/m;

/** The text that the golden of the live changelog holds, observed with `names`. */
function storedChangelog(names: Names): string {
  const stored = goldenFiles({
    status: 0,
    stdout: "",
    stderr: "",
    files: { "CHANGELOG.md": observeFile(CHANGELOG, names) },
  });
  const golden = stored.get("files/CHANGELOG.md.golden");
  assert.ok(golden !== undefined, "the golden writer stores no text golden for the changelog");
  return golden;
}

/**
 * What a stored golden would hold for the live changelog of hello-world: its sha256 raw, the digest
 * a `build/` file stores and the digest an archive entry stores (both computed by the golden
 * writers' own functions, so they follow the writers), and its first release heading in both forms.
 */
function liveChangelogNeedles(): string[] {
  const names = liveNames();
  const raw = fs.readFileSync(CHANGELOG);
  const heading = HEADING.exec(raw.toString("utf8"))?.[0];
  assert.ok(heading !== undefined, "CHANGELOG.md of hello-world has no release heading");
  return [
    crypto.createHash("sha256").update(raw).digest("hex"),
    buildDigest(normalise(raw.toString("latin1"), names)),
    contentHash(raw, names),
    heading,
    heading.replaceAll(names.version, "<VERSION>"),
  ];
}

describe("no committed test stores the live changelog of hello-world (issue #2638)", () => {
  it("no tracked file under scripts/tests holds its sha256 or its first release heading", () => {
    const needles = liveChangelogNeedles();
    const found = spawnSync(
      "git",
      ["grep", "-l", "-F", ...needles.flatMap((needle) => ["-e", needle]), "--", "scripts/tests"],
      { cwd: REPO, env: GIT_ENV, encoding: "utf8" },
    );
    assert.ok(found.status === 0 || found.status === 1, found.stderr);
    const holders = found.status === 0 ? found.stdout.trim().split("\n") : [];
    assert.equal(
      holders.length,
      0,
      `${holders.join(", ")} stores the live CHANGELOG.md of hello-world (or its first release heading), ` +
        "which the next release rewrites: pin the subject with pinHelloWorld (scripts/tests/lib/extension-trees.ts) " +
        "and regenerate the stored value from the pinned subject instead",
    );
  });
});

describe("the guard's needles hold the live changelog as the goldens store it (issue #2638)", () => {
  const names = liveNames();
  const needles = liveChangelogNeedles();

  it("the build/ digest that _build.sha256.json.golden stores for a text file is a needle", () => {
    const obs = observeFile(CHANGELOG, names);
    const stored = goldenFiles({
      status: 0,
      stdout: "",
      stderr: "",
      files: { "build/CHANGELOG.md": obs },
    });
    const golden = stored.get("files/_build.sha256.json.golden");
    assert.ok(golden !== undefined, "the golden writer stores no _build digest");
    const digest = (JSON.parse(golden) as Record<string, string>)["build/CHANGELOG.md"];
    assert.ok(needles.includes(digest ?? ""), `${digest} is not among the needles`);
  });

  it("the sha256 that an archive entry golden stores for the changelog is a needle", () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "live-changelog-"));
    try {
      const tree = path.join(work, "tree");
      fs.mkdirSync(tree);
      fs.copyFileSync(CHANGELOG, path.join(tree, "CHANGELOG.md"));
      const archive = path.join(work, "live.tar.gz");
      writeArchive(tree, archive);
      const obs = observeFile(archive, names);
      const stored = goldenFiles({
        status: 0,
        stdout: "",
        stderr: "",
        files: { "live.tar.gz": obs },
      });
      const golden = stored.get("files/live.tar.gz.entries.json.golden");
      assert.ok(golden !== undefined, "the golden writer stores no entries golden");
      const { entries } = JSON.parse(golden) as { entries: { path: string; sha256: string }[] };
      const entry = entries.find((e) => e.path === "CHANGELOG.md");
      assert.ok(entry !== undefined, "the archive holds no CHANGELOG.md entry");
      assert.ok(needles.includes(entry.sha256), `${entry.sha256} is not among the needles`);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it("the <VERSION> heading that a golden stores for a text file is a needle", () => {
    const heading = HEADING.exec(storedChangelog(names))?.[0];
    assert.ok(
      heading !== undefined && needles.includes(heading),
      `${heading} is not among the needles`,
    );
  });

  it("the raw heading that a golden stores when it replaces no version is a needle", () => {
    // The docs and sync kinds observe with no version (makeBox), so their golden keeps the heading.
    const heading = HEADING.exec(storedChangelog({ root: REPO, version: "" }))?.[0];
    assert.ok(
      heading !== undefined && needles.includes(heading),
      `${heading} is not among the needles`,
    );
  });
});

/** A manifest of the subject that declares `version`, in the shape of the tracked ones. */
const manifest = (version: string): string =>
  `${JSON.stringify({ name: "hello-world", version, description: "A fixture." }, null, 2)}\n`;

describe("pinHelloWorld pins the version only when the manifests agree (issue #2638)", () => {
  it("pins the version in both manifests when they declare the same one", () => {
    const files: FileMap = {
      "extension.json": manifest("4.5.6"),
      "package.json": manifest("4.5.6"),
      "CHANGELOG.md": "Release notes.\n",
    };
    const out = pinHelloWorld(files);
    assert.equal(out["extension.json"], manifest(HELLO_WORLD_VERSION));
    assert.equal(out["package.json"], manifest(HELLO_WORLD_VERSION));
    assert.equal(out["CHANGELOG.md"], HELLO_WORLD_CHANGELOG);
    assert.equal(files["extension.json"], manifest("4.5.6"), "the input is not changed");
  });

  it("pins neither manifest when they disagree, and pins the changelog", () => {
    const out = pinHelloWorld({
      "extension.json": manifest("5.0.0"),
      "package.json": manifest("2.1.1"),
      "CHANGELOG.md": "Release notes.\n",
    });
    assert.equal(out["extension.json"], manifest("5.0.0"));
    assert.equal(out["package.json"], manifest("2.1.1"));
    assert.equal(out["CHANGELOG.md"], HELLO_WORLD_CHANGELOG);
  });

  it("pins extension.json alone when there is no package.json", () => {
    const out = pinHelloWorld({
      "extension.json": manifest("4.5.6"),
      "CHANGELOG.md": "Release notes.\n",
    });
    assert.equal(out["extension.json"], manifest(HELLO_WORLD_VERSION));
    assert.equal(out["package.json"], undefined);
    assert.equal(out["CHANGELOG.md"], HELLO_WORLD_CHANGELOG);
  });
});
