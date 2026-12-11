// link-or-copy-private-stage.test.ts — `placeCopy` and the fallback copy of `linkOrCopy` build in a
// private 0700 stage beside the destination, mask the tree, then swap it in (spec 0255 delta-05 R35,
// ticket #2282). Real temporary directories, run under `process.umask(0)` with 0666/0777 sources.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { linkOrCopy, placeCopy } from "../lib/link-or-copy.ts";
import { STALE_STAGE_AGE_MS } from "../lib/link-or-copy-swap.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;
const MARK = ".crewrig-stage-";

let base: string;
let parent: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "link-or-copy-stage-")));
  parent = path.join(base, "home");
  fs.mkdirSync(parent);
});
afterEach(() => {
  fs.chmodSync(parent, 0o755); // a test may leave the parent unreadable
  // a test may leave a 0555 directory behind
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
const lmode = (p: string): number => fs.lstatSync(p).mode & 0o777;
const stages = (): string[] => fs.readdirSync(parent).filter((n) => n.includes(MARK));

/** Backdates `p` past the sweep's age threshold, as a stage left by a run killed long ago. */
function age(p: string): void {
  const old = new Date(Date.now() - STALE_STAGE_AGE_MS - 60_000);
  fs.utimesSync(p, old, old);
}

function umaskZero<T>(fn: () => T): T {
  const previous = process.umask(0);
  try {
    return fn();
  } finally {
    process.umask(previous);
  }
}

function srcFile(): string {
  const p = path.join(base, "src.txt");
  fs.writeFileSync(p, "new\n");
  fs.chmodSync(p, 0o666);
  return p;
}

/** A 0777 tree holding a 0666 file and a link to a 0666 file outside the tree (copies are dereferenced). */
function srcTree(): { root: string; outside: string } {
  const root = path.join(base, "srcdir");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.writeFileSync(path.join(root, "sub", "a.md"), "new\n");
  fs.chmodSync(path.join(root, "sub", "a.md"), 0o666);
  const outside = path.join(base, "outside.txt");
  fs.writeFileSync(outside, "outside\n");
  fs.chmodSync(outside, 0o666);
  fs.symlinkSync(outside, path.join(root, "inner-link"));
  fs.chmodSync(path.join(root, "sub"), 0o777);
  fs.chmodSync(root, 0o777);
  return { root, outside };
}

interface Seen {
  stageMode: number;
  stageParent: string;
  entryMode: number;
  childModes: Record<string, number>;
  destState: string | null;
}

/** Records what `onStaged` sees: the stage, the masked entry, and what dest holds meanwhile. */
function observer(dest: string, seen: Seen[]): (staged: string) => void {
  return (staged) => {
    const stage = path.dirname(staged);
    const childModes: Record<string, number> = {};
    if (fs.lstatSync(staged).isDirectory()) {
      childModes["sub"] = mode(path.join(staged, "sub"));
      childModes["sub/a.md"] = mode(path.join(staged, "sub", "a.md"));
    }
    const state = fs.lstatSync(dest, { throwIfNoEntry: false });
    seen.push({
      stageMode: mode(stage),
      stageParent: path.dirname(stage),
      entryMode: mode(staged),
      childModes,
      destState:
        state === undefined ? null : state.isDirectory() ? "dir" : fs.readFileSync(dest, "utf8"),
    });
    assert.ok(path.basename(stage).startsWith(`.${path.basename(dest)}${MARK}`));
  };
}

type Placer = (src: string, dest: string, onStaged: (s: string) => void) => void;
const placers: Record<string, Placer> = {
  placeCopy: (src, dest, onStaged) => void placeCopy(src, dest, { onStaged }),
  "linkOrCopy fallback copy": (src, dest, onStaged) =>
    void linkOrCopy(src, dest, {
      onStaged,
      platform: "win32",
      symlinkImpl: () => {
        throw Object.assign(new Error("refused"), { code: "EPERM" });
      },
    }),
};

for (const [name, place] of Object.entries(placers)) {
  describe(`${name}: private stage (spec 0255 delta-05 R35)`, { skip: SKIP }, () => {
    test("a 0666 file is masked inside a 0700 stage beside dest, before the swap, and lands 0644", () => {
      const src = srcFile();
      const dest = path.join(parent, "agent.md");
      fs.writeFileSync(dest, "old\n");
      const seen: Seen[] = [];
      umaskZero(() => place(src, dest, observer(dest, seen)));
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.stageMode, 0o700);
      assert.equal(seen[0]?.stageParent, parent);
      assert.ok((seen[0]?.entryMode ?? 0o777) <= (0o666 & 0o755));
      assert.equal(seen[0]?.entryMode, 0o644);
      assert.equal(seen[0]?.destState, "old\n");
      assert.equal(mode(dest), 0o644);
      assert.equal(fs.readFileSync(dest, "utf8"), "new\n");
      assert.deepEqual(stages(), []);
    });

    test("a 0777 tree is masked in the stage (dest absent meanwhile) and lands 0755/0644, link untouched", () => {
      const { root, outside } = srcTree();
      const dest = path.join(parent, "tree");
      const seen: Seen[] = [];
      umaskZero(() => place(root, dest, observer(dest, seen)));
      assert.equal(seen[0]?.stageMode, 0o700);
      assert.equal(seen[0]?.entryMode, 0o755);
      assert.deepEqual(seen[0]?.childModes, {
        sub: 0o755,
        "sub/a.md": 0o644,
      });
      assert.equal(seen[0]?.destState, null);
      assert.equal(mode(dest), 0o755);
      assert.equal(mode(path.join(dest, "sub", "a.md")), 0o644);
      assert.equal(mode(outside), 0o666, "a link target outside the tree is not chmod-ed");
      assert.equal(mode(path.join(dest, "inner-link")), 0o644, "the dereferenced copy is masked");
      assert.deepEqual(stages(), []);
    });
  });
}

describe("placeCopy failure cleanup", { skip: SKIP }, () => {
  const boom = (): never => {
    throw new Error("boom");
  };

  test("a failed copy leaves nothing at a fresh dest and no stage", () => {
    const { root } = srcTree();
    const dest = path.join(parent, "tree");
    assert.throws(() => placeCopy(root, dest, { onStaged: boom }), /boom/);
    assert.equal(fs.existsSync(dest), false);
    assert.deepEqual(stages(), []);
  });

  test("a failed copy keeps the previous dest intact", () => {
    const src = srcFile();
    const dest = path.join(parent, "agent.md");
    fs.writeFileSync(dest, "old\n");
    assert.throws(() => placeCopy(src, dest, { onStaged: boom }), /boom/);
    assert.equal(fs.readFileSync(dest, "utf8"), "old\n");
    assert.deepEqual(stages(), []);
  });

  test("an unreadable source file fails the copy, keeps dest, leaves no stage (0555 subdirectory)", () => {
    const { root } = srcTree();
    const locked = path.join(root, "locked");
    fs.mkdirSync(locked);
    fs.writeFileSync(path.join(locked, "secret"), "x");
    fs.chmodSync(path.join(locked, "secret"), 0o000);
    fs.chmodSync(locked, 0o555);
    const dest = path.join(parent, "tree");
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, "keep"), "kept\n");
    try {
      if (process.getuid?.() === 0) return; // root reads anything: the copy would not fail
      assert.throws(() => placeCopy(root, dest));
      assert.equal(fs.readFileSync(path.join(dest, "keep"), "utf8"), "kept\n");
      assert.deepEqual(stages(), []);
    } finally {
      fs.chmodSync(path.join(locked, "secret"), 0o600);
      fs.chmodSync(locked, 0o755);
    }
  });

  test("a stage holding a 0555 directory is still removed after a failure", () => {
    const root = path.join(base, "ro");
    fs.mkdirSync(path.join(root, "ro-sub"), { recursive: true });
    fs.writeFileSync(path.join(root, "ro-sub", "f"), "x");
    fs.chmodSync(path.join(root, "ro-sub"), 0o555);
    const dest = path.join(parent, "ro");
    assert.throws(() => placeCopy(root, dest, { onStaged: boom }), /boom/);
    assert.equal(fs.existsSync(dest), false);
    assert.deepEqual(stages(), []);
  });
});

