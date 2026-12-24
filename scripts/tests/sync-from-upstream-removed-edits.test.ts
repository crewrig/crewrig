// sync-from-upstream-removed-edits.test.ts — what the sync does with a tracked file upstream no
// longer has, by the content it holds (spec 0064 R7-R10, #2575). Collisions, subdirectory runs
// and case-only renames are, with nested entries and exempt files, in sync-from-upstream-collisions.test.ts.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  cloneShallow,
  commitFiles,
  createSyncRoot,
  errorBlock,
  evolve,
  exists,
  git,
  headOf,
  makeAdopter,
  makeUpstream,
  read,
  runSync,
  snapshot,
  tomlPath,
  why,
  writeFile,
  type Outcome,
  type SyncRoot,
} from "./lib/sync-fixture.ts";

let sr: SyncRoot;
before(() => {
  sr = createSyncRoot("crewrig-sync-rmed-");
});
after(() => sr.dispose());

const REMOVED_HEADER =
  "Error: the following core-layer files were removed upstream but hold local edits:";
const MODIFIED_HEADER = "Error: the following core-layer paths have local modifications:";
const removed = (p: string): string => `Removed (upstream-deleted): ${p}`;
const removedEdit = (p: string): string => `Removed (upstream-deleted, held a local edit): ${p}`;
const preserved = (p: string): string =>
  `Preserved (not in upstream, uncommitted; move it outside the core-layer paths, a later sync removes it once committed): ${p}`;
const outLines = (o: Outcome): string[] => o.stdout.split("\n");
const naming = (o: Outcome, p: string): string[] =>
  o.output.split("\n").filter((line) => line.includes(p));

const OLD = "core/old.sh";
const KEEP = "core/keep.sh";
const POLICIES = ["strict", "regenerable"] as const;
const STATES = ["uncommitted", "staged", "committed"] as const;
type State = (typeof STATES)[number];

/** Upstream ships `old.sh` v1 then v2, then removes it and changes `keep.sh` in one commit. */
function removingUpstream(): string {
  const upstream = makeUpstream(sr, [{ [OLD]: "v1\n", [KEEP]: "k1\n" }, { [OLD]: "v2\n" }]);
  evolve(sr, upstream, { rm: [OLD], add: { [KEEP]: "k2\n" } });
  return upstream;
}

function adopterOf(policy: string, files: Record<string, string> = {}): string {
  return makeAdopter(sr, {
    upstream: removingUpstream(),
    manifest: [`core\t${policy}`],
    files: { [OLD]: "v2\n", [KEEP]: "k1\n", ...files },
  });
}

/** Leave `content` at `rel` in the given git state. */
function diverge(repo: string, rel: string, content: string, state: State): void {
  writeFile(repo, rel, content);
  if (state !== "uncommitted") git(sr, repo, "add", "--", rel);
  if (state === "committed") git(sr, repo, "commit", "-q", "-m", `local ${rel}`);
}

