// setup-copy-mode-mask.test.ts — a copy placed by `placeCopy` never carries a group or other write
// bit (spec 0255 delta-04, requirement 34). The source mode is set with chmodSync, so the assertions
// do not depend on the process umask. Everything happens in a temporary directory.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import { placeCopy } from "../lib/link-or-copy.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;

function mode(p: string): number {
  return fs.statSync(p).mode & 0o777;
}

function placed(sourceMode: number, isDir = false): { dest: string; source: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "copy-mask-"));
  const source = path.join(root, "source");
  if (isDir) fs.mkdirSync(source);
  else fs.writeFileSync(source, "content\n");
  fs.chmodSync(source, sourceMode);
  const dest = path.join(root, "home", "dest");
  placeCopy(source, dest);
  return { dest, source };
}

describe("placeCopy mode mask (spec 0255 delta-04 R34)", { skip: SKIP }, () => {
  for (const [from, to] of [
    [0o666, 0o644],
    [0o755, 0o755],
    [0o644, 0o644],
  ] as const) {
    test(`file ${from.toString(8)} lands ${to.toString(8)}`, () => {
      const { dest, source } = placed(from);
      assert.equal(mode(dest), to);
      assert.equal(mode(source), from);
      assert.equal(fs.readFileSync(dest, "utf8"), "content\n");
    });
  }

  test("directory 777 lands 755", () => {
    const { dest, source } = placed(0o777, true);
    assert.equal(mode(dest), 0o755);
    assert.equal(mode(source), 0o777);
  });
});
