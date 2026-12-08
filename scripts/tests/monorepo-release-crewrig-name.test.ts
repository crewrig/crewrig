// Spec 0310 R2 as amended by delta-02: an extension directory whose name starts with `crewrig` is refused
// (exit 2, nothing written); a name that merely contains `crewrig` is not, and without one the driver behaves as before.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { checkout, GITHUB, initRepo, run, useCheckout } from "./lib/release-main-fixture.ts";

useCheckout();

describe("extension named crewrig", () => {
  it("is refused with exit 2 before any output", async () => {
    initRepo("main");
    fs.mkdirSync(path.join(checkout, "extensions", "core", "crewrig"), { recursive: true });
    const result = await run(GITHUB);
    assert.equal(result.code, 2);
    assert.equal(result.err.length, 1);
    assert.match(
      result.err[0] ?? "",
      /^Error: extension directory name starts with crewrig \(extensions\/core\/crewrig\): its tag would collide with the framework release tag crewrig-v\*$/,
    );
    assert.deepEqual(result.out, []);
  });

  it("is refused when its name starts with crewrig, before any tag is created", async () => {
    initRepo("main");
    fs.mkdirSync(path.join(checkout, "extensions", "core", "crewrig-vscode"), { recursive: true });
    const result = await run(GITHUB);
    assert.equal(result.code, 2);
    assert.equal(result.err.length, 1);
    assert.match(
      result.err[0] ?? "",
      /^Error: extension directory name starts with crewrig \(extensions\/core\/crewrig-vscode\): its tag would collide with the framework release tag crewrig-v\*$/,
    );
    assert.deepEqual(result.out, []);
    assert.deepEqual(result.seen, { mirrorEnvs: [], mirrorDirs: [], syncs: [] });
  });

  it("does not refuse a name that merely contains crewrig", async () => {
    initRepo("main");
    fs.mkdirSync(path.join(checkout, "extensions", "core", "my-crewrig"), { recursive: true });
    const result = await run({ ...GITHUB, RELEASE_DRY_RUN: "true" });
    assert.notEqual(result.code, 2, result.err.join("\n"));
  });
});