describe("edited orphans (R8)", () => {
  for (const state of STATES) {
    test(`strict refuses before any write on a ${state} edit`, () => {
      const adopter = adopterOf("strict");
      diverge(adopter, OLD, "mine\n", state);
      const before = snapshot(sr, adopter);

      const out = runSync(sr, adopter);

      assert.equal(out.status, 1, why(out));
      assert.deepEqual(errorBlock(out.stderr, REMOVED_HEADER), [OLD], why(out));
      assert.deepEqual(errorBlock(out.stderr, MODIFIED_HEADER), [], why(out));
      assert.ok(out.stderr.includes("git rm -f -- "), why(out));
      assert.deepEqual(snapshot(sr, adopter), before);
    });

    test(`regenerable removes a ${state} edit and says it held one`, () => {
      const adopter = adopterOf("regenerable");
      diverge(adopter, OLD, "mine\n", state);

      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.ok(!exists(adopter, OLD), "orphan still present");
      assert.ok(outLines(out).includes(removedEdit(OLD)), why(out));
      assert.ok(!outLines(out).includes(removed(OLD)), why(out));
    });
  }

  test("a modified present file and an edited orphan give both blocks, nine-line one first", () => {
    const adopter = adopterOf("strict");
    writeFile(adopter, KEEP, "mine\n");
    writeFile(adopter, OLD, "mine\n");
    const nineLineBlock = [
      MODIFIED_HEADER,
      `  ${KEEP}`,
      "Revert these changes before running sync, or promote them to overlay overrides.",
      "",
      "Restore ONLY the files listed above, one path at a time:",
      "  git checkout <your-ref> -- <path listed above>",
      "Never restore the containing directory. A directory-level checkout also",
      "reverts every file upstream added or changed in it, silently.",
      "",
    ].join("\n");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 1, why(out));
    assert.ok(out.stderr.includes(nineLineBlock), why(out));
    assert.deepEqual(errorBlock(out.stderr, REMOVED_HEADER), [OLD], why(out));
    assert.ok(out.stderr.indexOf(MODIFIED_HEADER) < out.stderr.indexOf(REMOVED_HEADER), why(out));
  });

  test("following the remedy keeps the edit elsewhere and the next sync succeeds", () => {
    const adopter = adopterOf("strict");
    diverge(adopter, OLD, "mine\n", "staged");
    const refused = runSync(sr, adopter);
    assert.equal(refused.status, 1, why(refused));
    const [listed = ""] = errorBlock(refused.stderr, REMOVED_HEADER);

    writeFile(adopter, "kept-aside.sh", read(adopter, listed));
    git(sr, adopter, "rm", "-q", "-f", "--", listed);
    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.equal(read(adopter, "kept-aside.sh"), "mine\n");
  });
});

describe("behind, never-shipped and unenumerated files (R7, R10)", () => {
  const MINE = "core/mine.sh";
  for (const policy of POLICIES) {
    test(`${policy}: an older shipped version is removed with the plain line`, () => {
      const adopter = adopterOf(policy, { [OLD]: "v1\n" });

      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.ok(!exists(adopter, OLD), "behind orphan still present");
      assert.ok(outLines(out).includes(removed(OLD)), why(out));
    });

    test(`${policy}: a committed never-shipped file is removed with the plain line`, () => {
      const adopter = adopterOf(policy, { [MINE]: "mine\n" });

      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.ok(!exists(adopter, MINE), "committed file still present");
      assert.ok(outLines(out).includes(removed(MINE)), why(out));
    });

    for (const [label, committed, state] of [
      ["a staged new", false, "staged"],
      ["a committed then edited", true, "uncommitted"],
    ] as const) {
      test(`${policy}: ${label} never-shipped file is kept and reported`, () => {
        const adopter = adopterOf(policy, committed ? { [MINE]: "first\n" } : {});
        diverge(adopter, MINE, "only copy\n", state);

        const out = runSync(sr, adopter);

        assert.equal(out.status, 0, why(out));
        assert.ok(exists(adopter, MINE), `never-shipped file deleted\n${why(out)}`);
        assert.equal(read(adopter, MINE), "only copy\n");
        assert.ok(outLines(out).includes(preserved(MINE)), why(out));
      });
    }

    test(`${policy}: untracked and 'git rm --cached' files are untouched and unmentioned`, () => {
      const adopter = adopterOf(policy);
      writeFile(adopter, "core/scratch.sh", "scratch\n");
      writeFile(adopter, OLD, "mine\n");
      git(sr, adopter, "rm", "-q", "--cached", "--", OLD);

      const out = runSync(sr, adopter);

      assert.equal(out.status, 0, why(out));
      assert.equal(read(adopter, "core/scratch.sh"), "scratch\n");
      assert.equal(read(adopter, OLD), "mine\n");
      assert.deepEqual([...naming(out, "scratch.sh"), ...naming(out, OLD)], [], why(out));
    });
  }

  test("a second sync after an uncommitted removal succeeds and removes nothing", () => {
    const adopter = adopterOf("strict");
    const first = runSync(sr, adopter);
    assert.equal(first.status, 0, why(first));
    assert.ok(!exists(adopter, OLD), "first sync did not remove");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.ok(!out.stdout.includes("Removed ("), why(out));
  });
});

