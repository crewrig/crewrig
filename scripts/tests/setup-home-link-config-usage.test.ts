// setup-home-link-config-usage.test.ts — the usage-capture writers (enable, remove, re-inject, keep, rewrite) on a
// settings file under a symbolic link on the way from HOME (issue #2347). Each writer returns 0 before its write: the file
// is neither changed nor backed up through the link, and the link is named once and the file once. The controls run the
// same writer under a regular folder, where the file changes. The writers run the real checkout's capture scripts, so the
// group is skipped where the rig cannot run (the shared SKIP: POSIX and jq).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { usageCaptureKeep } from "../lib/setup/usage-capture-keep.ts";
import { usageCaptureRewrite } from "../lib/setup/usage-capture.ts";
import {
  usageCaptureEnable,
  usageCaptureReinject,
  usageCaptureRemove,
} from "../lib/setup/usage-capture-write.ts";
import { cap, checkout, configOf, floorOk, pretty, runCtx, SKIP } from "./lib/usage-capture-rig.ts";
import {
  assertSkipped,
  backupsUnder,
  joined,
  linkUnder,
  put,
  removeScratch,
  scratchDir,
  treeOf,
} from "./setup-home-link-fixtures.ts";

afterEach(() => removeScratch());

describe("usage-capture writers: the settings file under a link", { skip: SKIP }, () => {
  it("enable, remove and re-inject neither write nor back up through the link; the file is named once", () => {
    const co = checkout();
    const home = scratchDir();
    const { link, target } = linkUnder(home, scratchDir(), ".claude");
    const file = path.join(home, ".claude", "settings.json");
    put(path.join(target, "settings.json"), pretty(configOf("claude", [cap(co, "claude")])));
    const before = treeOf(target);
    const run = runCtx(co);
    const ctx = { ...run.ctx, home };

    assert.equal(usageCaptureEnable({ ctx, cli: "claude", settingsPath: file, repoDir: co }), 0);
    assert.equal(usageCaptureRemove({ ctx, cli: "claude", settingsPath: file }), 0);
    assert.equal(
      usageCaptureReinject({ ctx, cli: "claude", settingsPath: file, footprint: [] }),
      0,
    );

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(home), []);
    assertSkipped(joined(run), link, [file]);
  });

  it("control: under a regular folder usageCaptureRemove takes the capture entry out", () => {
    const co = checkout();
    const file = path.join(scratchDir(), ".claude", "settings.json");
    put(file, pretty(configOf("claude", [cap(co, "claude")])));
    const run = runCtx(co);

    const rc = usageCaptureRemove({ ctx: run.ctx, cli: "claude", settingsPath: file });

    assert.equal(rc, 0, run.err.join("\n"));
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /usage-capture/);
  });

  it("usageCaptureKeep and usageCaptureRewrite leave a legacy .sh capture under a link as it is", () => {
    const co = checkout();
    const home = scratchDir();
    const { link, target } = linkUnder(home, scratchDir(), ".claude");
    const file = path.join(home, ".claude", "settings.json");
    put(path.join(target, "settings.json"), pretty(configOf("claude", [cap(co, "claude", "sh")])));
    const before = treeOf(target);
    const run = runCtx(co);
    const ctx = { ...run.ctx, home };
    const deps = { spawn: floorOk };

    assert.equal(
      usageCaptureKeep({ ctx, cli: "claude", settingsPath: file, repoDir: co, deps }),
      0,
    );
    assert.equal(
      usageCaptureRewrite({ ctx, cli: "claude", settingsPath: file, repoDir: co, deps }),
      0,
    );

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(home), []);
    assertSkipped(joined(run), link, [file]);
  });

  it("control: under a regular folder usageCaptureRewrite moves the legacy .sh capture to the .ts command", () => {
    const co = checkout();
    const file = path.join(scratchDir(), ".claude", "settings.json");
    put(file, pretty(configOf("claude", [cap(co, "claude", "sh")])));
    const before = fs.readFileSync(file, "utf8");
    const run = runCtx(co);

    const rc = usageCaptureRewrite({
      ctx: run.ctx,
      cli: "claude",
      settingsPath: file,
      repoDir: co,
      deps: { spawn: floorOk },
    });

    assert.equal(rc, 0, run.err.join("\n"));
    assert.notEqual(fs.readFileSync(file, "utf8"), before);
  });
});
