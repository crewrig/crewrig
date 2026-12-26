// Spec 0318 R3 and R5, spec 0310 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { resolveManifest } from "../lib/framework-release/manifest.ts";
import type { ShippedFile } from "../lib/framework-release/manifest.ts";
import {
  INTERIM_EXEMPTIONS,
  findSelfContainedViolations,
  formatReport,
} from "../lib/framework-release/self-contained.ts";
import { generateFormatReference } from "../lib/format-reference/generate.ts";
import { testManifestRecords } from "./lib/launcher-rig.ts";
import { REPO, listOf, check, ex, tokensOf } from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: the vault AGENTS.md mention is not a finding", () => {
  const FILE = "artifacts/core/system-context/obsidian-protocol.md";
  const VAULT = "If an `AGENTS.md` file exists at the root of the Obsidian vault, the";

  it("does not report the vault root sentence", () => {
    const files = listOf({ [FILE]: `# p\n${VAULT}\nagent follows it.\n` });

    assert.deepEqual(tokensOf(check(files), FILE), []);
  });

  it("still reports another AGENTS.md mention in the same file", () => {
    const files = listOf({ [FILE]: `# p\n${VAULT}\nRead \`AGENTS.md\` first.\n` });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => [f.line, f.token]),
      [[3, "AGENTS.md"]],
    );
  });

  it("yields no AGENTS.md finding for the real file of this checkout", () => {
    const real = path.join(REPO, FILE);
    const files: ShippedFile[] = [{ path: FILE, abs: real, mode: 0o644 }];

    const result = check(files);

    assert.deepEqual(
      tokensOf(result, FILE).filter((t) => t === "AGENTS.md"),
      [],
    );
  });
});

// ------------------------------------------------------- the generated format reference (spec 0320 R5)

describe("self-contained check: the generated format reference is read as an explicit extra path", () => {
  const REFERENCE = "dist/reference/organization-format.md";
  const TEXT = "# Reference\n\nThe rule is in `docs/x.md`.\n";

  it("is not read without the extra path: dist/reference/ is outside the shipped set (R3 is not widened)", () => {
    const files = listOf({ [REFERENCE]: TEXT });

    assert.deepEqual(tokensOf(check(files), REFERENCE), []);
  });

  it("is read with the extra path: the CrewRig path it names is a finding of that file", () => {
    const files = listOf({ [REFERENCE]: TEXT });

    assert.deepEqual(tokensOf(check(files, [], [], [REFERENCE]), REFERENCE), ["docs/x.md"]);
  });

  it("an extra path that the list does not hold is not read", () => {
    const files = listOf({ "dist/other.md": TEXT });

    assert.deepEqual(check(files, [], [], [REFERENCE]).findings, []);
  });

  it("the generated reference of this checkout passes, and its text is read through the extra path", () => {
    // Generated in memory from the tracked source, as the build generates it: no built dist/ is needed.
    const source = fs.readFileSync(path.join(REPO, "artifacts", "FORMAT.md"), "utf8");
    const text = generateFormatReference(source, "artifacts/FORMAT.md");

    assert.deepEqual(check(listOf({ [REFERENCE]: text }), [], [], [REFERENCE]).findings, []);
    const appended = `${text}\nSee \`docs/x.md\`.\n`;
    assert.deepEqual(
      tokensOf(check(listOf({ [REFERENCE]: appended }), [], [], [REFERENCE]), REFERENCE),
      ["docs/x.md"],
    );
  });
});

// ------------------------------------------------------------------------- the real manifest

describe("self-contained check: the real manifest list", () => {
  // The staged extension trees (dist/extensions) are bundled by esbuild, a devDependency that this lane does not
  // install: their bundles are checked with their first-party inputs by framework-release-extensions-bundle.test.ts.
  const files = resolveManifest(REPO, testManifestRecords()).filter(
    (file) => !file.path.startsWith("dist/extensions/"),
  );
  // The built copies under dist/ exist only after `build-components`; a checkout without them cannot
  // match their entries (the release build runs on a built tree and does).
  const built = fs.existsSync(path.join(REPO, "dist", "library"));
  const interim = built
    ? INTERIM_EXEMPTIONS
    : INTERIM_EXEMPTIONS.filter((e) => !e.file.startsWith("dist/"));

  it("yields no finding and no stale exemption", () => {
    const result = findSelfContainedViolations(files, interim);

    assert.deepEqual(formatReport(result), []);
  });

  it("needs each interim exemption: without the list, every entry matches a real finding", () => {
    const bare = findSelfContainedViolations(files, []);

    for (const e of interim) {
      assert.ok(
        bare.findings.some((f) => f.path === e.file && f.token === e.token),
        `interim entry is stale against the real manifest: ${e.file} ${e.token} (${e.ticket})`,
      );
    }
  });

  // The interim list is empty (#2581), so the two cases below keep the mechanism proved over the real set.
  const FILE = "artifacts/core/rules/synthetic-exemption.md";
  const seeded = () => [...files, ...listOf({ [FILE]: "See `docs/x.md`.\n" })];

  it("hides a finding of the real set plus one seeded file through its live entry", () => {
    const bare = findSelfContainedViolations(seeded(), []);
    assert.deepEqual(
      bare.findings.map((f) => [f.path, f.token]),
      [[FILE, "docs/x.md"]],
    );

    const result = findSelfContainedViolations(seeded(), [ex(FILE, "docs/x.md")]);

    assert.deepEqual(formatReport(result), []);
  });

  it("reports an entry that no file of the real set needs as stale", () => {
    const stale = ex("artifacts/library/skills/harness-curator/SKILL.md", "docs/gone.md");

    const result = findSelfContainedViolations(files, [stale]);

    assert.deepEqual(result.staleExemptions, [stale]);
  });

  it("keeps the system-context store at its five files", () => {
    // test-select: scans artifacts/core/system-context/**
    const dir = "artifacts/core/system-context";
    const tracked = spawnSync("git", ["ls-tree", "--name-only", "HEAD", `${dir}/`], {
      cwd: REPO,
      encoding: "utf8",
    });
    assert.equal(tracked.status, 0, tracked.stderr);
    const atHead = tracked.stdout
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => path.posix.basename(l))
      .sort();

    const onDisk = fs.readdirSync(path.join(REPO, dir)).sort();

    assert.equal(atHead.length, 5, "the system-context store holds five store files");
    assert.deepEqual(onDisk, atHead);
  });
});