describe("shallow clone and --preserve-history", () => {
  test("an edit of a file whose history a shallow clone hides is never deleted silently", () => {
    const source = removingUpstream();
    const adopter = cloneShallow(sr, source);
    commitFiles(sr, adopter, "adopter", {
      [OLD]: "v2\n",
      "crewrig.config.toml": `canonical_repo = "${tomlPath(source)}"\n`,
      ".crewrig/core-paths.txt": "core\tstrict\n",
    });
    writeFile(adopter, OLD, "mine\n");

    const out = runSync(sr, adopter);

    // Fixture guard: neither the shipped versions nor the deletion are in the fetched history.
    assert.equal(git(sr, adopter, "rev-parse", "--is-shallow-repository").trim(), "true");
    assert.equal(git(sr, adopter, "rev-list", "--count", "FETCH_HEAD").trim(), "1");
    assert.equal(git(sr, adopter, "log", "--format=%H", "FETCH_HEAD", "--", OLD), "");
    assert.ok(exists(adopter, OLD), `uncommitted edit deleted\n${why(out)}`);
    assert.equal(read(adopter, OLD), "mine\n");
    const reported =
      out.status === 0
        ? outLines(out).includes(preserved(OLD))
        : errorBlock(out.stderr, REMOVED_HEADER).includes(OLD);
    assert.ok(reported, why(out));
  });

  test("--preserve-history: a refusal creates no commit", () => {
    const adopter = adopterOf("strict");
    writeFile(adopter, OLD, "mine\n");
    const head = headOf(sr, adopter);

    const out = runSync(sr, adopter, { args: ["--preserve-history"] });

    assert.equal(out.status, 1, why(out));
    assert.equal(headOf(sr, adopter), head, "a commit was created");
    assert.equal(read(adopter, OLD), "mine\n");
  });

  test("--preserve-history: a preserved file is captured by the graft commit", () => {
    const adopter = adopterOf("strict");
    diverge(adopter, "core/new.sh", "only copy\n", "staged");
    const head = headOf(sr, adopter);

    const out = runSync(sr, adopter, { args: ["--preserve-history"] });

    assert.equal(out.status, 0, why(out));
    assert.notEqual(headOf(sr, adopter), head, "no graft commit");
    assert.equal(git(sr, adopter, "show", "HEAD:core/new.sh"), "only copy\n", why(out));
  });
});

describe("non-ASCII names are listed verbatim (NFC literals, spec 0064 R2, R7-R10)", () => {
  const CAFE = "core/caf\u00e9.sh";
  const NANDU = "core/\u00f1and\u00fa.sh";
  const ZOE = "core/z\u00f6e.sh";
  const files = { [CAFE]: "v1\n", [KEEP]: "k1\n" };

  test("an edited non-ASCII removed file is refused, and named readably", () => {
    const upstream = makeUpstream(sr, [files]);
    evolve(sr, upstream, { rm: [CAFE] });
    const adopter = makeAdopter(sr, { upstream, manifest: ["core\tstrict"], files });
    writeFile(adopter, CAFE, "mine\n");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 1, why(out));
    assert.deepEqual(errorBlock(out.stderr, REMOVED_HEADER), [CAFE], why(out));
  });

  test("behind, uncommitted and upstream-only non-ASCII names are removed, kept and restored", () => {
    const upstream = makeUpstream(sr, [files]);
    evolve(sr, upstream, { rm: [CAFE], add: { [ZOE]: "z\n" } });
    const adopter = makeAdopter(sr, { upstream, manifest: ["core\tstrict"], files });
    diverge(adopter, NANDU, "only copy\n", "staged");

    const out = runSync(sr, adopter);

    assert.equal(out.status, 0, why(out));
    assert.ok(!exists(adopter, CAFE), why(out));
    assert.ok(outLines(out).includes(removed(CAFE)), why(out));
    assert.equal(read(adopter, NANDU), "only copy\n");
    assert.ok(outLines(out).includes(preserved(NANDU)), why(out));
    assert.equal(read(adopter, ZOE), "z\n", why(out));
  });
});
