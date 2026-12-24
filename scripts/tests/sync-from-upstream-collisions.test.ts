// sync-from-upstream-collisions.test.ts — local paths that occupy the place of an upstream member
// of the other type, the listing guard, case-only renames, exempt files and nested entries
// (spec 0064 R7, R9, R11-R13, #2575).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import {
  createSyncRoot,
  errorBlock,
  evolve,
  exists,
  git,
  makeAdopter,
  makeUpstream,
  read,
  runSync,
  snapshot,
  why,
  writeFile,
  type Outcome,
  type SyncRoot,
} from "./lib/sync-fixture.ts";

let sr: SyncRoot;
before(() => {
  sr = createSyncRoot("crewrig-sync-coll-");
});
after(() => sr.dispose());

const REMOVED_HEADER =
  "Error: the following core-layer files were removed upstream but hold local edits:";
const FILE_HEADER = "Error: upstream now ships a directory where the following local files are:";
const DIR_HEADER = "Error: upstream now ships a file where the following local directories are:";
const removed = (p: string): string => `Removed (upstream-deleted): ${p}`;
const replaced = (p: string): string => `Replaced (path taken upstream, held a local edit): ${p}`;
const outLines = (o: Outcome): string[] => o.stdout.split("\n");
const replacedLines = (o: Outcome): string[] =>
  outLines(o)
    .filter((line) => line.startsWith("Replaced ("))
    .sort();

const naming = (o: Outcome, p: string): string[] =>
  o.output.split("\n").filter((line) => line.includes(p));

const KEEP = "core/keep.sh";
type Policy = "strict" | "regenerable";

/** How the adopter's `core/a` (or `tools`) came to stand where upstream has a directory. */
type Local = "edited" | "edited-committed" | "untracked" | "staged-entry" | "behind" | "own";

/** An adopter holding a file at `target`, against an upstream that has a directory there. */
function fileCollision(local: Local, policy: Policy): { adopter: string; target: string } {
  const shipped = local === "edited" || local === "edited-committed" || local === "behind";
  const target = local === "staged-entry" ? "tools" : "core/a";
  const upstream = makeUpstream(sr, [{ [KEEP]: "k1\n", ...(shipped ? { [target]: "v1\n" } : {}) }]);
  evolve(sr, upstream, {
    ...(shipped ? { rm: [target] } : {}),
    add: { [`${target}/n.sh`]: "new\n", [KEEP]: "k2\n" },
  });
  const committed = shipped ? "v1\n" : local === "own" ? "mine\n" : undefined;
  const adopter = makeAdopter(sr, {
    upstream,
    manifest: [`${local === "staged-entry" ? "tools" : "core"}\t${policy}`],
    files: { [KEEP]: "k1\n", ...(committed === undefined ? {} : { [target]: committed }) },
  });
  if (local !== "behind" && local !== "own") writeFile(adopter, target, "mine\n");
  if (local === "staged-entry") git(sr, adopter, "add", "--", target);
  if (local === "edited-committed") git(sr, adopter, "commit", "-q", "-am", "local edit");
  return { adopter, target };
}

/** Upstream turns the directory `core/b` into a file. */
function dirCollision(policy: Policy): string {
  const files = { [KEEP]: "k1\n", "core/b/edited.sh": "v1\n", "core/b/behind.sh": "v1\n" };
  const upstream = makeUpstream(sr, [files]);
  evolve(sr, upstream, { rm: ["core/b"] });
  evolve(sr, upstream, { add: { "core/b": "b file\n" } });
  return makeAdopter(sr, { upstream, manifest: [`core\t${policy}`], files });
}

function editInsideDir(adopter: string): void {
  writeFile(adopter, "core/b/edited.sh", "mine\n");
  writeFile(adopter, "core/b/untracked.txt", "untracked\n");
}

function assertRefused(adopter: string, header: string, listed: string): void {
  const before = snapshot(sr, adopter);
  const out = runSync(sr, adopter);
  assert.equal(out.status, 1, why(out));
  assert.deepEqual(errorBlock(out.stderr, header), [listed], why(out));
  assert.deepEqual(errorBlock(out.stderr, REMOVED_HEADER), [], why(out));
  assert.deepEqual(snapshot(sr, adopter), before);
}

