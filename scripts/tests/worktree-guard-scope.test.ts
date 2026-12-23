// worktree-guard-scope.test.ts — which trees the guard enforces, under which
// claim name, and how a leading `cd` and a failure are judged (spec 0248 R6,
// R8, R44; #2566). Black-box: every test spawns the real entry.
//
// Layout: the fixture's main checkout holds the ticket worktree `.worktrees/771`
// (unclaimed). A tool-created linked worktree outside `.worktrees/` is made after
// `.crewrig/core-paths.txt` is committed, so it is marked; one made before is not.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { allowed, payload, refusedAs, refusedText, refusalText } from "./lib/guard-asserts.ts";
import { makeGuardTree, type GuardTree } from "./lib/guard-tree.ts";
import { toolLayout, type ToolLayout } from "./lib/tool-worktrees.ts";
import {
  cleanupAll,
  initRepo,
  makeFixture,
  realTmp,
  runClaim,
  runGuard,
  SKIP_POSIX,
  writeClaim,
  type Fixture,
} from "./lib/worktree-fixtures.ts";

const real = (p: string): string => fs.realpathSync.native(p);
const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
const CHMOD_SKIP = SKIP_POSIX || (isRoot ? "SKIP: root reads an unreadable file" : false);

const layout = (): ToolLayout => toolLayout("771");

/** The git name of a linked worktree: the basename of its gitdir, which git may suffix on a clash. */
function gitName(dir: string): string {
  const text = fs.readFileSync(path.join(dir, ".git"), "utf8");
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (match === null) throw new Error(`no gitdir in ${dir}`);
  return path.basename(match[1] ?? "");
}

const refusedDisplay = (dir: string): string => `${real(dir)} (claim @${gitName(dir)})`;

describe("tree recognition: which trees the guard enforces (R6; #2566)", () => {
  let lay: ToolLayout;
  before(() => {
    lay = layout();
  });
  after(cleanupAll);

  test("the ticket worktree under .worktrees/ is enforced: refused with exit 2", () => {
    const input = payload("git stash", lay.fx.wt);
    refusedAs(runGuard(input, { cwd: lay.fx.wt }), input, ".worktrees/771");
  });

  test("a marked tool-created linked worktree is enforced under its @ name, unclaimed: refused", () => {
    const input = payload("git stash", lay.marked);
    refusedAs(runGuard(input, { cwd: lay.marked }), input, refusedDisplay(lay.marked));
  });

  test("the same marked worktree after `take --agent alice`: allowed", () => {
    const taken = runClaim(["take", "--agent", "alice"], { cwd: lay.marked });
    assert.equal(taken.status, 0, taken.stderr);
    assert.ok(fs.existsSync(path.join(lay.fx.claimRoot, "@marked")), "the claim is named @marked");
    allowed(runGuard(payload("git stash", lay.marked), { cwd: lay.marked }));
  });

  test("an unmarked linked worktree outside .worktrees/ is not enforced: allowed", () => {
    allowed(runGuard(payload("git stash", lay.unmarked), { cwd: lay.unmarked }));
    allowed(runGuard(payload("git reset --hard", lay.unmarked), { cwd: lay.unmarked }));
  });

  test("the main checkout is not enforced: allowed", () => {
    allowed(runGuard(payload("git reset --hard", lay.fx.main), { cwd: lay.fx.main }));
  });

  test("a plain directory outside any worktree is not enforced: allowed", () => {
    const sub = path.join(lay.fx.main, "sub");
    allowed(runGuard(payload("git clean -fd", sub), { cwd: sub }));
  });
});

describe("a submodule is not enforced, a clone inside a ticket worktree is (R6; #2566)", () => {
  let fx: Fixture;
  let clone: string;
  let submodule: string;
  before(() => {
    fx = makeFixture({ ticket: "771" });
    const other = path.join(realTmp("crewrig-other-"), "lib");
    initRepo(other);
    fx.git(
      ["-c", "protocol.file.allow=always", "submodule", "add", "-q", other, "libs/sub"],
      fx.main,
    );
    fx.git(["commit", "-q", "-m", "add a submodule"], fx.main);
    submodule = path.join(fx.main, "libs", "sub");
    clone = path.join(fx.wt, "inner");
    fx.git(["clone", "-q", fx.main, clone], fx.root);
  });
  after(cleanupAll);

  test("a submodule of the main checkout is not enforced: allowed", () => {
    allowed(runGuard(payload("git stash", submodule), { cwd: submodule }));
  });

  test("a clone inside .worktrees/771, unclaimed, is enforced under the ticket name: refused", () => {
    const input = payload("git stash", clone);
    refusedAs(runGuard(input, { cwd: clone }), input, ".worktrees/771");
  });

  test("the clone's own claim of 771 allows it; the ticket worktree's claim is another repository's", () => {
    const taken = runClaim(["take", "--agent", "alice"], { cwd: clone });
    assert.equal(taken.status, 0, taken.stderr);
    allowed(runGuard(payload("git stash", clone), { cwd: clone }));
    const sibling = payload("git stash", fx.wt);
    refusedAs(runGuard(sibling, { cwd: fx.wt }), sibling, ".worktrees/771");
  });
});

