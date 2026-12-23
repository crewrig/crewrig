// crewrig-author-format.test.ts — `node crewrig author format` THROUGH THE LAUNCHER (spec 0320 R1, R2, R4, R16, R18): the
// archive of manifest.txt, a fixture organization directory and a temporary HOME. Each case checks what the command prints
// or refuses, its exit code, that it wrote nothing (the organization tree, the home and the version root are unchanged),
// and that no program was started. The reference of the pinned version is present in the staged archive before any case
// runs: `testManifestEntries` drops a `dist/` entry the build has not produced, so an absent reference would otherwise look
// like the missing-reference case of R4.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";

import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { archiveOfVersion } from "./lib/org-rig.ts";
import { readTarGz } from "./lib/tar-reader.ts";
import {
  digestsOf,
  newRuntimeWorld,
  requireIsolation,
  runtimeArchive,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

/** The reference of the archive, beneath the version root (spec 0320 R4). */
const REFERENCE = "dist/reference/organization-format.md";

/** A path of the CrewRig repository that the reference must not name (spec 0320 R5), outside a URL. */
const REPO_PATH = /artifacts\/(?:core|community)\/|(?<!\/)\b(?:scripts|specs|docs)\//;

let world: RuntimeWorld;

before(() => requireIsolation(rigs));

before(async () => {
  const names = readTarGz(runtimeArchive().file).map((record) => record.path);
  assert.ok(
    names.some((name) => name === REFERENCE || name.endsWith(`/${REFERENCE}`)),
    `the staged archive holds no ${REFERENCE}; run the component build first`,
  );
  world = await newRuntimeWorld(rigs, servers);
  await world.cache();
});

/** Run `author format` with `args` and check that it wrote nothing and started no program. */
async function runFormat(args: readonly string[], rw: RuntimeWorld = world) {
  const snapshot = digestsOf(rw);
  const run = await rw.run(["author", "format", ...args]);

  assert.deepEqual(digestsOf(rw), snapshot, `author format ${args.join(" ")} wrote something`);
  assert.deepEqual(rw.stubs.calls(), [], `author format ${args.join(" ")} started a program`);
  return run;
}

function referenceOf(rw: RuntimeWorld): string {
  return fs.readFileSync(path.join(rw.versionRoot, REFERENCE), "utf8");
}

describe("R1, R4: the reference of the pinned version is printed", () => {
  test("no option: the reference of the archive, byte for byte, exit 0", async () => {
    const run = await runFormat([]);

    assert.equal(run.code, 0, run.out);
    assert.equal(run.stdout, referenceOf(world));
    assert.match(run.stdout, /^# Organization Component Format\n/);
    assert.doesNotMatch(run.stdout, REPO_PATH);
  });

  test("--org-dir names the organization directory: the same output", async () => {
    const run = await runFormat(["--org-dir", world.org]);

    assert.equal(run.code, 0, run.out);
    assert.equal(run.stdout, referenceOf(world));
  });

  test("--path: the absolute path of the reference in the version root, exit 0", async () => {
    const run = await runFormat(["--path"]);
    const expected = path.join(fs.realpathSync(world.versionRoot), REFERENCE);

    assert.equal(run.code, 0, run.out);
    assert.equal(run.stdout.trim(), expected);
    assert.ok(path.isAbsolute(run.stdout.trim()), run.stdout);
  });

  test("the organization directory holds no copy of the reference (init does not copy it)", async () => {
    await runFormat([]);

    assert.equal(fs.existsSync(path.join(world.org, "dist", "reference")), false);
  });
});

describe("R4: --section prints one section by its slug; a heading in a code fence is no section", () => {
  test("--section principles: the heading and its body, and no following section, exit 0", async () => {
    const run = await runFormat(["--section", "principles"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /^## Principles\n/);
    assert.doesNotMatch(run.stdout, /^## Supported Component Types/m);
  });

  test("a section with subsections prints them: build-outputs holds its three ### headings", async () => {
    const run = await runFormat(["--section", "build-outputs"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /^## Build Outputs\n/);
    assert.match(run.stdout, /^### Command: /m);
    assert.match(run.stdout, /^### Agent: /m);
  });

  test("a line of `# ...` inside a code fence names no section: exit 1, and the slug is not listed", async () => {
    const run = await runFormat(["--section", "universal-metadata-required"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    assert.doesNotMatch(run.stderr, /universal-metadata-required/);
  });
});

describe("R4: an unknown slug is refused, naming the slugs", () => {
  test("exit 1, the slugs named, nothing printed, the argument not echoed", async () => {
    const run = await runFormat(["--section", "no-such-section"]);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    for (const slug of ["organization-component-format", "principles", "validation-rules"]) {
      assert.ok(run.stderr.includes(slug), `${slug} missing from: ${run.stderr}`);
    }
    assert.ok(!run.stderr.includes("no-such-section"), `the argument is echoed: ${run.stderr}`);
  });
});

describe("R1: usage errors are exit 2, print nothing, and never echo an argument", () => {
  test("a closed set of arguments: each refused case exits 2 and names the usage", async () => {
    const cases: ReadonlyArray<readonly string[]> = [
      ["--path", "--section", "principles"],
      ["--section"],
      ["--section", "--path"],
      ["--path", "--path"],
      ["--section", "principles", "--section", "validation-rules"],
      ["--org-dir", "ECHO-ORG", "--org-dir", "ECHO-ORG"],
      ["--bogus"],
      ["ECHO-PROBE"],
    ];
    for (const args of cases) {
      const run = await runFormat(args);

      assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
      assert.equal(run.stdout, "", args.join(" "));
      assert.match(run.stderr, /usage: node crewrig author format/, args.join(" "));
      assert.ok(!run.stderr.includes("ECHO"), `${args.join(" ")} is echoed: ${run.stderr}`);
    }
  });

  test("an organization directory that does not exist is exit 1, nothing printed", async () => {
    const run = await runFormat(["--org-dir", path.join(world.rig.root, "no-such-organization")]);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
  });
});

describe("R4: a missing reference is one message that names the pinned version", () => {
  test("the archive of a version without the reference: exit 1, the version named", async () => {
    const archive = archiveOfVersion("1.0.0-test.3", { remove: [REFERENCE] });
    const rw = await newRuntimeWorld(rigs, servers, { archive });
    await rw.cache();

    const run = await runFormat([], rw);

    assert.equal(run.code, 1, run.out);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /format reference is missing/);
    assert.match(run.stderr, /1\.0\.0-test\.3/);
    assert.equal(run.stderr.trim().split("\n").length, 1, run.stderr);
  });
});

describe("R4: each pinned version prints the reference of its own archive", () => {
  test("two archives, two references: each pin prints its own", async () => {
    const first = "# Reference of 1.0.0-test.4\n\n## Principles\n\nFirst.\n";
    const second = "# Reference of 1.0.0-test.5\n\n## Principles\n\nSecond.\n";
    const one = await newRuntimeWorld(rigs, servers, {
      archive: archiveOfVersion("1.0.0-test.4", { replace: { [REFERENCE]: first } }),
    });
    const two = await newRuntimeWorld(rigs, servers, {
      archive: archiveOfVersion("1.0.0-test.5", { replace: { [REFERENCE]: second } }),
    });
    await one.cache();
    await two.cache();

    const printedOne = await runFormat([], one);
    const printedTwo = await runFormat([], two);

    assert.equal(printedOne.code, 0, printedOne.out);
    assert.equal(printedOne.stdout, first);
    assert.equal(printedTwo.code, 0, printedTwo.out);
    assert.equal(printedTwo.stdout, second);
  });
});
