// setup-home-link-config-hooks.test.ts — the session-recording opt-in, the installed hook commands and the usage-capture
// step, under a symbolic link on the way from HOME (issue #2347). The step and the writers return before their question
// or their write: the file is neither merged, rewritten nor backed up through the link, the link is named once and the
// file once, and the run exits 0. Each group has a control under a regular folder where the writer still writes. The
// usage-capture writers are in setup-home-link-config-usage.test.ts, the Antigravity writers in -antigravity.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  rewriteInstalledGuard,
  rewriteInstalledTranscript,
  rewriteInstalledUsageCapture,
} from "../lib/setup/hooks-rewrite.ts";
import { configOf, pretty } from "./lib/usage-capture-rig.ts";
import { rig, runHooks, useRig } from "./setup-steps-hooks-fixtures.ts";
import {
  assertSkipped,
  backupsUnder,
  joined,
  linkUnder,
  linkWarnings,
  okSpawn,
  put,
  sink,
  skippedLines,
  treeOf,
} from "./setup-home-link-fixtures.ts";

/** Claude settings holding a legacy guard, a legacy session-recording and a legacy usage-capture command. */
function legacySettings(repo: string): string {
  const guard = `bash "${path.join(repo, "hooks", "worktree-git-guard.sh")}"`;
  const transcript = 'bash "$HOME/.claude/hooks/mempalace-transcript.sh"';
  const usage = `bash "${path.join(repo, "hooks", "usage-capture.sh")}" claude-code Stop`;
  return pretty(configOf("claude", [guard, transcript, usage]));
}

describe("session recording: the Claude settings file under a link", () => {
  useRig();

  it("the hooks are not merged through the link, nothing is asked, and the link is named once", async () => {
    const { target } = linkUnder(rig.home, rig.root, ".claude");
    put(path.join(target, "settings.json"), pretty(configOf("claude", [])));
    const before = treeOf(target);

    const r = await runHooks("claude", { steps: ["session-recording"] });

    assert.equal(r.status, 0, r.err);
    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(rig.home), []);
    assert.doesNotMatch(r.out, /Enable automatic session recording/);
    assert.equal(linkWarnings(r.err).length, 1, r.err);
    assert.equal(skippedLines(r.out).length, 1, r.out);
    assert.doesNotMatch(r.err, /FAILED|ERROR|NOT (enabled|activated)/);
  });

  it("control: under a regular .claude the opt-in merges the hooks into the file", async () => {
    const file = path.join(rig.home, ".claude", "settings.json");
    put(file, pretty(configOf("claude", [])));
    const before = fs.readFileSync(file, "utf8");

    const r = await runHooks("claude", {
      steps: ["session-recording"],
      answers: { transcripts: "yes", "transcripts-confirm": "yes" },
      python: true,
    });

    assert.equal(r.status, 0, r.err);
    assert.notEqual(fs.readFileSync(file, "utf8"), before);
  });
});

describe("hook commands rewritten in place: the Claude settings file under a link", () => {
  useRig();

  it("no guard, transcript or usage-capture command is rewritten through the link; the file is named once", () => {
    const { link, target } = linkUnder(rig.home, rig.root, ".claude");
    const file = path.join(rig.home, ".claude", "settings.json");
    put(path.join(target, "settings.json"), legacySettings(rig.repo));
    const before = treeOf(target);
    const s = sink();
    const o = {
      ctx: { io: s.io, platform: "linux" as const, home: rig.home, repoDir: rig.repo, env: {} },
      cli: "claude" as const,
      settingsPath: file,
      spawn: okSpawn,
      repoDir: rig.repo,
    };

    assert.equal(rewriteInstalledGuard(o), 0);
    assert.equal(rewriteInstalledTranscript(o), 0);
    assert.equal(rewriteInstalledUsageCapture(o), 0);

    assert.deepEqual(treeOf(target), before);
    assert.deepEqual(backupsUnder(rig.home), []);
    assertSkipped(joined(s), link, [file]);
  });

  it("control: under a regular .claude the guard command is rewritten", () => {
    const file = path.join(rig.home, ".claude", "settings.json");
    put(file, legacySettings(rig.repo));
    const before = fs.readFileSync(file, "utf8");
    const s = sink();

    const rc = rewriteInstalledGuard({
      ctx: { io: s.io, platform: "linux", home: rig.home, repoDir: rig.repo, env: {} },
      cli: "claude",
      settingsPath: file,
      spawn: okSpawn,
      repoDir: rig.repo,
    });

    assert.equal(rc, 0, s.err.join("\n"));
    assert.notEqual(fs.readFileSync(file, "utf8"), before);
  });
});

describe("usage-capture step: the settings file under a link", () => {
  useRig();

  it("the step returns before any question, writes nothing, and names the file once", async () => {
    const { target } = linkUnder(rig.home, rig.root, ".claude");
    put(path.join(target, "settings.json"), pretty(configOf("claude", [])));
    const before = treeOf(target);

    const r = await runHooks("claude", { steps: ["usage-capture"] });

    assert.equal(r.status, 0, r.err);
    assert.deepEqual(treeOf(target), before);
    assert.equal(linkWarnings(r.err).length, 1, r.err);
    assert.equal(skippedLines(r.out).length, 1, r.out);
  });
});
