// worktree-claim-scope.test.ts — the claim tool takes a tree the guard enforces,
// under the name the guard uses, and refuses a `--ticket` that names another
// tree (spec 0248 R16; #2566). Black-box: the entry runs as a CLI runs it.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { toolLayout, type ToolLayout } from "./lib/tool-worktrees.ts";
import { cleanupAll, makeFixture, runClaim, type Fixture } from "./lib/worktree-fixtures.ts";

after(cleanupAll);

describe("the claim name of a tree is the one the guard uses (R16)", () => {
  let lay: ToolLayout;
  let nested: string;
  before(() => {
    lay = toolLayout("771");
    nested = path.join(lay.fx.wt, ".worktrees", "n");
    lay.fx.git(["worktree", "add", "-q", "-b", "nested-n", nested], lay.fx.wt);
  });

  test("take in a tool-created marked worktree defaults to @<git name>", () => {
    const res = runClaim(["take", "--agent", "alice"], { cwd: lay.marked });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(lay.fx.claimRoot, "@marked")));
    const status = runClaim(["status"], { cwd: lay.marked });
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, /state: claimed/);
  });

  test("take in an unmarked linked worktree outside .worktrees/ is refused: not a ticket worktree", () => {
    const res = runClaim(["take", "--agent", "alice"], { cwd: lay.unmarked });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^Error: 'take' acts on a SHARED ticket worktree/);
    assert.match(res.stderr, /is not under a '\.worktrees\/' directory/);
  });

  test("take in a nested worktree defaults to its own @ name, not the enclosing 771", () => {
    const res = runClaim(["take", "--agent", "alice"], { cwd: nested });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(lay.fx.claimRoot, "@n")));
    assert.ok(!fs.existsSync(path.join(lay.fx.claimRoot, "771")));
  });

  test("take with a different --ticket in an @<n> tree is refused", () => {
    const res = runClaim(["take", "--agent", "alice", "--ticket", "771"], { cwd: nested });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^Error: /);
  });

  test("status with a different --ticket in an @<n> tree is read-only and answers", () => {
    const res = runClaim(["status", "--ticket", "771"], { cwd: nested });
    assert.equal(res.status, 0, res.stderr);
  });
});

describe("a --ticket beginning with @ is refused on the mutating subcommands (R16, v3-F2)", () => {
  let fx: Fixture;
  before(() => {
    fx = makeFixture({ ticket: "771" });
  });

  test("take --ticket @x in a clean .worktrees/771 is refused and creates no claim", () => {
    const res = runClaim(["take", "--agent", "bob", "--ticket", "@x"], { cwd: fx.wt });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^Error: /);
    assert.ok(!fs.existsSync(path.join(fx.claimRoot, "@x")));
  });

  test("run --ticket @771 in .worktrees/771 is refused: it is not the tree's own name", () => {
    const res = runClaim(["run", "--agent", "bob", "--ticket", "@771", "--", "true"], {
      cwd: fx.wt,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^Error: /);
  });

  test("release --ticket @x is refused too", () => {
    const res = runClaim(["release", "--agent", "bob", "--ticket", "@x"], { cwd: fx.wt });
    assert.equal(res.status, 1);
  });

  test("status --ticket @x stays read-only and answers", () => {
    const res = runClaim(["status", "--ticket", "@x"], { cwd: fx.main });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /state: unclaimed/);
  });

  test("a plain --ticket <other-id> in .worktrees/771 is the deliberate override, as today", () => {
    const res = runClaim(["take", "--agent", "bob", "--ticket", "999"], { cwd: fx.wt });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(fx.claimRoot, "999")));
  });
});

describe("a plain directory under .worktrees/ of the main checkout is not a tree (R16)", () => {
  let fx: Fixture;
  let plain: string;
  before(() => {
    fx = makeFixture({ ticket: "771" });
    plain = path.join(fx.main, ".worktrees", "plain-dir");
    fs.mkdirSync(plain);
  });

  test("take from the plain directory is refused: it belongs to the main checkout", () => {
    const res = runClaim(["take", "--agent", "alice"], { cwd: plain });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^Error: /);
  });

  test("status from it answers read-only with an explicit ticket", () => {
    const res = runClaim(["status", "--ticket", "771"], { cwd: plain });
    assert.equal(res.status, 0, res.stderr);
  });

  test("status from it with no ticket is not derivable, as today", () => {
    const res = runClaim(["status"], { cwd: plain });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /none derivable/);
  });
});
