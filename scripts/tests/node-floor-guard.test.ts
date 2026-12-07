// node-floor-guard.test.ts — tests for scripts/lib/node-floor-guard.js (spec 0240 R1-R3).
//
// The pre-24 failure path itself runs in the `node-floor-guard` CI capability
// on a real Node.js 20; here `evaluate` is exercised directly for the version
// matrix, and the file is executed on the running (>= 24) Node.js.
//
// The opt-in `--deps` mode is covered two ways: `evaluateDeps` as a pure
// function, and the file itself, copied into a scratch repository root so the
// check runs against a tree with no node_modules.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GUARD = path.join(REPO, "scripts", "lib", "node-floor-guard.js");

interface Verdict {
  ok: boolean;
  message: string;
}

interface Guard {
  FLOOR: number;
  evaluate: (versionString: string) => Verdict;
  evaluateDeps: (existsFn: (relativePath: string) => boolean) => Verdict;
}

const guard = createRequire(import.meta.url)(GUARD) as Guard;

describe("evaluate", () => {
  test("the floor is 24", () => {
    assert.equal(guard.FLOOR, 24);
  });

  for (const version of ["v24.0.0", "v26.1.0"]) {
    test(`accepts ${version}`, () => {
      assert.deepEqual(guard.evaluate(version), { ok: true, message: "" });
    });
  }

  for (const version of ["v20.19.5", "v20.19.24", "v22.12.0", "v0.12.18"]) {
    test(`rejects ${version} with the stable diagnostic`, () => {
      const verdict = guard.evaluate(version);
      assert.equal(verdict.ok, false);
      assert.ok(verdict.message.includes("requires Node.js >= 24"), verdict.message);
      assert.ok(verdict.message.includes(`${version} detected`), verdict.message);
      assert.ok(verdict.message.includes("https://nodejs.org/en/download"), verdict.message);
    });
  }

  test("rejects an unparseable version string", () => {
    assert.equal(guard.evaluate("garbage").ok, false);
  });
});

describe("direct execution on the running Node.js", () => {
  test("exits 0 with empty stdout and stderr", () => {
    const res = spawnSync(process.execPath, [GUARD], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, "");
    assert.equal(res.stderr, "");
  });
});

describe("evaluateDeps (--deps, opt-in)", () => {
  test("accepts when node_modules/js-yaml/package.json exists", () => {
    const asked: string[] = [];
    const verdict = guard.evaluateDeps((relativePath) => {
      asked.push(relativePath);
      return true;
    });
    assert.deepEqual(verdict, { ok: true, message: "" });
    assert.deepEqual(asked, ["node_modules/js-yaml/package.json"]);
  });

  test("rejects a missing js-yaml with one line naming the remedy", () => {
    const verdict = guard.evaluateDeps(() => false);
    assert.equal(verdict.ok, false);
    assert.ok(verdict.message.includes("run: task lint-bootstrap"), verdict.message);
    assert.ok(verdict.message.includes("node_modules/js-yaml"), verdict.message);
    assert.equal(verdict.message.includes("\n"), false);
  });
});

/**
 * Creates a scratch repository root under os.tmpdir() holding a copy of the
 * guard at scripts/lib/, runs `body` with it, and removes the root afterwards.
 * The guard resolves its repository root from its own location, so the copy
 * makes the root the scratch directory and leaves the real node_modules out.
 */
function withScratchRoot(body: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), "node-floor-guard-"));
  try {
    mkdirSync(path.join(root, "scripts", "lib"), { recursive: true });
    copyFileSync(GUARD, path.join(root, "scripts", "lib", "node-floor-guard.js"));
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runCopy(root: string, args: string[]) {
  return spawnSync(
    process.execPath,
    [path.join(root, "scripts", "lib", "node-floor-guard.js"), ...args],
    { encoding: "utf8", cwd: root },
  );
}

describe("--deps on a scratch root with no node_modules", () => {
  test("exits 1 with one stderr line naming the remedy", () => {
    withScratchRoot((root) => {
      const res = runCopy(root, ["--deps"]);
      assert.equal(res.status, 1, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr.trimEnd().split("\n").length, 1, res.stderr);
      assert.ok(res.stderr.includes("run: task lint-bootstrap"), res.stderr);
    });
  });

  test("exits 0 with empty stdout and stderr once js-yaml is installed", () => {
    withScratchRoot((root) => {
      const pkgDir = path.join(root, "node_modules", "js-yaml");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(path.join(pkgDir, "package.json"), "{}\n");
      const res = runCopy(root, ["--deps"]);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr, "");
    });
  });
});

describe("default mode on a scratch root with no node_modules", () => {
  test("exits 0 with empty stdout and stderr (no dependency check)", () => {
    withScratchRoot((root) => {
      const res = runCopy(root, []);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout, "");
      assert.equal(res.stderr, "");
    });
  });
});
