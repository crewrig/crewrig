// crewrig-install-record-race.test.ts — the removal of a recorded placement never overwrites what someone put in its
// place while it was set aside (issue #2276, finding S4 of the security pass of PR #2275, and S1 of the one on
// PR #2280; spec 0315 delta-04 R25). The leftovers of an interrupted removal are in
// crewrig-install-record-leftovers.test.ts. The modules run in process against a throwaway HOME:
//   - the `afterAside` seam acts between the rename and the second digest: a placement that changed and found
//     something else at its path is never restored over it (outcome `aside`); one that changed with nothing in its
//     place goes back (outcome `changed`), save a directory on Windows, which stays aside and is named;
//   - a directory restore creates its target first, so an empty directory made in the window survives (S1).
// Linux, macOS and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import type { Spawner } from "../lib/setup/context.ts";
import { writeRecord } from "../lib/setup/install-record-file.ts";
import type { KeyedPlacement } from "../lib/setup/install-record.ts";
import { removePlacement } from "../lib/setup/install-record-remove.ts";
import { pathDigest } from "../lib/setup/tree-digest.ts";

const SOURCE = "artifacts/org/skills/x";

function tempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-race-")));
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(root: string, rel: string, text: string): string {
  const abs = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
}

const abs = (home: string, rel: string): string => path.join(home, ...rel.split("/"));
const text = (file: string): string => fs.readFileSync(file, "utf8");
const asides = (dir: string): string[] =>
  fs.readdirSync(dir).filter((n) => n.startsWith(".crewrig-removing-"));

function placementAt(home: string, rel: string): KeyedPlacement & { kind: "path" } {
  const digest = pathDigest(abs(home, rel));
  assert.ok(digest !== undefined, rel);
  return { kind: "path", path: rel, source: SOURCE, ...digest };
}

const neverSpawn: Spawner = () => {
  throw new Error("nothing is spawned");
};
const quiet = { out: () => undefined, err: () => undefined };

/** Remove `p` with `afterAside` acting on the set-aside entry; returns the result. */
function removeWith(home: string, p: KeyedPlacement, afterAside: (a: string, s: string) => void) {
  const ctx = { home, platform: process.platform, io: quiet, afterAside };
  return removePlacement(ctx, neverSpawn, p);
}

/** A home with a skill directory `x`, its record written, and an organization directory that holds the source. */
function recordedSkill(): {
  home: string;
  org: string;
  p: KeyedPlacement & { kind: "path" };
} {
  const home = tempDir();
  const org = tempDir();
  put(org, SOURCE + "/SKILL.md", "x\n");
  put(home, ".claude/skills/x/SKILL.md", "x\n");
  put(home, ".claude/skills/x/sub/f.txt", "f\n");
  const p = placementAt(home, ".claude/skills/x");
  writeRecord(home, "claude", [p]);
  return { home, org, p };
}

