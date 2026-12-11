// setup-writer-stage-export.test.ts — installFile / installDir (copy mode) and installStampedFile of
// scripts/lib/setup/files.ts build in the private 0700 stage of `placeMasked` (spec 0255 delta-05 R35,
// ticket #2282). Real temporary directories; placements run under `process.umask(0)`, 0666/0777 sources.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { STALE_STAGE_AGE_MS } from "../lib/link-or-copy-swap.ts";
import { installDir, installFile, installStampedFile } from "../lib/setup/files.ts";
import type { FilesCtx } from "../lib/setup/files.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;
const MARK = ".crewrig-stage-";

let base: string;
let parent: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "setup-stage-export-")));
  parent = path.join(base, "home");
  fs.mkdirSync(parent);
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

const mode = (p: string): number => fs.statSync(p).mode & 0o777;
const stages = (): string[] => fs.readdirSync(parent).filter((n) => n.includes(MARK));

function ctxOf(onStaged?: (staged: string) => void): FilesCtx {
  const io = { out: () => {}, err: () => {}, errRaw: () => {} };
  return {
    io,
    env: {},
    platform: process.platform,
    link: false,
    ...(onStaged === undefined ? {} : { linkOptions: { onStaged } }),
  };
}

function umaskZero<T>(fn: () => T): T {
  const previous = process.umask(0);
  try {
    return fn();
  } finally {
    process.umask(previous);
  }
}

interface Seen {
  stageMode: number;
  stageParent: string;
  entryMode: number;
  inner: number | null;
  destExists: boolean;
}

function observer(dest: string, seen: Seen[]): (staged: string) => void {
  return (staged) => {
    const stage = path.dirname(staged);
    const isDir = fs.lstatSync(staged).isDirectory();
    seen.push({
      stageMode: mode(stage),
      stageParent: path.dirname(stage),
      entryMode: mode(staged),
      inner: isDir ? mode(path.join(staged, "a.md")) : null,
      destExists: fs.existsSync(dest),
    });
    assert.ok(path.basename(stage).startsWith(`.${path.basename(dest)}${MARK}`));
  };
}

function srcFile(): string {
  const p = path.join(base, "src.md");
  fs.writeFileSync(p, "new\n");
  fs.chmodSync(p, 0o666);
  return p;
}

function srcDir(): string {
  const root = path.join(base, "srcdir");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "a.md"), "new\n");
  fs.chmodSync(path.join(root, "a.md"), 0o666);
  fs.chmodSync(root, 0o777);
  return root;
}

describe("setup writers use the private stage (spec 0255 delta-05 R35)", { skip: SKIP }, () => {
  test("installFile (copy mode) shows the masked file in a 0700 stage before the swap", () => {
    const dest = path.join(parent, "rules", "00-soul.md");
    const seen: Seen[] = [];
    umaskZero(() => installFile(ctxOf(observer(dest, seen)), srcFile(), dest, "soul"));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.stageMode, 0o700);
    assert.equal(seen[0]?.stageParent, path.dirname(dest));
    assert.equal(seen[0]?.entryMode, 0o644);
    assert.equal(seen[0]?.destExists, false);
    assert.equal(mode(dest), 0o644);
  });

  test("installDir (copy mode) shows the masked tree in a 0700 stage before the swap", () => {
    const dest = path.join(parent, "skills");
    const seen: Seen[] = [];
    umaskZero(() => installDir(ctxOf(observer(dest, seen)), srcDir(), dest, "skills"));
    assert.equal(seen[0]?.stageMode, 0o700);
    assert.equal(seen[0]?.entryMode, 0o755);
    assert.equal(seen[0]?.inner, 0o644);
    assert.equal(seen[0]?.destExists, false);
    assert.equal(mode(dest), 0o755);
    assert.equal(mode(path.join(dest, "a.md")), 0o644);
    assert.deepEqual(stages(), []);
  });

  test("installFile sweeps a stale stage directory (R1)", () => {
    const dest = path.join(parent, "agent.md");
    const stale = path.join(parent, `.agent.md${MARK}AbC123`);
    fs.mkdirSync(stale);
    fs.writeFileSync(path.join(stale, "agent.md"), "leftover");
    const old = new Date(Date.now() - STALE_STAGE_AGE_MS - 60_000);
    fs.utimesSync(stale, old, old);
    installFile(ctxOf(), srcFile(), dest, "agent");
    assert.equal(fs.existsSync(stale), false);
    assert.equal(fs.readFileSync(dest, "utf8"), "new\n");
  });

  test("installFile leaves a fresh stage-named directory alone (S2)", () => {
    const dest = path.join(parent, "agent.md");
    const fresh = path.join(parent, `.agent.md${MARK}FrE5h1`);
    fs.mkdirSync(fresh);
    installFile(ctxOf(), srcFile(), dest, "agent");
    assert.equal(fs.existsSync(fresh), true);
    assert.equal(fs.readFileSync(dest, "utf8"), "new\n");
  });

  test("installFile through a link-mode-less ctx keeps the old dest when staging fails", () => {
    const dest = path.join(parent, "agent.md");
    fs.writeFileSync(dest, "old\n");
    const fail = (): never => {
      throw new Error("boom");
    };
    assert.throws(() => installFile(ctxOf(fail), srcFile(), dest, "agent"), /boom/);
    assert.equal(fs.readFileSync(dest, "utf8"), "old\n");
    assert.deepEqual(stages(), []);
  });

  test("installStampedFile on a real directory throws EISDIR and keeps the directory (R2)", () => {
    const dest = path.join(parent, "agent.md");
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, "precious"), "keep\n");
    assert.throws(() => installStampedFile(ctxOf(), srcFile(), dest, "agent", (t) => t), /EISDIR/);
    assert.equal(fs.readFileSync(path.join(dest, "precious"), "utf8"), "keep\n");
    assert.deepEqual(stages(), []);
  });
});
