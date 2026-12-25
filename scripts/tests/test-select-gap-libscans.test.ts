// Spec 0325 R15 (b), (c), conditions c2-b and c3-b, #2453: an enumerator in a library a suite imports is accounted for by a
// directive, an exemption, or a hand `patternScans` entry that names the library as its source, and by nothing else; and a
// hand entry still adds its class S path and still accepts a wildcard `select.reads` glob (#2473). The CLI runs on mkdtemp repositories. The hand entry is read from PATTERN_SCANS at
// run time and its glob is never written here (a rooted wildcard literal of this file would be a class W read, gap-wild.ts).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

import { globToRegExp } from "../lib/glob-engine.ts";
import { createEdgeContext } from "../lib/test-select/gap-classes.ts";
import { PATTERN_SCANS, planGapGlobs, type CapInput } from "../lib/test-select/gap-globs.ts";
import { baseFiles, capEntry, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "test-select-replay.ts");
const CAPS = "ci/capabilities/standalone.yml";
const TABLES = "docs/test-selection/gap-declarations.json";
const LIB = "scripts/lib/reader.ts";
const SUITE = "scripts/tests/a.test.ts";
// The glob is joined here: a rooted wildcard literal of this file would be a class W read (gap-wild.ts).
const GUIDE = ["docs", "guide", "**"].join("/");
const READER =
  'import { execFileSync } from "node:child_process";\nexport const list = () => execFileSync("git", ["ls-files", "--", "docs/guide"]);\n';

function run(repo: string, ...args: string[]): { status: number | null; err: string } {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, "--gap-globs", ...args],
    { encoding: "utf8", env: { ...plainEnv(), REPO_DIR: repo } },
  );
  return { status: r.status, err: r.stderr };
}

/** A fixture whose suite of `lin-a` imports the library `scripts/lib/reader.ts`. */
function fixture(extra: Record<string, string> = {}, reader = READER): string {
  return makeRepo({
    ...baseFiles(),
    "docs/test-selection.md": "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    "docs/test-selection/edge-overrides.txt": "# none\n",
    [SUITE]: 'import "../lib/a.ts";\nimport "../lib/reader.ts";\n',
    [LIB]: reader,
    ...extra,
  });
}

test("c2-b: an enumerator in an imported library with no directive and no exemption is an undeclared-scan", () => {
  const repo = fixture();

  for (const mode of [[], ["--write"], ["--check"]]) {
    const r = run(repo, ...mode);
    assert.equal(r.status, 1, r.err);
    assert.match(
      r.err,
      /scripts\/lib\/reader\.ts:2: undeclared-scan: ls-files in code; capabilities lin-a; pathspec docs\/guide;/,
    );
    assert.match(r.err, /\/\/ test-select: scans/);
  }
});

test("c2-b: the finding clears with a directive in the library, an exemption of it, or a hand entry that names it as its source", () => {
  const withDirective = fixture(
    {},
    `// test-select: scans ${["docs", "guide", "**"].join("/")}\n${READER}`,
  );
  const exempt = {
    [TABLES]: JSON.stringify({
      patternScanExemptions: { [LIB]: { kind: "tooling", reason: "a reader" } },
    }),
  };

  const handEntry = {
    [TABLES]: JSON.stringify({
      patternScans: { "lin-a": [{ glob: GUIDE, suite: SUITE, source: `${LIB}:2` }] },
    }),
  };

  const byDirective = run(withDirective);
  const byExemption = run(fixture(exempt));
  const byHand = run(fixture(handEntry), "--write");

  assert.equal(byDirective.status, 0, byDirective.err);
  assert.equal(byExemption.status, 0, byExemption.err);
  assert.equal(byHand.status, 0, byHand.err);
});

test("c3-b: a hand entry whose source names another file leaves the library enumerator undeclared", () => {
  const elsewhere = {
    [TABLES]: JSON.stringify({
      patternScans: {
        "lin-a": [{ glob: GUIDE, suite: SUITE, source: "scripts/lib/other.ts:2" }],
      },
    }),
  };

  const r = run(fixture(elsewhere), "--write");

  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /scripts\/lib\/reader\.ts:2: undeclared-scan: ls-files in code/);
  assert.match(r.err, /patternScans entry that names it as its source/);
});

/** The first hand entry of the planner's own table: its capability, its glob, and a tracked file the glob matches. */
function handEntry(): { id: string; glob: string; file: string } {
  for (const [id, list] of Object.entries(PATTERN_SCANS)) {
    const glob = list[0]?.glob;
    if (glob === undefined) continue;
    const re = globToRegExp(glob);
    const file = [
      glob.replaceAll("**", "x/y").replaceAll("*", "z"),
      `${glob.replaceAll("**", "x").replaceAll("*", "z")}.md`,
    ].find((f) => re.test(f));
    if (file !== undefined) return { id, glob, file };
  }
  throw new Error("PATTERN_SCANS holds no entry");
}

function planOf(hand: { id: string; file: string }, reads: string[]) {
  const suite = "scripts/tests/hand.test.ts";
  const text: Record<string, string> = { [suite]: "export {};\n", [hand.file]: "x\n" };
  const files = Object.keys(text);
  const cap: CapInput = { id: hand.id, paths: [suite], marked: [], reads, entries: [suite] };
  const plan = planGapGlobs({
    files,
    ctx: createEdgeContext(files, (f) => text[f], []),
    caps: [cap],
  });
  return { cap: plan.caps[0], wildcardReads: plan.wildcardReads };
}

test("#2473: a hand patternScans entry still adds its class S path by file coverage", () => {
  const hand = handEntry();

  const { cap } = planOf(hand, []);

  const added = (cap?.added ?? []).filter((a) => a.cls === "S" && a.glob === hand.glob);
  assert.equal(added.length, 1, JSON.stringify(cap?.added));
  assert.match(added[0]?.provenance ?? "", /^class S, suite scan: /);
});

test("#2473: a hand patternScans entry is the declaration of a wildcard select.reads glob", () => {
  const hand = handEntry();

  const declared = planOf(hand, [hand.glob]);
  const undeclared = planOf({ ...hand, id: "no-such-hand-entry" }, [hand.glob]);

  assert.deepEqual(declared.wildcardReads, []);
  assert.deepEqual(undeclared.wildcardReads, [{ id: "no-such-hand-entry", glob: hand.glob }]);
});
