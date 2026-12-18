// setup-writer-stage-seam.test.ts — `placeMasked` of scripts/lib/setup/files.ts builds the entry in a
// private stage beside the destination and swaps in only the masked result (spec 0255 delta-05 R35,
// ticket #2272, security S1, S2, S4). Real temporary directories; the placement runs under
// `process.umask(0)`. The stage never leaves a leftover and a failed build never reaches the destination.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { placeMasked } from "../lib/setup/files.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;

let base: string;
let parent: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "writer-stage-seam-")));
  parent = path.join(base, "home", "target");
  fs.mkdirSync(parent, { recursive: true });
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

const mode = (p: string): number => fs.statSync(p).mode & 0o777;
const leftovers = (): string[] =>
  fs.readdirSync(parent).filter((n) => n.includes(".crewrig-stage-"));

function umaskZero(fn: () => void): void {
  const previous = process.umask(0);
  try {
    fn();
  } finally {
    process.umask(previous);
  }
}

function srcFile(bits: number): string {
  const p = path.join(base, "src.txt");
  fs.writeFileSync(p, "new bytes\n");
  fs.chmodSync(p, bits);
  return p;
}

function srcTree(): string {
  const root = path.join(base, "srcdir");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.writeFileSync(path.join(root, "sub", "a.md"), "new bytes\n");
  fs.chmodSync(path.join(root, "sub", "a.md"), 0o666);
  fs.chmodSync(path.join(root, "sub"), 0o777);
  fs.chmodSync(root, 0o777);
  return root;
}

/** The stage seen from inside `build`: private, beside `dest`, named for it. */
function assertStage(staged: string, dest: string): void {
  const stage = path.dirname(staged);
  assert.equal(path.basename(staged), path.basename(dest));
  assert.equal(path.dirname(stage), path.dirname(dest));
  assert.ok(path.basename(stage).startsWith(`.${path.basename(dest)}.crewrig-stage-`));
  assert.ok(fs.lstatSync(stage).isDirectory());
  assert.equal(mode(stage), 0o700);
}

function copyFileBuild(src: string, dest: string, previous: string | undefined) {
  return (staged: string): void => {
    assertStage(staged, dest);
    if (previous === undefined) assert.equal(fs.existsSync(dest), false);
    else assert.equal(fs.readFileSync(dest, "utf8"), previous);
    fs.copyFileSync(src, staged);
    fs.chmodSync(staged, 0o666);
  };
}

describe("placeMasked stage seam (spec 0255 delta-05 R35)", { skip: SKIP }, () => {
  test("first placement of a 0666 file builds in a 0700 stage and lands 0644", () => {
    const src = srcFile(0o666);
    const dest = path.join(parent, "agent.md");
    umaskZero(() => placeMasked(src, dest, copyFileBuild(src, dest, undefined)));
    assert.equal(mode(dest), 0o644);
    assert.equal(fs.readFileSync(dest, "utf8"), "new bytes\n");
    assert.deepEqual(leftovers(), []);
  });

  test("replacing a file keeps the previous entry intact during the build, then lands 0644", () => {
    const src = srcFile(0o666);
    const dest = path.join(parent, "agent.md");
    fs.writeFileSync(dest, "old bytes\n");
    umaskZero(() => placeMasked(src, dest, copyFileBuild(src, dest, "old bytes\n")));
    assert.equal(mode(dest), 0o644);
    assert.equal(fs.readFileSync(dest, "utf8"), "new bytes\n");
    assert.deepEqual(leftovers(), []);
  });

  test("a 0777 tree with a 0666 file lands 0755 and 0644 from a 0700 stage", () => {
    const src = srcTree();
    const dest = path.join(parent, "skill");
    const build = (staged: string): void => {
      assertStage(staged, dest);
      assert.equal(fs.existsSync(dest), false);
      fs.cpSync(src, staged, { recursive: true });
      fs.chmodSync(staged, 0o777);
      fs.chmodSync(path.join(staged, "sub"), 0o777);
      fs.chmodSync(path.join(staged, "sub", "a.md"), 0o666);
    };
    umaskZero(() => placeMasked(src, dest, build));
    assert.equal(mode(dest), 0o755);
    assert.equal(mode(path.join(dest, "sub")), 0o755);
    assert.equal(mode(path.join(dest, "sub", "a.md")), 0o644);
    assert.equal(fs.readFileSync(path.join(dest, "sub", "a.md"), "utf8"), "new bytes\n");
    assert.deepEqual(leftovers(), []);
  });

  test("replacing a directory leaves the previous tree readable during the build", () => {
    const src = srcTree();
    const dest = path.join(parent, "skill");
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, "old.txt"), "old bytes\n");
    const build = (staged: string): void => {
      assertStage(staged, dest);
      assert.equal(fs.readFileSync(path.join(dest, "old.txt"), "utf8"), "old bytes\n");
      fs.cpSync(src, staged, { recursive: true });
    };
    umaskZero(() => placeMasked(src, dest, build));
    assert.equal(fs.existsSync(path.join(dest, "old.txt")), false);
    assert.equal(mode(dest), 0o755);
    assert.deepEqual(leftovers(), []);
  });

  test("a build that writes a partial 0666 file then throws leaves no destination (first placement)", () => {
    const src = srcFile(0o666);
    const dest = path.join(parent, "agent.md");
    const build = (staged: string): void => {
      fs.writeFileSync(staged, "partial");
      fs.chmodSync(staged, 0o666);
      throw new Error("build failed");
    };
    umaskZero(() => assert.throws(() => placeMasked(src, dest, build), /build failed/));
    assert.equal(fs.existsSync(dest), false);
    assert.deepEqual(leftovers(), []);
  });

  test("a build that throws leaves the previous entry intact (replacement)", () => {
    const src = srcFile(0o666);
    const dest = path.join(parent, "agent.md");
    fs.writeFileSync(dest, "old bytes\n");
    fs.chmodSync(dest, 0o640);
    const build = (staged: string): void => {
      fs.writeFileSync(staged, "partial");
      throw new Error("build failed");
    };
    umaskZero(() => assert.throws(() => placeMasked(src, dest, build), /build failed/));
    assert.equal(fs.readFileSync(dest, "utf8"), "old bytes\n");
    assert.equal(mode(dest), 0o640);
    assert.deepEqual(leftovers(), []);
  });

  test("a symbolic link at the destination is replaced, never written through", () => {
    const src = srcFile(0o666);
    const outside = path.join(base, "outside.txt");
    fs.writeFileSync(outside, "outside bytes\n");
    fs.chmodSync(outside, 0o644);
    const dest = path.join(parent, "agent.md");
    fs.symlinkSync(outside, dest);
    umaskZero(() => placeMasked(src, dest, (staged) => fs.copyFileSync(src, staged)));
    assert.ok(fs.lstatSync(dest).isFile());
    assert.equal(fs.readFileSync(dest, "utf8"), "new bytes\n");
    assert.equal(fs.readFileSync(outside, "utf8"), "outside bytes\n");
    assert.equal(mode(outside), 0o644);
    assert.deepEqual(leftovers(), []);
  });
});
