// setup-home-backup.test.ts — the backup helper (spec 0256 R46 f, g): where the copy lies, what it keeps, how two runs
// of one second stay apart, and when `protectBeforeWrite` needs no copy.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { SetupExit } from "../lib/setup/exit.ts";
import { backUpFiles, protectBeforeWrite, type BackupCtx } from "../lib/setup/home-backup.ts";
import { noteWritten } from "../lib/setup/rule-digests.ts";
import { put } from "./setup-home-link-fixtures.ts";

const NOW = (): Date => new Date(2026, 0, 2, 3, 4, 5);
const STAMP = "20260102-030405";
const POSIX = {
  skip: process.platform === "win32" ? "symbolic links and modes are POSIX" : false,
};

let home: string;
let out: string[];
let err: string[];
const ctx = (): BackupCtx => ({
  home,
  cli: "gemini",
  io: { out: (l) => void out.push(l), err: (l) => void err.push(l), errRaw: () => undefined },
});
const root = (): string => path.join(home, ".crewrig", "backups", "gemini");
const at = (name: string): string => path.join(home, ".gemini", name);

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "setup-backup-home-"));
  out = [];
  err = [];
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("backUpFiles", () => {
  test("copies each file under its base name and prints both paths", () => {
    put(at("a.md"), "a\n");
    put(at("b.md"), "b\n");

    const dir = backUpFiles(ctx(), [at("a.md"), at("b.md")], NOW);

    assert.equal(dir, path.join(root(), STAMP));
    assert.equal(fs.readFileSync(path.join(dir, "a.md"), "utf8"), "a\n");
    assert.equal(fs.readFileSync(path.join(dir, "b.md"), "utf8"), "b\n");
    assert.deepEqual(
      out,
      ["a.md", "b.md"].map((n) => `  Backed up: ${at(n)} -> ${path.join(dir, n)}`),
    );
  });

  test("two runs of the same second get two directories, neither overwritten", () => {
    put(at("a.md"), "first\n");
    const one = backUpFiles(ctx(), [at("a.md")], NOW);
    fs.writeFileSync(at("a.md"), "second\n");
    const two = backUpFiles(ctx(), [at("a.md")], NOW);

    assert.equal(two, path.join(root(), `${STAMP}.01`));
    assert.equal(fs.readFileSync(path.join(one, "a.md"), "utf8"), "first\n");
    assert.equal(fs.readFileSync(path.join(two, "a.md"), "utf8"), "second\n");
  });

  test("exits 1 when the 99 collision names are all taken", () => {
    put(at("a.md"), "a\n");
    fs.mkdirSync(path.join(root(), STAMP), { recursive: true });
    for (let n = 1; n <= 99; n++)
      fs.mkdirSync(path.join(root(), `${STAMP}.${String(n).padStart(2, "0")}`));

    assert.throws(() => backUpFiles(ctx(), [at("a.md")], NOW), SetupExit);
  });

  test("keeps the mode of a file, in a leaf private to the user", POSIX, () => {
    put(at("a.md"), "a\n");
    fs.chmodSync(at("a.md"), 0o640);

    const dir = backUpFiles(ctx(), [at("a.md")], NOW);

    assert.equal(fs.statSync(path.join(dir, "a.md")).mode & 0o777, 0o640);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  });

  test("copies a relative and a dangling link as links with their text unchanged", POSIX, () => {
    put(at("real.md"), "real\n");
    fs.symlinkSync("real.md", at("relative.md"));
    fs.symlinkSync("../nowhere/gone.md", at("dangling.md"));

    const dir = backUpFiles(ctx(), [at("relative.md"), at("dangling.md")], NOW);

    assert.equal(fs.readlinkSync(path.join(dir, "relative.md")), "real.md");
    assert.equal(fs.readlinkSync(path.join(dir, "dangling.md")), "../nowhere/gone.md");
  });

  test("a source that cannot be copied exits 1 naming it", () => {
    fs.mkdirSync(at("dir.md"), { recursive: true });

    assert.throws(() => backUpFiles(ctx(), [at("dir.md")], NOW), SetupExit);

    assert.ok(err.join("\n").includes(`cannot back up ${at("dir.md")}`), err.join("\n"));
  });
});

describe("protectBeforeWrite", () => {
  test("needs no copy for an absent file, a directory, identical bytes or a recorded digest", () => {
    protectBeforeWrite(ctx(), at("absent.md"), Buffer.from("x"), NOW);
    fs.mkdirSync(at("dir.md"), { recursive: true });
    protectBeforeWrite(ctx(), at("dir.md"), Buffer.from("x"), NOW);
    put(at("same.md"), "same\n");
    protectBeforeWrite(ctx(), at("same.md"), Buffer.from("same\n"), NOW);
    put(at("ours.md"), "ours\n");
    noteWritten(ctx(), at("ours.md"));
    protectBeforeWrite(ctx(), at("ours.md"), Buffer.from("new\n"), NOW);

    assert.equal(fs.existsSync(root()), false);
  });

  test("copies a text CrewRig did not write, also when the new content is unknown", () => {
    put(at("mine.md"), "mine\n");

    protectBeforeWrite(ctx(), at("mine.md"), undefined, NOW);

    assert.equal(fs.readFileSync(path.join(root(), STAMP, "mine.md"), "utf8"), "mine\n");
  });
});
