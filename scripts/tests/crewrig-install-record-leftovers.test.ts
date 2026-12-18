// crewrig-install-record-leftovers.test.ts — the `install-record` step and the leftovers of an interrupted removal
// (issue #2276; security pass on PR #2280 findings S2, S3 and S4; spec 0315 delta-04 R25). An aside is recorded in
// the install record as an ordinary path placement before it is renamed, so a leftover `.crewrig-removing-<12 hex>`
// is removed only when the record lists it (and its source is gone from the organization directory, and it still
// holds what setup wrote); every other one is named and left alone. A deletion that keeps failing neither throws nor
// renames the leftover again. In process, against a throwaway HOME; Linux, macOS and windows-latest (a refused link
// or an ineffective mode change skips only its cases).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import type { Spawner } from "../lib/setup/context.ts";
import type { StepEnv } from "../lib/setup/descriptor.ts";
import { newPlacementLog, readRecord, writeRecord } from "../lib/setup/install-record.ts";
import type { Placement } from "../lib/setup/install-record.ts";
import { pathDigest } from "../lib/setup/install-record-remove.ts";
import { installRecordSteps } from "../lib/setup/steps-install-record.ts";

const SOURCE = "artifacts/org/skills/x";
const LEFT = ".crewrig-removing-0123456789ab";
const SKILLS = ".claude/skills";
const POSIX_USER = process.platform === "win32" || process.getuid?.() === 0; // skip flag: modes do not bite

function tempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-left-")));
  process.once("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(root: string, rel: string, text: string): string {
  const file = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

const abs = (home: string, rel: string): string => path.join(home, ...rel.split("/"));
const asides = (dir: string) => fs.readdirSync(dir).filter((n) => /^\.crewrig-removing-/.test(n));
const quiet = { out: () => undefined, err: () => undefined };
const recorded = (home: string): string[] =>
  readRecord(home, "claude", quiet).flatMap((p) => (p.kind === "path" ? [p.path] : []));

function linkDir(target: string, at: string): boolean {
  try {
    fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

async function step(home: string, orgDir: string, extra: object = {}): Promise<string[]> {
  const lines: string[] = [];
  const io = {
    out: (l: string) => void lines.push(l),
    err: (l: string) => void lines.push(l),
  };
  const ctx = {
    home,
    cli: "claude",
    io,
    platform: process.platform,
    env: {},
    org: { dir: orgDir, staging: orgDir, sources: new Map<string, string>() },
    placements: newPlacementLog(),
    ...extra,
  };
  const spawn: Spawner = () => ({ status: 0, stdout: "", stderr: "" });
  await installRecordSteps["install-record"]?.({ ctx, spawn } as unknown as StepEnv);
  return lines;
}

function skill(orgHoldsSource: boolean): {
  home: string;
  org: string;
  p: Placement & { kind: "path" };
} {
  const home = tempDir();
  const org = tempDir();
  if (orgHoldsSource) put(org, SOURCE + "/SKILL.md", "x\n");
  put(home, `${SKILLS}/x/SKILL.md`, "x\n");
  put(home, `${SKILLS}/x/sub/f.txt`, "f\n");
  const digest = pathDigest(abs(home, `${SKILLS}/x`));
  assert.ok(digest !== undefined && digest.type !== "entry");
  const p: Placement & { kind: "path" } = {
    kind: "path",
    path: `${SKILLS}/x`,
    source: SOURCE,
    ...digest,
  };
  writeRecord(home, "claude", [p]);
  return { home, org, p };
}

function recordedLeftover(orgHoldsSource: boolean) {
  const s = skill(orgHoldsSource);
  fs.renameSync(abs(s.home, `${SKILLS}/x`), abs(s.home, `${SKILLS}/${LEFT}`));
  writeRecord(s.home, "claude", [{ ...s.p, path: `${SKILLS}/${LEFT}` }]);
  return s;
}

const line = (verb: string, rel: string, tail: string): string => `  ${verb}: ~/${rel} — ${tail}`;
const UNRECORDED =
  "left over by an earlier removal and not in the install record, so setup does not remove it";
const HELD =
  "left over by an earlier removal; its source is in the organization directory, so setup does not remove it";
const SWEPT = "left over by an earlier removal that did not finish";
const STILL = "left over by an earlier removal; it could not be removed this time either";
const UNSAFE =
  "a symlinked directory or another link on its path, or a framework entry, which setup never removes";
function named(lines: string[], needle: string, verb: string, rel: string, tail: string): void {
  assert.deepEqual(
    lines.filter((l) => l.includes(needle)),
    [line(verb, rel, tail)],
  );
}
const leftRel = `${SKILLS}/${LEFT}`;

describe("#2276: a leftover is removed only when the install record lists it", () => {
  test("an unrecorded leftover with exactly the placement's content is named and untouched", async () => {
    const { home, org, p } = skill(true);
    fs.cpSync(abs(home, `${SKILLS}/x`), abs(home, leftRel), {
      recursive: true,
    });

    const lines = await step(home, org);

    named(lines, LEFT, "Left in place", leftRel, UNRECORDED);
    assert.equal(pathDigest(abs(home, leftRel))?.sha256, p.sha256);
    assert.ok(!recorded(home).includes(leftRel));
  });

  test("a recorded leftover whose source is gone is removed and leaves the record", async () => {
    const { home, org } = recordedLeftover(false);

    const lines = await step(home, org);

    assert.deepEqual(
      lines.filter((l) => l.includes("Removed:")),
      [line("Removed", leftRel, SWEPT)],
    );
    assert.deepEqual(asides(abs(home, SKILLS)), []);
    assert.deepEqual(recorded(home), []);
  });

  test("a recorded leftover whose source is still in the organization directory is kept", async () => {
    const { home, org } = recordedLeftover(true);

    const lines = await step(home, org);

    named(lines, LEFT, "Left in place", leftRel, HELD);
    assert.ok(fs.existsSync(abs(home, `${leftRel}/SKILL.md`)));
    assert.deepEqual(recorded(home), [leftRel]);
  });
});

describe("#2276: a leftover that cannot be read or deleted never fails setup", () => {
  test(
    "a recorded leftover with an unreadable subdirectory is named, kept and recorded",
    { skip: POSIX_USER },
    async () => {
      const { home, org } = recordedLeftover(false);
      const sub = abs(home, `${leftRel}/sub`);
      fs.chmodSync(sub, 0o000);
      try {
        const lines = await step(home, org);

        named(lines, LEFT, "Still not removed", leftRel, STILL);
        assert.deepEqual(recorded(home), [leftRel]);
        assert.deepEqual(asides(abs(home, SKILLS)), [LEFT]);
      } finally {
        fs.chmodSync(sub, 0o755);
      }
    },
  );

  test(
    "an unrecorded leftover with an unreadable subdirectory is only named",
    { skip: POSIX_USER },
    async () => {
      const { home, org } = skill(true);
      fs.cpSync(abs(home, `${SKILLS}/x`), abs(home, leftRel), {
        recursive: true,
      });
      const sub = abs(home, `${leftRel}/sub`);
      fs.chmodSync(sub, 0o000);
      try {
        const lines = await step(home, org);

        named(lines, LEFT, "Left in place", leftRel, UNRECORDED);
        assert.deepEqual(recorded(home), [`${SKILLS}/x`]);
      } finally {
        fs.chmodSync(sub, 0o755);
      }
    },
  );

  test(
    "a recorded leftover that cannot be deleted keeps its name, run after run",
    { skip: POSIX_USER },
    async () => {
      const { home, org } = recordedLeftover(false);
      const left = abs(home, leftRel);
      const sub = path.join(left, "sub");
      // Readable (same digest) but nothing can be deleted.
      for (const dir of [sub, left]) fs.chmodSync(dir, 0o555);
      try {
        for (let run = 0; run < 2; run++) {
          const lines = await step(home, org);

          named(lines, LEFT, "Still not removed", leftRel, STILL);
          assert.deepEqual(asides(abs(home, SKILLS)), [LEFT]);
          assert.deepEqual(recorded(home), [leftRel]);
        }
      } finally {
        for (const dir of [left, sub]) fs.chmodSync(dir, 0o755);
      }
    },
  );
});

describe("#2276: an aside is recorded before it is renamed", () => {
  test("the record on disk lists the aside (and the original) before the rename", async () => {
    const { home, org } = skill(false);
    const seen: string[][] = [];

    await step(home, org, { afterAside: () => void seen.push(recorded(home)) });

    assert.equal(seen.length, 1);
    const aside = seen[0]?.find((r) =>
      /^\.claude\/skills\/\.crewrig-removing-[0-9a-f]{12}$/.test(r),
    );
    assert.ok(aside !== undefined, String(seen[0]));
    assert.ok(seen[0]?.includes(`${SKILLS}/x`));
    assert.deepEqual(recorded(home), []);
  });

  test(
    "after a partial failure the record lists the aside and not the original path",
    { skip: POSIX_USER },
    async () => {
      const { home, org } = skill(false);
      const sub = abs(home, `${SKILLS}/x/sub`);
      fs.chmodSync(sub, 0o555);
      try {
        const lines = await step(home, org);

        const [only, ...rest] = recorded(home);
        assert.deepEqual(rest, []);
        assert.match(only ?? "", /^\.claude\/skills\/\.crewrig-removing-[0-9a-f]{12}$/);
        assert.ok(
          lines.some((l) => l.includes(`~/${only}`)),
          lines.join("\n"),
        );
        assert.ok(fs.existsSync(abs(home, only ?? "")));
        assert.ok(!fs.existsSync(abs(home, `${SKILLS}/x`)));
      } finally {
        for (const n of asides(abs(home, SKILLS)))
          fs.chmodSync(abs(home, `${SKILLS}/${n}/sub`), 0o755);
      }
    },
  );
});

describe("#2276: a link is never followed by the sweep", () => {
  test("a planted directory link is named, not followed, its target intact", async (t) => {
    const { home, org, p } = skill(true);
    const outside = tempDir();
    fs.cpSync(abs(home, `${SKILLS}/x`), path.join(outside, "x"), {
      recursive: true,
    });
    const before = pathDigest(path.join(outside, "x"));
    const rel = `${SKILLS}/.crewrig-removing-abcdefabcdef`;
    const planted = abs(home, rel);
    if (!linkDir(path.join(outside, "x"), planted)) return t.skip("directory links refused");

    const lines = await step(home, org);

    named(lines, "abcdefabcdef", "Left in place", rel, UNRECORDED);
    assert.ok(fs.lstatSync(planted).isSymbolicLink());
    assert.deepEqual(pathDigest(path.join(outside, "x")), before);
    assert.equal(pathDigest(abs(home, `${SKILLS}/x`))?.sha256, p.sha256);
  });

  test("a leftover under a skills directory that is itself a link is not touched", async (t) => {
    const { home, org } = recordedLeftover(false);
    const outside = tempDir();
    const skills = abs(home, SKILLS);
    fs.renameSync(path.join(skills, LEFT), path.join(outside, LEFT));
    fs.rmSync(skills, { recursive: true });
    if (!linkDir(outside, skills)) return t.skip("directory links refused");
    const before = pathDigest(path.join(outside, LEFT));
    const lines = await step(home, org);
    named(lines, LEFT, "Left in place", leftRel, UNSAFE);
    assert.deepEqual(pathDigest(path.join(outside, LEFT)), before);
    assert.deepEqual(fs.readdirSync(outside), [LEFT]);
  });
});