describe("a local file where upstream has a directory (R11)", () => {
  for (const local of ["edited", "edited-committed", "untracked", "staged-entry"] as const) {
    test(`strict refuses before any write: ${local}`, () => {
      const { adopter, target } = fileCollision(local, "strict");
      assertRefused(adopter, FILE_HEADER, target);
    });
  }

  for (const [local, policy] of [
    ["behind", "strict"],
    ["own", "strict"],
    ["behind", "regenerable"],
  ] as const) {
    test(`${policy} replaces a recoverable file without a report: ${local}`, () => {
      const { adopter } = fileCollision(local, policy);

      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.equal(read(adopter, "core/a/n.sh"), "new\n");
      assert.deepEqual(replacedLines(out), [], why(out));
    });
  }

  for (const local of ["untracked", "edited"] as const) {
    test(`regenerable replaces and reports: ${local}`, () => {
      const { adopter, target } = fileCollision(local, "regenerable");

      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.equal(read(adopter, `${target}/n.sh`), "new\n");
      assert.deepEqual(replacedLines(out), [replaced(target)], why(out));
    });
  }

  test("regenerable replaces a staged file at the entry path and reports it", () => {
    const { adopter, target } = fileCollision("staged-entry", "regenerable");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.equal(read(adopter, `${target}/n.sh`), "new\n");
    assert.deepEqual(replacedLines(out), [replaced(target)], why(out));
  });

  for (const [local, remedy] of [
    ["untracked", "move"],
    ["edited-committed", "delete"],
  ] as const) {
    test(`following the remedy (${remedy}) leads to a successful sync`, () => {
      const { adopter } = fileCollision(local, "strict");
      const refused = runSync(sr, adopter);
      assert.equal(refused.status, 1, why(refused));
      const [listed = ""] = errorBlock(refused.stderr, FILE_HEADER);

      if (remedy === "move") fs.renameSync(path.join(adopter, listed), path.join(adopter, "aside"));
      else fs.rmSync(path.join(adopter, listed));
      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.equal(read(adopter, "core/a/n.sh"), "new\n");
    });
  }
});

