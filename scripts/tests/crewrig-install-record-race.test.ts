// crewrig-install-record-race.test.ts — the removal of a recorded placement never overwrites what someone put in its
// place while it was set aside, and the leftovers of an interrupted removal are swept with care (issue #2276, finding
// S4 of the security pass of PR #2275; spec 0315 delta-04 R25). The modules run in process against a throwaway HOME:
//   - the `afterAside` seam acts between the rename and the second digest: a placement that changed and found
//     something else at its path is never restored over it (outcome `aside`); one that changed with nothing in its
//     place goes back (outcome `changed`), save a directory on Windows, which stays aside and is named;
//   - the `install-record` step sweeps `.crewrig-removing-<12 hex>` entries: one that holds exactly what setup wrote
//     is removed; a partial one and a planted link are named and never followed; a directory reached through a link
//     is not swept.
// Linux, macOS and windows-latest (a link the platform refuses to create, or a mode change that cannot make a
// deletion fail, skips only the cases that need it).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import type { Spawner } from "../lib/setup/context.ts";
import type { StepEnv } from "../lib/setup/descriptor.ts";
import { newPlacementLog, writeRecord } from "../lib/setup/install-record.ts";
import type { Placement } from "../lib/setup/install-record.ts";
import { pathDigest, removePlacement } from "../lib/setup/install-record-remove.ts";
import { installRecordSteps } from "../lib/setup/steps-install-record.ts";

const SOURCE = "artifacts/org/skills/x";
const LEFT = ".crewrig-removing-0123456789ab";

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

function linkDir(target: string, at: string): boolean {
  try {
    fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return true;
  } catch {
    return false;
  }
}

function placementAt(home: string, rel: string): Placement & { kind: "path" } {
  const digest = pathDigest(abs(home, rel));
  assert.ok(digest !== undefined && digest.type !== "entry", rel);
  return { kind: "path", path: rel, source: SOURCE, ...digest };
}

const neverSpawn: Spawner = () => {
  throw new Error("nothing is spawned");
};
const quiet = { out: () => undefined, err: () => undefined };

/** Remove `p` with `afterAside` acting on the set-aside entry; returns the result. */
function removeWith(home: string, p: Placement, afterAside: (a: string, s: string) => void) {
  const ctx = { home, platform: process.platform, io: quiet, afterAside };
  return removePlacement(ctx, neverSpawn, p);
}

/** One `install-record` step of a two-root run whose organization directory still holds the source. */
async function step(home: string, orgDir: string): Promise<string[]> {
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
  };
  const spawn: Spawner = () => ({ status: 0, stdout: "", stderr: "" });
  const fn = installRecordSteps["install-record"];
  assert.ok(fn !== undefined);
  await fn({ ctx, spawn } as unknown as StepEnv);
  return lines;
}

/** A home with a skill directory `x`, its record written, and an organization directory that holds the source. */
function recordedSkill(): {
  home: string;
  org: string;
  p: Placement & { kind: "path" };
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

const lineFor = (verb: string, rel: string, tail: string): string =>
  `  ${verb}: ~/${rel} — ${tail}`;
const SWEPT = "left over by an earlier removal that did not finish";
const KEPT =
  "left over by an earlier removal; it is not what setup wrote, so setup does not remove it";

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

describe("#2276: the step sweeps what an earlier removal left behind", () => {
  test("a leftover that holds exactly what setup wrote is removed", async () => {
    const { home, org } = recordedSkill();
    const skills = abs(home, ".claude/skills");
    fs.renameSync(path.join(skills, "x"), path.join(skills, LEFT));

    const lines = await step(home, org);

    assert.deepEqual(
      lines.filter((l) => l.includes("Removed:")),
      [lineFor("Removed", `.claude/skills/${LEFT}`, SWEPT)],
    );
    assert.deepEqual(asides(skills), []);
  });

  test(
    "a partial deletion is reported and left in place",
    { skip: process.platform === "win32" || process.getuid?.() === 0 },
    async () => {
      const { home, org, p } = recordedSkill();
      const skills = abs(home, ".claude/skills");
      const sub = abs(home, ".claude/skills/x/sub");
      fs.chmodSync(sub, 0o555);
      let result;
      try {
        result = removePlacement({ home, platform: process.platform, io: quiet }, neverSpawn, p);
        assert.equal(result.outcome, "failed");
        assert.ok(result.aside !== undefined);
        const left = abs(home, result.aside);
        // Whatever rmSync managed to delete before failing, the leftover is no longer what setup wrote.
        fs.rmSync(path.join(left, "SKILL.md"), { force: true });
        assert.ok(fs.existsSync(path.join(left, "sub", "f.txt")));

        const lines = await step(home, org);

        const rel = `.claude/skills/${path.posix.basename(result.aside)}`;
        assert.ok(lines.includes(lineFor("Left in place", rel, KEPT)), lines.join("\n"));
        assert.ok(fs.existsSync(path.join(left, "sub", "f.txt")));
        assert.equal(asides(skills).length, 1);
      } finally {
        for (const dir of [sub, ...asides(skills).map((n) => path.join(skills, n, "sub"))])
          if (fs.existsSync(dir)) fs.chmodSync(dir, 0o755);
      }
    },
  );

  test("a planted directory link is reported, never followed or removed", async (t) => {
    const { home, org, p } = recordedSkill();
    const outside = tempDir();
    fs.cpSync(abs(home, ".claude/skills/x"), path.join(outside, "x"), {
      recursive: true,
    });
    const before = pathDigest(path.join(outside, "x"));
    assert.deepEqual(before, pathDigest(abs(home, ".claude/skills/x")));
    const planted = abs(home, ".claude/skills/.crewrig-removing-abcdefabcdef");
    if (!linkDir(path.join(outside, "x"), planted)) return t.skip("directory links refused");

    const lines = await step(home, org);

    assert.ok(
      lines.includes(
        lineFor("Left in place", ".claude/skills/.crewrig-removing-abcdefabcdef", KEPT),
      ),
      lines.join("\n"),
    );
    assert.ok(fs.lstatSync(planted).isSymbolicLink());
    assert.deepEqual(pathDigest(path.join(outside, "x")), before);
    assert.equal(pathDigest(abs(home, ".claude/skills/x"))?.sha256, p.sha256);
  });

  test("a leftover under a skills directory that is itself a link is not touched", async (t) => {
    const { home, org } = recordedSkill();
    const outside = tempDir();
    const skills = abs(home, ".claude/skills");
    fs.renameSync(path.join(skills, "x"), path.join(outside, LEFT));
    fs.rmSync(skills, { recursive: true });
    if (!linkDir(outside, skills)) return t.skip("directory links refused");
    const before = pathDigest(path.join(outside, LEFT));

    const lines = await step(home, org);

    assert.deepEqual(
      lines.filter((l) => l.includes(LEFT)),
      [],
    );
    assert.deepEqual(pathDigest(path.join(outside, LEFT)), before);
    assert.deepEqual(fs.readdirSync(outside), [LEFT]);
  });
});
