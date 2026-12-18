// setup-writer-mode-mask-stamped.test.ts — `installStampedFile` and `installStampedDir` never deploy
// a group or other write bit (spec 0255 delta-05 requirements 35 and 37, ticket #2272). Source modes
// are set with chmodSync and the placement runs under `process.umask(0)`, so the result does not
// depend on the ambient umask. Temporary directories only, never a real CLI home.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { installStampedDir, installStampedFile } from "../lib/setup/files.ts";
import type { FilesCtx } from "../lib/setup/files.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;
const CASES = [
  [0o666, 0o644],
  [0o755, 0o755],
  [0o644, 0o644],
  [0o600, 0o600],
] as const;

let base: string;
beforeEach(() => void (base = fs.mkdtempSync(path.join(os.tmpdir(), "writer-mask-stamped-"))));
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

const ctx = (): FilesCtx => ({
  io: { out: () => {}, err: () => {}, errRaw: () => {} },
  env: {},
  platform: process.platform,
  link: false,
});

const mode = (p: string): number => fs.statSync(p).mode & 0o777;
const id = (text: string): string => text;

function umaskZero(fn: () => void): void {
  const previous = process.umask(0);
  try {
    fn();
  } finally {
    process.umask(previous);
  }
}

function file(rel: string, bits: number): string {
  const p = path.join(base, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "content\n");
  fs.chmodSync(p, bits);
  return p;
}

function dir(rel: string, bits: number): string {
  const p = path.join(base, rel);
  fs.mkdirSync(p, { recursive: true });
  fs.chmodSync(p, bits);
  return p;
}

describe("installStampedFile mode mask (spec 0255 delta-05 R35, R37)", { skip: SKIP }, () => {
  for (const [from, to] of CASES) {
    test(`source ${from.toString(8)} lands ${to.toString(8)}, source untouched`, () => {
      const src = file("src.md", from);
      const dest = path.join(base, "home", "dest.md");
      umaskZero(() => installStampedFile(ctx(), src, dest, "x", id));
      assert.equal(mode(dest), to);
      assert.equal(mode(src), from);
    });
  }

  test("overwriting a destination at 0666 lands source & 0755", () => {
    const src = file("src.md", 0o644);
    const dest = file("home/dest.md", 0o666);
    umaskZero(() => installStampedFile(ctx(), src, dest, "x", id));
    assert.equal(mode(dest), 0o644);
  });
});

describe("installStampedDir mode mask (spec 0255 delta-05 R35, R37)", { skip: SKIP }, () => {
  for (const [from, to] of CASES) {
    test(`top-level .md entry (stamped) ${from.toString(8)} lands ${to.toString(8)}`, () => {
      const src = dir("src", 0o755);
      file("src/rule.md", from);
      const dest = path.join(base, "home", "dest");
      umaskZero(() => installStampedDir(ctx(), src, dest, "x", id));
      assert.equal(mode(path.join(dest, "rule.md")), to);
    });

    test(`non-.md entry in a nested subdirectory ${from.toString(8)} lands ${to.toString(8)}`, () => {
      const src = dir("src", 0o755);
      dir("src/nested", 0o755);
      file("src/nested/tool.sh", from);
      const dest = path.join(base, "home", "dest");
      umaskZero(() => installStampedDir(ctx(), src, dest, "x", id));
      assert.equal(mode(path.join(dest, "nested", "tool.sh")), to);
    });
  }

  test("a 0777 source directory and its 0777 subdirectory land 0755 at every level", () => {
    const src = dir("src", 0o777);
    dir("src/nested", 0o777);
    dir("src/nested/deep", 0o777);
    file("src/nested/deep/a.txt", 0o666);
    file("src/b.md", 0o666);
    const dest = path.join(base, "home", "dest");
    umaskZero(() => installStampedDir(ctx(), src, dest, "x", id));
    assert.equal(mode(dest), 0o755);
    assert.equal(mode(path.join(dest, "nested")), 0o755);
    assert.equal(mode(path.join(dest, "nested", "deep")), 0o755);
    assert.equal(mode(src), 0o777);
  });

  test("a 0755 source directory lands 0755 even under umask 0", () => {
    const src = dir("src", 0o755);
    file("src/b.md", 0o644);
    const dest = path.join(base, "home", "dest");
    umaskZero(() => installStampedDir(ctx(), src, dest, "x", id));
    assert.equal(mode(dest), 0o755);
  });

  test("an empty 0777 source directory is created at 0755", () => {
    const src = dir("src", 0o777);
    const dest = path.join(base, "home", "dest");
    umaskZero(() => installStampedDir(ctx(), src, dest, "x", id));
    assert.equal(mode(dest), 0o755);
  });

  test("replacing an existing 0666 destination file lands source & 0755", () => {
    const src = dir("src", 0o755);
    file("src/rule.md", 0o644);
    const dest = dir("home/dest", 0o755);
    file("home/dest/rule.md", 0o666);
    umaskZero(() => installStampedDir(ctx(), src, dest, "x", id));
    assert.equal(mode(path.join(dest, "rule.md")), 0o644);
  });
});
