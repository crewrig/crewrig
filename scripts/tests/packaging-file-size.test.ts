// packaging-file-size.test.ts — no TypeScript file the packaging migration adds passes 300 raw
// lines (spec 0257, repo convention of spec 0255 R4). Oxlint's `eslint/max-lines` is only a
// warning (.oxlintrc.json), so this suite turns the threshold into a gate for the covered files.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const LIMIT = 300;

// test-select: scans scripts/lib/packaging/**, scripts/lib/docs-index/**
// test-select: scans scripts/tests/tar-writer.test.ts, scripts/tests/packaging-file-size.test.ts, scripts/tests/docs-index.test.ts
// test-select: scans scripts/tests/packaging-release-package.test.ts, scripts/tests/packaging-release-package-cli.test.ts
// test-select: scans scripts/tests/packaging-spawn-tiers.test.ts, scripts/tests/packaging-entries.test.ts, scripts/tests/release-sync-manifests.test.ts
// test-select: scans scripts/tests/packaging-release-differential.test.ts, scripts/tests/packaging-release-differential-b.test.ts, scripts/tests/packaging-release-golden-portable.test.ts
// test-select: scans scripts/tests/windows-packaging-entries.test.ts, scripts/tests/lib/tar-reader.ts, scripts/tests/lib/docs-index-trees.ts
// test-select: scans scripts/tests/lib/release-sandbox.ts, scripts/tests/lib/packaging-release-*.ts, scripts/tests/lib/windows-packaging-*.ts
// test-select: scans scripts/build-docs-index.ts, scripts/package-extension.ts, scripts/package-extensions.ts
// test-select: scans scripts/release-package-extension.ts, scripts/release-sync-manifests.ts, scripts/monorepo-release.ts

const COVERED = {
  directories: ["scripts/lib/packaging", "scripts/lib/docs-index"],
  patterns: [
    /^scripts\/tests\/(tar-writer|packaging-file-size|docs-index|packaging-release-package|packaging-release-package-cli|packaging-spawn-tiers|packaging-entries|release-sync-manifests)\.test\.ts$/,
    /^scripts\/tests\/(packaging-release-differential|packaging-release-differential-b|packaging-release-golden-portable|windows-packaging-entries)\.test\.ts$/,
    /^scripts\/tests\/lib\/(tar-reader|docs-index-trees|release-sandbox)\.ts$/,
    /^scripts\/tests\/lib\/(packaging-release|windows-packaging)-[a-z-]+\.ts$/,
    /^scripts\/(build-docs-index|package-extension|package-extensions|release-package-extension|release-sync-manifests|monorepo-release)\.ts$/,
  ] as readonly RegExp[],
};

function tracked(): string[] {
  const res = spawnSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "scripts"],
    { cwd: REPO, encoding: "utf8" },
  );
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.split("\n").filter((rel) => rel.endsWith(".ts"));
}

function covered(rel: string): boolean {
  return (
    COVERED.directories.some((dir) => rel.startsWith(`${dir}/`)) ||
    COVERED.patterns.some((re) => re.test(rel))
  );
}

test("every file the packaging migration adds is at most 300 lines", () => {
  for (const dir of COVERED.directories) {
    assert.ok(fs.statSync(path.join(REPO, dir)).isDirectory(), `${dir} does not exist`);
  }
  const files = tracked().filter(covered);
  assert.ok(files.length > 0, "the covered set is empty: the scan is vacuous");
  const tooLong = files
    .map((rel) => ({
      rel,
      lines: fs.readFileSync(path.join(REPO, rel), "utf8").split("\n").length - 1,
    }))
    .filter(({ lines }) => lines > LIMIT)
    .map(({ rel, lines }) => `${rel}: ${lines} lines`);
  assert.deepEqual(tooLong, []);
});