describe("a nested worktree and a .worktrees/<id> made from inside a worktree (R6, R16; #2566)", () => {
  let lay: ToolLayout;
  let nested: string;
  before(() => {
    lay = layout();
    nested = path.join(lay.fx.wt, ".worktrees", "n");
    lay.fx.git(["worktree", "add", "-q", "-b", "nested-n", nested], lay.fx.wt);
  });
  after(cleanupAll);

  test("a worktree nested in .worktrees/771 is enforced under its own @ name, not 771", () => {
    const input = payload("git stash", nested);
    refusedAs(runGuard(input, { cwd: nested }), input, refusedDisplay(nested));
  });

  test("the claim of 771 does not cover the nested worktree", () => {
    const taken = runClaim(["take", "--agent", "alice"], { cwd: lay.fx.wt });
    assert.equal(taken.status, 0, taken.stderr);
    const input = payload("git stash", nested);
    refusedAs(runGuard(input, { cwd: nested }), input, refusedDisplay(nested));
  });

  test("the nested worktree's own claim allows it", () => {
    const taken = runClaim(["take", "--agent", "alice"], { cwd: nested });
    assert.equal(taken.status, 0, taken.stderr);
    allowed(runGuard(payload("git stash", nested), { cwd: nested }));
  });

  test(".worktrees/771 made from inside a dirty marked worktree shares no claim with the main 771", () => {
    const released = runClaim(["release", "--agent", "alice"], { cwd: lay.fx.wt });
    assert.equal(released.status, 0, released.stderr);
    const holder = runClaim(["take", "--agent", "bob"], { cwd: lay.fx.wt });
    assert.equal(holder.status, 0, holder.stderr);
    const inner = path.join(lay.marked, ".worktrees", "771");
    lay.fx.git(["worktree", "add", "-q", "-b", "twin-771", inner], lay.marked);
    fs.writeFileSync(path.join(inner, "scratch.txt"), "untracked\n");
    const input = payload("git stash -u", inner);
    refusedAs(runGuard(input, { cwd: inner }), input, refusedDisplay(inner));
  });
});

describe("symlinked paths are judged by their resolved form (R6; #2566)", () => {
  let lay: ToolLayout;
  let alias: string;
  before(() => {
    lay = layout();
    alias = path.join(lay.fx.root, "alias");
    fs.symlinkSync(lay.marked, alias, "dir");
  });
  after(cleanupAll);

  test("a symlink into the ticket worktree is refused under the resolved name", () => {
    const link = lay.fx.link;
    assert.ok(link !== null, "the platform must allow a symlink for this test");
    const via = path.join(link, "repo", ".worktrees", "771", "sub");
    const input = payload("git stash", via);
    refusedAs(runGuard(input, { cwd: via }), input, ".worktrees/771");
  });

  test("a symlink to a marked tool worktree is refused under the resolved tree's @ name", () => {
    const input = payload("git stash", alias);
    refusedAs(runGuard(input, { cwd: alias }), input, refusedDisplay(lay.marked));
  });
});

describe("a plain directory under .worktrees/ and a directory in no repository (R8, R16; #2566)", () => {
  let fx: Fixture;
  let plain: string;
  before(() => {
    fx = makeFixture({ ticket: "771" });
    plain = path.join(fx.main, ".worktrees", "plain-dir");
    fs.mkdirSync(plain);
  });
  after(cleanupAll);

  test("a plain directory under .worktrees/ of the main checkout is refused with the plain note", () => {
    const input = payload("git reset --hard", plain);
    const res = runGuard(input, { cwd: plain });
    refusedText(res, `${refusalText(real(plain), { plain: true })}\n`);
  });

  test("a claim tool run from there refuses too, so the guard and the tool agree", () => {
    const res = runClaim(["take", "--agent", "alice"], { cwd: plain });
    assert.equal(res.status, 1);
  });

  test("a directory under .worktrees/ in no repository reads the claim from the hook's own repository", () => {
    const orphan = path.join(realTmp("crewrig-orphan-"), ".worktrees", "55");
    fs.mkdirSync(orphan, { recursive: true });
    const input = payload("git reset --hard", orphan);
    refusedAs(runGuard(input, { cwd: fx.wt }), input, ".worktrees/55");
    writeClaim(
      { claimRoot: fx.claimRoot, claimDir: path.join(fx.claimRoot, "55"), ticket: "55" },
      {
        holder: "alice",
      },
    );
    allowed(runGuard(input, { cwd: fx.wt }));
  });
});