describe("placeCopy sweeps stale stages (R1)", { skip: SKIP }, () => {
  test("a stale real-directory stage is removed; a same-named link and a wrong-length name are kept", () => {
    const src = srcFile();
    const dest = path.join(parent, "agent.md");
    const stale = path.join(parent, `.agent.md${MARK}AbC123`);
    fs.mkdirSync(path.join(stale, "inner"), { recursive: true });
    fs.writeFileSync(path.join(stale, "inner", "f"), "leftover");
    age(stale);
    const linkTarget = path.join(base, "elsewhere");
    fs.mkdirSync(linkTarget);
    fs.writeFileSync(path.join(linkTarget, "f"), "keep");
    const linkName = path.join(parent, `.agent.md${MARK}LnK123`);
    fs.symlinkSync(linkTarget, linkName);
    const wrongLength = path.join(parent, `.agent.md${MARK}AbC12`);
    fs.mkdirSync(wrongLength);
    const other = path.join(parent, `.other.md${MARK}AbC123`);
    fs.mkdirSync(other);

    placeCopy(src, dest);

    assert.equal(fs.existsSync(stale), false);
    assert.ok(fs.lstatSync(linkName).isSymbolicLink());
    assert.equal(fs.readFileSync(path.join(linkTarget, "f"), "utf8"), "keep");
    assert.ok(fs.existsSync(wrongLength));
    assert.ok(fs.existsSync(other));
    assert.equal(fs.readFileSync(dest, "utf8"), "new\n");
    assert.equal(lmode(dest) & 0o022, 0);
  });
});

describe("placeCopy sweep safety (ticket #2282 review)", { skip: SKIP }, () => {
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
