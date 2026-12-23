// worktree-scope-unit.test.ts — the pure parts of the shared scope module, on
// both platform path rules (spec 0248 R5, R6, R16, R43; #2566). The Windows
// forms run here on a POSIX host through the platform parameter: nothing below
// needs a file on disk.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  CLAIM_TOOL,
  isClaimRun,
  judgeDirectory,
  parseLeadingCd,
  resolveCdTarget,
} from "../lib/worktree-claim/scope.ts";

describe("judgeDirectory names a tree from a path that holds no tree (R6, Windows form)", () => {
  test("a Windows ticket path is in scope under its id", () => {
    const verdict = judgeDirectory("C:\\Users\\ana\\crewrig\\.worktrees\\1328", "win32");
    assert.equal(verdict.kind, "claim");
    if (verdict.kind === "claim") assert.equal(verdict.name, "1328");
  });

  test("a Windows path with a forward-slash separator mix is in scope too", () => {
    const verdict = judgeDirectory("C:/Users/ana/crewrig/.worktrees/1328/sub", "win32");
    assert.equal(verdict.kind, "claim");
    if (verdict.kind === "claim") assert.equal(verdict.name, "1328");
  });

  test("a Windows path outside any .worktrees/ is out of scope", () => {
    assert.equal(judgeDirectory("C:\\Users\\ana\\crewrig", "win32").kind, "out");
  });

  test("an empty id after the last .worktrees/ is out of scope (R6)", () => {
    assert.equal(judgeDirectory("/a/.worktrees/", "linux").kind, "out");
  });

  test("the id is the text after the LAST .worktrees/ (R6)", () => {
    const verdict = judgeDirectory("/a/.worktrees/1/b/.worktrees/2/c", "linux");
    assert.equal(verdict.kind, "claim");
    if (verdict.kind === "claim") assert.equal(verdict.name, "2");
  });
});

describe("parseLeadingCd reads the literal target of a leading cd (R6)", () => {
  test("a bare target before &&", () => {
    const form = parseLeadingCd("cd /a/.worktrees/1 && git reset --hard", "linux");
    assert.equal(form?.target, "/a/.worktrees/1");
    assert.equal(form?.separator, "&&");
    assert.equal(form?.rest, " git reset --hard");
  });

  test("a bare target before ;", () => {
    const form = parseLeadingCd("cd /a/x; git stash", "linux");
    assert.equal(form?.target, "/a/x");
    assert.equal(form?.separator, ";");
  });

  test("a double-quoted and a single-quoted target, spaces inside", () => {
    assert.equal(parseLeadingCd('cd "/a/My Dir" && git stash', "linux")?.target, "/a/My Dir");
    assert.equal(parseLeadingCd("cd '/a/My Dir' && git stash", "linux")?.target, "/a/My Dir");
  });

  test("a target with $ or ~ is not read", () => {
    assert.equal(parseLeadingCd("cd $HOME/ws && git stash", "linux"), undefined);
    assert.equal(parseLeadingCd("cd ~/ws && git stash", "linux"), undefined);
    assert.equal(parseLeadingCd('cd "$HOME/ws" && git stash', "linux"), undefined);
  });

  test("a cd that is not leading is not read", () => {
    assert.equal(parseLeadingCd("git status && cd /a && git stash", "linux"), undefined);
  });

  test("a Windows target on win32 keeps its backslashes", () => {
    const form = parseLeadingCd("cd C:\\Users\\ana\\.worktrees\\1 && git stash", "win32");
    assert.equal(form?.target, "C:\\Users\\ana\\.worktrees\\1");
  });

  test("a backslash on a POSIX host is not a literal target", () => {
    assert.equal(parseLeadingCd("cd C:\\x && git stash", "linux"), undefined);
  });
});

describe("resolveCdTarget maps the Git Bash form on Windows (R6)", () => {
  test("/c/... reads as C:/... on win32", () => {
    assert.equal(
      resolveCdTarget("/c/Users/ana/crewrig/.worktrees/1328", "C:\\Users\\ana\\crewrig", "win32"),
      "C:\\Users\\ana\\crewrig\\.worktrees\\1328",
    );
  });

  test("a relative target resolves against the working directory", () => {
    assert.equal(resolveCdTarget(".worktrees/7", "/a/repo", "linux"), "/a/repo/.worktrees/7");
  });

  test("/c/... is not rewritten on POSIX", () => {
    assert.equal(resolveCdTarget("/c/x", "/a", "linux"), "/c/x");
  });
});

describe("isClaimRun accepts only the exact run form (R43)", () => {
  const tool = "/inst/scripts/worktree-claim.ts";
  const ok = (text: string): boolean => isClaimRun(text, "linux", tool);

  test("the installation's tool, the run form: true", () => {
    assert.equal(ok(`node ${tool} run --agent alice -- git clean -fd`), true);
  });

  test("the operation as one quoted text: true", () => {
    assert.equal(ok(`node ${tool} run --agent alice --operation "a b" -- git clean -fd`), true);
  });

  test("the relative tool, with a cd && prefix: true", () => {
    assert.equal(
      ok("cd /a/.worktrees/1 && node scripts/worktree-claim.ts run --agent alice -- git clean -fd"),
      true,
    );
  });

  test("a cd prefix with ; instead of && is not the prefix: false", () => {
    assert.equal(ok(`cd /a; node ${tool} run --agent alice -- git clean -fd`), false);
  });

  test("an env prefix, --ticket, a chain, a substitution, a missing --: false", () => {
    assert.equal(ok(`X=1 node ${tool} run --agent alice -- git clean -fd`), false);
    assert.equal(ok(`node ${tool} run --agent alice --ticket 1 -- git clean -fd`), false);
    assert.equal(ok(`node ${tool} run --agent alice -- git clean -fd && git reset --hard`), false);
    assert.equal(ok(`node ${tool} run --agent alice -- git clean -fd $(id)`), false);
    assert.equal(ok(`node ${tool} run --agent alice git clean -fd`), false);
  });

  test("another installation's tool and a bare --agent value that is a flag: false", () => {
    assert.equal(
      ok("node /other/scripts/worktree-claim.ts run --agent alice -- git clean -fd"),
      false,
    );
    assert.equal(ok(`node ${tool} run --agent -- git clean -fd`), false);
  });

  test("a Windows installation: the backslash tool path is accepted on win32 only", () => {
    const winTool = "C:\\inst\\scripts\\worktree-claim.ts";
    const text = `node ${winTool} run --agent alice -- git clean -fd`;
    assert.equal(isClaimRun(text, "win32", winTool), true);
    assert.equal(isClaimRun(text, "linux", winTool), false);
  });

  test("the module's own tool path is this installation's worktree-claim.ts", () => {
    assert.ok(CLAIM_TOOL.endsWith("scripts/worktree-claim.ts"), CLAIM_TOOL);
  });
});
