// link-or-copy-sweep-safety.test.ts — the stale-stage sweep of `placeCopy` (spec 0255 delta-05 R35,
// ticket #2282): a fresh stage is left alone, no link is followed, an aged 0555 tree is removed, and
// an unreadable parent does not fail the placement. Real temporary directories, no mocks.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { placeCopy } from "../lib/link-or-copy.ts";
import { STALE_STAGE_AGE_MS } from "../lib/link-or-copy-swap.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;
const MARK = ".crewrig-stage-";

let base: string;
let parent: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "link-or-copy-sweep-")));
  parent = path.join(base, "home");
  fs.mkdirSync(parent);
});
afterEach(() => {
  fs.chmodSync(parent, 0o755); // a test may leave the parent unreadable
  for (const d of fs.readdirSync(base, { recursive: true, encoding: "utf8" })) {
    try {
      fs.chmodSync(path.join(base, d), 0o755);
    } catch {
      // gone already
    }
  }
  fs.rmSync(base, { recursive: true, force: true });
});

const mode = (p: string): number => fs.statSync(p).mode & 0o777;
const stages = (): string[] => fs.readdirSync(parent).filter((n) => n.includes(MARK));

/** Backdates `p` past the sweep's age threshold, as a stage left by a run killed long ago. */
function age(p: string): void {
  const old = new Date(Date.now() - STALE_STAGE_AGE_MS - 60_000);
  fs.utimesSync(p, old, old);
}

function srcFile(): string {
  const p = path.join(base, "src.txt");
  fs.writeFileSync(p, "new\n");
  fs.chmodSync(p, 0o666);
  return p;
}

describe("placeCopy sweep safety (ticket #2282)", { skip: SKIP }, () => {
  const victimFile = (): string => {
    const v = path.join(base, "victim.txt");
    fs.writeFileSync(v, "victim\n");
    fs.chmodSync(v, 0o644);
    return v;
  };

  test("a fresh stage-named directory (mtime now) is left alone by a placement (S2)", () => {
    const fresh = path.join(parent, `.agent.md${MARK}FrE5h1`);
    fs.mkdirSync(fresh);
    fs.writeFileSync(path.join(fresh, "agent.md"), "in progress");

    placeCopy(srcFile(), path.join(parent, "agent.md"));

    assert.equal(fs.readFileSync(path.join(fresh, "agent.md"), "utf8"), "in progress");
  });

  test("a victim file behind a stage-named link beside dest keeps its mode and the link stays (S1a)", () => {
    const victim = victimFile();
    const link = path.join(parent, `.agent.md${MARK}LnK123`);
    fs.symlinkSync(victim, link);

    placeCopy(srcFile(), path.join(parent, "agent.md"));

    assert.equal(mode(victim), 0o644);
    assert.ok(fs.lstatSync(link).isSymbolicLink());
  });

  test("links inside an aged stale stage never lead the removal to chmod their targets (S1b)", () => {
    const victim = victimFile();
    const victimDir = path.join(base, "victim-dir");
    fs.mkdirSync(victimDir);
    fs.writeFileSync(path.join(victimDir, "keep"), "kept\n");
    fs.chmodSync(victimDir, 0o755);
    const stale = path.join(parent, `.agent.md${MARK}StAl3x`);
    fs.mkdirSync(stale);
    fs.symlinkSync(victim, path.join(stale, "file-link"));
    fs.symlinkSync(victimDir, path.join(stale, "dir-link"));
    age(stale);

    placeCopy(srcFile(), path.join(parent, "agent.md"));

    assert.equal(fs.existsSync(stale), false);
    assert.equal(mode(victim), 0o644);
    assert.equal(mode(victimDir), 0o755);
    assert.equal(fs.readFileSync(path.join(victimDir, "keep"), "utf8"), "kept\n");
  });

  test("an aged stage-named 0777 directory holding a 0555 subdirectory is removed (S1c)", () => {
    const stale = path.join(parent, `.agent.md${MARK}R0Sub1`);
    fs.mkdirSync(path.join(stale, "ro"), { recursive: true });
    fs.writeFileSync(path.join(stale, "ro", "f"), "x");
    fs.chmodSync(path.join(stale, "ro"), 0o555);
    fs.chmodSync(stale, 0o777);
    age(stale);

    placeCopy(srcFile(), path.join(parent, "agent.md"));

    assert.equal(fs.existsSync(stale), false);
    assert.deepEqual(stages(), []);
  });

  test(
    "a destination parent that is writable but not readable still receives the placement (i1-F3)",
    { skip: process.getuid?.() === 0 ? "root reads any directory" : false },
    () => {
      const dest = path.join(parent, "agent.md");
      fs.chmodSync(parent, 0o300);

      placeCopy(srcFile(), dest);

      fs.chmodSync(parent, 0o755);
      assert.equal(fs.readFileSync(dest, "utf8"), "new\n");
      assert.deepEqual(stages(), []);
    },
  );
});