describe("a leading cd is judged; the rest of the command is not (R6; #2566)", () => {
  let lay: ToolLayout;
  before(() => {
    lay = layout();
  });
  after(cleanupAll);

  test("cd <ticket worktree> && git reset --hard, from the main checkout: refused", () => {
    const input = payload(`cd ${lay.fx.wt} && git reset --hard`, lay.fx.main);
    refusedAs(runGuard(input, { cwd: lay.fx.main }), input, ".worktrees/771");
  });

  test("cd <ticket worktree>; git reset --hard, from the main checkout: refused", () => {
    const input = payload(`cd ${lay.fx.wt}; git reset --hard`, lay.fx.main);
    refusedAs(runGuard(input, { cwd: lay.fx.main }), input, ".worktrees/771");
  });

  test("a double-quoted and a single-quoted target are read as literal", () => {
    const dq = payload(`cd "${lay.fx.wt}" && git reset --hard`, lay.fx.main);
    refusedAs(runGuard(dq, { cwd: lay.fx.main }), dq, ".worktrees/771");
    const sq = payload(`cd '${lay.fx.wt}' && git reset --hard`, lay.fx.main);
    refusedAs(runGuard(sq, { cwd: lay.fx.main }), sq, ".worktrees/771");
  });

  test("a chain that is not simple judges the target and the working directory: refused", () => {
    const input = payload(`cd ${lay.fx.wt} && echo ok && git reset --hard`, lay.fx.main);
    refusedAs(runGuard(input, { cwd: lay.fx.main }), input, ".worktrees/771");
  });

  test("cd <main> && git clean -fd, from the ticket worktree: only the target is judged, allowed", () => {
    allowed(runGuard(payload(`cd ${lay.fx.main} && git clean -fd`, lay.fx.wt), { cwd: lay.fx.wt }));
  });

  test("cd to a directory that does not exist, && simple command, from the main checkout: the working directory decides, allowed", () => {
    const missing = path.join(lay.fx.root, "missing");
    allowed(
      runGuard(payload(`cd ${missing} && git reset --hard`, lay.fx.main), { cwd: lay.fx.main }),
    );
  });

  test("cd <no existing directory> && git reset --hard, from the ticket worktree: the working directory is judged, refused (R6)", () => {
    const input = payload("cd ../77? && git reset --hard", lay.fx.wt);
    refusedAs(runGuard(input, { cwd: lay.fx.wt }), input, ".worktrees/771");
  });

  test("cd - && git stash, from the ticket worktree: the working directory is judged, refused (R6)", () => {
    const input = payload("cd - && git stash", lay.fx.wt);
    refusedAs(runGuard(input, { cwd: lay.fx.wt }), input, ".worktrees/771");
  });

  test("cd -P && git stash, from the ticket worktree: the working directory is judged, refused (R6)", () => {
    const input = payload("cd -P && git stash", lay.fx.wt);
    refusedAs(runGuard(input, { cwd: lay.fx.wt }), input, ".worktrees/771");
  });

  test("cd <marked tool worktree> && git stash, from the main checkout: refused under its @ name", () => {
    const input = payload(`cd ${lay.marked} && git stash`, lay.fx.main);
    refusedAs(runGuard(input, { cwd: lay.fx.main }), input, refusedDisplay(lay.marked));
  });

  test("a variable target is not read (R6: no $): the working directory decides, allowed", () => {
    const input = payload(`cd $HOME/ws && git reset --hard`, lay.fx.main);
    allowed(runGuard(input, { cwd: lay.fx.main }));
  });
});

describe("failure after a match (R8, R44; #2566)", () => {
  after(cleanupAll);

  test(
    "an unreadable .git under .worktrees/ refuses (the inline test decides)",
    { skip: CHMOD_SKIP },
    () => {
      const fx = makeFixture({ ticket: "771" });
      fs.chmodSync(path.join(fx.wt, ".git"), 0o000);
      try {
        const input = payload("git stash", fx.wt);
        refusedAs(runGuard(input, { cwd: fx.wt }), input, ".worktrees/771");
      } finally {
        fs.chmodSync(path.join(fx.wt, ".git"), 0o644);
      }
    },
  );

  test(
    "an unreadable .git outside .worktrees/ allows: the worktree is not established",
    { skip: CHMOD_SKIP },
    () => {
      const dir = path.join(realTmp("crewrig-odd-"), "odd");
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, ".git"), "gitdir: /nowhere/.git/worktrees/odd\n");
      fs.chmodSync(path.join(dir, ".git"), 0o000);
      try {
        allowed(runGuard(payload("git reset --hard", dir), { cwd: dir }));
      } finally {
        fs.chmodSync(path.join(dir, ".git"), 0o644);
      }
    },
  );
});

describe("an installation whose scope module cannot load (R8, R44; #2566)", () => {
  let tree: GuardTree;
  let fx: Fixture;
  before(() => {
    fx = makeFixture({ ticket: "771" });
    tree = makeGuardTree();
    fs.rmSync(path.join(tree.root, "scripts", "lib", "worktree-claim", "scope.ts"));
  });
  after(() => {
    tree.cleanup();
    cleanupAll();
  });

  test("a prohibited command outside .worktrees/ is allowed when the scope module is missing", () => {
    allowed(runGuard(payload("git reset --hard", fx.main), { cwd: fx.main, entry: tree.entry }));
  });

  test("a prohibited command under .worktrees/ is refused when the scope module is missing", () => {
    const input = payload("git reset --hard", fx.wt);
    const res = runGuard(input, { cwd: fx.wt, entry: tree.entry });
    refusedText(res, `${refusalText(".worktrees/771", { root: tree.root })}\n`);
  });
});