describe("a local directory where upstream has a file (R11)", () => {
  test("strict refuses with its own block when the directory holds edits", () => {
    const adopter = dirCollision("strict");
    editInsideDir(adopter);
    assertRefused(adopter, DIR_HEADER, "core/b/");
  });

  test("strict refuses a directory that is only behind (known limit)", () => {
    assertRefused(dirCollision("strict"), DIR_HEADER, "core/b/");
  });

  test("regenerable refuses a directory that holds an excluded path, and keeps that path", () => {
    const files = { [KEEP]: "k1\n", "core/b/edited.sh": "v1\n" };
    const upstream = makeUpstream(sr, [files]);
    evolve(sr, upstream, { rm: ["core/b/edited.sh"] });
    evolve(sr, upstream, { add: { "core/b": "b file\n" } });
    const adopter = makeAdopter(sr, {
      upstream,
      manifest: ["core\tregenerable", "core/b/org\texcluded"],
      files: { ...files, "core/b/org/own.sh": "org\n" },
    });
    writeFile(adopter, "core/b/edited.sh", "mine\n");

    assertRefused(adopter, DIR_HEADER, "core/b/");
    assert.equal(read(adopter, "core/b/org/own.sh"), "org\n");
    assert.equal(read(adopter, "core/b/edited.sh"), "mine\n");
  });

  test("regenerable replaces the directory and reports only what is not recoverable", () => {
    const adopter = dirCollision("regenerable");
    editInsideDir(adopter);

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.equal(read(adopter, "core/b"), "b file\n");
    assert.deepEqual(
      replacedLines(out),
      [replaced("core/b/edited.sh"), replaced("core/b/untracked.txt")],
      why(out),
    );
    assert.ok(!out.output.includes("behind.sh"), why(out));
    assert.ok(!outLines(out).some((l) => /^Removed .*core\/b\//.test(l)), why(out));
  });

  test("following the remedy (move, git rm, commit) leads to a successful sync", () => {
    const adopter = dirCollision("strict");
    editInsideDir(adopter);
    const refused = runSync(sr, adopter);
    const [listed = ""] = errorBlock(refused.stderr, DIR_HEADER);
    assert.equal(listed, "core/b/", why(refused));
    assert.ok(refused.stderr.includes("git rm -r -f -- "), why(refused));

    for (const name of ["edited.sh", "untracked.txt"]) {
      fs.renameSync(path.join(adopter, listed, name), path.join(adopter, name));
    }
    git(sr, adopter, "rm", "-q", "-r", "-f", "--", listed);
    git(sr, adopter, "commit", "-q", "-m", "remove core/b");
    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.equal(read(adopter, "core/b"), "b file\n");
  });
});

describe("listing guard and case-only renames (R12, R13)", () => {
  for (const policy of ["strict", "regenerable"] as const) {
    test(`${policy}: a run from a subdirectory stops with an error and deletes nothing`, () => {
      const files = { [KEEP]: "k\n", "core/nested/n.sh": "n\n", "other/x.txt": "x\n" };
      const upstream = makeUpstream(sr, [files]);
      const adopter = makeAdopter(sr, { upstream, manifest: [`core\t${policy}`], files });

      const out = runSync(sr, adopter, { cwd: path.join(adopter, "other") });

      for (const p of Object.keys(files))
        assert.ok(exists(adopter, p), `${p} deleted\n${why(out)}`);
      assert.notEqual(out.status, 0, why(out));
      assert.match(out.stderr, /^Error/m, why(out));
    });
  }

  test("a case-only rename upstream leaves the restored file in place", () => {
    const upstream = makeUpstream(sr, [{ "core/Foo.sh": "v1\n", [KEEP]: "k\n" }]);
    git(sr, upstream, "mv", "core/Foo.sh", "core/tmp.sh");
    git(sr, upstream, "mv", "core/tmp.sh", "core/foo.sh");
    git(sr, upstream, "commit", "-q", "-m", "case-only rename");
    evolve(sr, upstream, { add: { "core/foo.sh": "v2\n" } });
    const adopter = makeAdopter(sr, {
      upstream,
      manifest: ["core"],
      files: { "core/Foo.sh": "v1\n", [KEEP]: "k\n" },
    });
    const insensitive = exists(adopter, "core/FOO.SH");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.ok(exists(adopter, "core/foo.sh"), `restored file deleted\n${why(out)}`);
    assert.equal(read(adopter, "core/foo.sh"), "v2\n");
    if (insensitive) assert.ok(!out.stdout.includes("Removed ("), why(out));
    else assert.ok(!exists(adopter, "core/Foo.sh"), "old name kept");
  });
});

describe("files outside the orphan rules", () => {
  test("adopt-on-edit, excluded and organization-compiled orphans with edits are untouched", () => {
    const orphans = ["core/org/x.sh", "docs/old.md", ".claude/skills/org-helper/SKILL.md"];
    const files = {
      [KEEP]: "k\n",
      "docs/keep.md": "d\n",
      ".claude/skills/developer/SKILL.md": "s\n",
      ...Object.fromEntries(orphans.map((p) => [p, "v1\n"])),
    };
    const upstream = makeUpstream(sr, [files]);
    evolve(sr, upstream, { rm: orphans });
    const adopter = makeAdopter(sr, {
      upstream,
      manifest: ["core", "core/org\texcluded", "docs\tadopt-on-edit", ".claude/skills"],
      files: { ...files, "artifacts/org/skills/org-helper/SKILL.md": "org source\n" },
    });
    for (const p of orphans) writeFile(adopter, p, "mine\n");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    for (const p of orphans) {
      assert.equal(read(adopter, p), "mine\n", p);
      assert.deepEqual(naming(out, p), [], why(out));
    }
  });

  test("nested entries: an edited file under a vanished child entry is refused once", () => {
    const files = { [KEEP]: "k\n", "core/ctx/f.md": "v1\n" };
    const upstream = makeUpstream(sr, [files]);
    evolve(sr, upstream, { rm: ["core/ctx/f.md"] });
    const adopter = makeAdopter(sr, { upstream, manifest: ["core", "core/ctx"], files });
    writeFile(adopter, "core/ctx/f.md", "mine\n");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 1, why(out));
    assert.deepEqual(errorBlock(out.stderr, REMOVED_HEADER), ["core/ctx/f.md"], why(out));
    assert.equal(read(adopter, "core/ctx/f.md"), "mine\n");
  });

  test("nested entries: a plain orphan governed by both is reported once", () => {
    const files = { "core/ctx/stays.md": "s\n", "core/ctx/gone.md": "g\n" };
    const upstream = makeUpstream(sr, [files]);
    evolve(sr, upstream, { rm: ["core/ctx/gone.md"] });
    const adopter = makeAdopter(sr, { upstream, manifest: ["core", "core/ctx"], files });

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.deepEqual(naming(out, "core/ctx/gone.md"), [removed("core/ctx/gone.md")], why(out));
  });
});