describe("#2276: a changed placement is never restored over what stands in its place", () => {
  test("a file: the new file at the placement path stays exactly as written, the aside is named", () => {
    const home = tempDir();
    put(home, ".claude/agents/x.md", "x\n");
    const p = placementAt(home, ".claude/agents/x.md");

    const result = removeWith(home, p, (at, aside) => {
      fs.appendFileSync(aside, "more\n");
      fs.writeFileSync(at, "theirs\n");
    });

    assert.equal(result.outcome, "aside");
    assert.equal(text(abs(home, ".claude/agents/x.md")), "theirs\n");
    assert.ok(result.aside !== undefined);
    assert.equal(path.posix.dirname(result.aside), ".claude/agents");
    assert.equal(text(abs(home, result.aside)), "x\nmore\n");
    assert.deepEqual(asides(abs(home, ".claude/agents")), [path.posix.basename(result.aside)]);
  });

  test("a directory: a file at the placement path is not replaced, the aside is intact", () => {
    const { home, p } = recordedSkill();

    const result = removeWith(home, p, (at, aside) => {
      fs.appendFileSync(path.join(aside, "SKILL.md"), "mine\n");
      fs.writeFileSync(at, "theirs\n");
    });

    assert.equal(result.outcome, "aside");
    assert.equal(text(abs(home, ".claude/skills/x")), "theirs\n");
    assert.ok(result.aside !== undefined);
    assert.equal(text(path.join(abs(home, result.aside), "SKILL.md")), "x\nmine\n");
    assert.equal(text(path.join(abs(home, result.aside), "sub", "f.txt")), "f\n");
  });

  test("a directory: a non-empty directory at the placement path is not replaced, the aside is intact", () => {
    const { home, p } = recordedSkill();

    const result = removeWith(home, p, (at, aside) => {
      fs.appendFileSync(path.join(aside, "SKILL.md"), "mine\n");
      put(at, "theirs.txt", "theirs\n");
    });

    assert.equal(result.outcome, "aside");
    assert.deepEqual(fs.readdirSync(abs(home, ".claude/skills/x")), ["theirs.txt"]);
    assert.equal(text(abs(home, ".claude/skills/x/theirs.txt")), "theirs\n");
    assert.ok(result.aside !== undefined);
    assert.equal(text(path.join(abs(home, result.aside), "SKILL.md")), "x\nmine\n");
    assert.equal(text(path.join(abs(home, result.aside), "sub", "f.txt")), "f\n");
  });
});

describe("#2276: a changed placement with nothing in its place goes back", () => {
  test("a file", () => {
    const home = tempDir();
    put(home, ".claude/agents/x.md", "x\n");
    const p = placementAt(home, ".claude/agents/x.md");

    const result = removeWith(home, p, (_at, aside) => fs.appendFileSync(aside, "more\n"));

    assert.equal(result.outcome, "changed");
    assert.equal(result.aside, undefined);
    assert.equal(text(abs(home, ".claude/agents/x.md")), "x\nmore\n");
    assert.deepEqual(asides(abs(home, ".claude/agents")), []);
  });

  test("a directory", () => {
    const { home, p } = recordedSkill();

    const result = removeWith(home, p, (_at, aside) =>
      fs.appendFileSync(path.join(aside, "SKILL.md"), "mine\n"),
    );

    // Windows has no rename that refuses to replace a file with a directory: there it stays aside, named.
    const back = process.platform === "win32" ? result.aside : ".claude/skills/x";
    assert.equal(result.outcome, process.platform === "win32" ? "aside" : "changed");
    assert.ok(back !== undefined);
    assert.equal(text(abs(home, `${back}/SKILL.md`)), "x\nmine\n");
    assert.equal(text(abs(home, `${back}/sub/f.txt`)), "f\n");
    assert.equal(asides(abs(home, ".claude/skills")).length, process.platform === "win32" ? 1 : 0);
  });
});

describe("#2276: restoring a changed directory never replaces what setup did not make", () => {
  // S1 of the security pass on PR #2280: rename(2) replaces an empty directory, so the restore creates its target first.
  test("an empty directory at the placement path keeps its inode and mode, the aside is intact", () => {
    const { home, p } = recordedSkill();
    const at = abs(home, ".claude/skills/x");
    let before: fs.BigIntStats | undefined;

    const result = removeWith(home, p, (_at, aside) => {
      fs.appendFileSync(path.join(aside, "SKILL.md"), "mine\n");
      fs.mkdirSync(at, { mode: 0o700 });
      before = fs.lstatSync(at, { bigint: true });
    });

    assert.equal(result.outcome, "aside");
    assert.ok(before !== undefined && result.aside !== undefined);
    const after = fs.lstatSync(at, { bigint: true });
    assert.equal(after.ino, before.ino);
    assert.equal(after.mode, before.mode);
    assert.deepEqual(fs.readdirSync(at), []);
    assert.equal(text(path.join(abs(home, result.aside), "SKILL.md")), "x\nmine\n");
    assert.equal(text(path.join(abs(home, result.aside), "sub", "f.txt")), "f\n");
  });
});
