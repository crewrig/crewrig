// Spec 0325 R16, #2477, acceptance (i) to (v): `test-select-replay.ts --gap-globs --check` over mkdtemp git repositories
// (CLI, REPO_DIR) fails while `pendingWildcardReads` holds a pair and on a stale `wholeTreeReads` entry, and passes on a
// valid one; a walk asserted on a hard-coded count keeps its glob in the paths; on the real tree every narrowed row of the
// audit cites file:line, and the closure files that check-test-select does not select are exactly two named hooks under
// `extensions/` (spec 0325 R21 (e)). The globs of the fixtures are built from parts, never as a rooted wildcard literal of
// this file (gap-wild.ts reads those as class W).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { pathListOf } from "../lib/test-select/gap-paths.ts";
import { closuresOf } from "../lib/test-select/gap-run.ts";
import { globToRegExp } from "../lib/glob-engine.ts";
import { checkWholeTreeReads, parseWholeTreeReads } from "../lib/test-select/gap-whole.ts";
import { baseFiles, capEntry, makeRepo, plainEnv, reference } from "./lib/test-select-fixtures.ts";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "test-select-replay.ts");
// Fixture paths are joined so the uncovered-read warning of check-test-select does not take them for checkout reads.
const DOC = ["docs", "test-selection.md"].join("/");
const OVERRIDES = ["docs", "test-selection", "edge-overrides.txt"].join("/");
const TABLES = ["docs", "test-selection", "gap-declarations.json"].join("/");
const CAPS = "ci/capabilities/standalone.yml";
const DATA = ["data", "**"].join("/");
const SEL = "{mode: shadow, reads: []}";

function run(repo: string, ...args: string[]): { status: number | null; err: string } {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, "--gap-globs", ...args],
    { encoding: "utf8", env: { ...plainEnv(), REPO_DIR: repo } },
  );
  return { status: r.status, err: r.stderr };
}

/** A fixture with the data tree `data/` and the capabilities `lin-a`, `lin-b` (paths given) and `lin-c`. */
function fixture(decls: object, aPaths: string[] = [], bPaths: string[] = []): string {
  const base = baseFiles();
  return makeRepo({
    ...base,
    [CAPS]: reference(
      capEntry("lin-a", ["scripts/tests/a.test.ts", ...aPaths], SEL),
      capEntry("lin-b", ["scripts/tests/b.test.ts", ...bPaths], SEL),
      capEntry("lin-c", ["scripts/tests/c.test.ts"]),
    ),
    "data/x.md": "x\n",
    "data/y.md": "y\n",
    [DOC]: "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    [OVERRIDES]: "# none\n",
    [TABLES]: JSON.stringify(decls),
  });
}
const findings = (err: string, kind: string): string[] =>
  err.split("\n").filter((l) => l.includes(`: ${kind}: `));
/** --write, then --check: the check findings of `kind`. */
function checked(
  repo: string,
  kind: string,
): { status: number | null; hits: string[]; err: string } {
  const w = run(repo, "--write");
  assert.equal(w.status, 0, w.err);
  const c = run(repo, "--check");
  return { status: c.status, hits: findings(c.err, kind), err: c.err };
}
const whole = (entries: Record<string, object>): object => ({
  wholeTreeReads: { "lin-a": entries },
});

test("(i) a pendingWildcardReads pair fails --check, naming the capability and the glob; an absent key passes", () => {
  const pending = checked(
    fixture({ pendingWildcardReads: { "lin-a": [DATA] } }),
    "pending-wildcard-read",
  );
  const absent = checked(fixture({}), "pending-wildcard-read");

  assert.equal(pending.status, 1);
  assert.equal(pending.hits.length, 1, pending.err);
  assert.match(pending.hits[0] ?? "", /capability lin-a: glob data\/\*\*/);
  assert.equal(absent.status, 0, absent.err);
});

test("(ii) a whole-tree read whose glob is still in the paths is stale", () => {
  const r = checked(
    fixture(whole({ [DATA]: { kind: "fixture-copy", reason: "copies the tree" } }), [DATA]),
    "stale-whole-tree-read",
  );

  assert.equal(r.status, 1);
  assert.match(
    r.hits.join("\n"),
    /lin-a: glob data\/\*\*: the glob is still in the capability's paths/,
  );
});

test("(ii) an unknown kind and an empty reason are stale", () => {
  const kind = checked(
    fixture(whole({ [DATA]: { kind: "copy", reason: "copies" } })),
    "stale-whole-tree-read",
  );
  const reason = checked(
    fixture(whole({ [DATA]: { kind: "fixture-copy", reason: " " } })),
    "stale-whole-tree-read",
  );

  assert.equal(kind.status, 1);
  assert.match(kind.hits.join("\n"), /unknown kind copy/);
  assert.equal(reason.status, 1);
  assert.match(reason.hits.join("\n"), /the reason is empty/);
});

test("(ii) a covered-by entry whose named capability misses a file of the tree is stale; one that selects them all passes", () => {
  const entry = {
    [DATA]: { kind: "covered-by", coveredBy: "lin-b", reason: "lin-b runs the same reader" },
  };
  const partial = checked(fixture(whole(entry), [], ["data/x.md"]), "stale-whole-tree-read");
  const full = checked(fixture(whole(entry), [], [DATA]), "stale-whole-tree-read");
  const unknown = checked(
    fixture(whole({ [DATA]: { kind: "covered-by", coveredBy: "nobody", reason: "r" } })),
    "stale-whole-tree-read",
  );

  assert.equal(partial.status, 1);
  assert.match(
    partial.hits.join("\n"),
    /lin-b does not select every tracked file of the glob \(1 missed, e\.g\. data\/y\.md\)/,
  );
  assert.equal(full.status, 0, full.err);
  assert.equal(unknown.status, 1);
  assert.match(unknown.hits.join("\n"), /covered-by names no capability with paths \(nobody\)/);
});

test("(iii) a valid fixture-copy entry passes and is listed in the generated ledger table", () => {
  const repo = fixture(
    whole({ [DATA]: { kind: "fixture-copy", reason: "copies the tree into a sandbox" } }),
  );

  const r = checked(repo, "stale-whole-tree-read");
  const doc = fs.readFileSync(path.join(repo, DOC), "utf8");

  assert.equal(r.status, 0, r.err);
  assert.match(doc, /### Whole-tree reads/);
  assert.match(
    doc,
    /\| `lin-a` \| `data\/\*\*` \| fixture-copy \| copies the tree into a sandbox \|  \|/,
  );
});

test("(iv) a suite that compares the tree with a hard-coded count keeps its glob in the paths (route (ii)) and --check passes", () => {
  // The walk is declared in select.reads and the glob stays in the hand paths: file coverage gives no wildcard finding.
  const counting =
    'import fs from "node:fs";\nimport assert from "node:assert/strict";\n' +
    'assert.equal(fs.readdirSync("data").length, 2);\n';
  const base = baseFiles();
  const repo = makeRepo({
    ...base,
    [CAPS]: reference(
      capEntry("lin-a", ["scripts/tests/a.test.ts", DATA], `{mode: shadow, reads: ["${DATA}"]}`),
    ),
    "scripts/tests/a.test.ts": counting,
    "data/x.md": "x\n",
    "data/y.md": "y\n",
    [DOC]: "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    [OVERRIDES]: "# none\n",
  });

  const w = run(repo, "--write");
  const c = run(repo, "--check");

  assert.equal(w.status, 0, w.err);
  assert.equal(c.status, 0, c.err);
  assert.match(fs.readFileSync(path.join(repo, CAPS), "utf8"), /- "data\/\*\*"/);
  // Recorded as fixture-copy instead, the glob would have to leave the paths: the check refuses it while it stays.
  const refused = checkWholeTreeReads({
    reads: parseWholeTreeReads(
      whole({ [DATA]: { kind: "fixture-copy", reason: "counts the tree" } }),
    ),
    pending: [],
    paths: new Map([["lin-a", ["scripts/tests/a.test.ts", DATA]]]),
    files: ["data/x.md", "data/y.md"],
  });
  assert.equal(refused.length, 1);
  assert.equal(refused[0]?.kind, "stale-whole-tree-read");
});

test("(v) on the real tree, every row of the narrowed-reads audit cites file:line", () => {
  const doc = fs.readFileSync(path.join(ROOT, "docs", "test-selection.md"), "utf8");
  const at = doc.indexOf("\n## Narrowed reads (#2477)\n");
  assert.ok(at >= 0, "docs/test-selection.md has the narrowed-reads audit");
  const section = doc.slice(at + 1, doc.indexOf("\n## ", at + 1));
  const rows = section.split("\n").filter((l) => l.startsWith("| `"));

  assert.ok(rows.length > 0, "the audit has rows");
  for (const row of rows) assert.match(row, /[\w./-]+\.(ts|js|mjs|sh|py|yml):\d+/, row);
});

// The two exceptions to spec 0325 R21 (e): the hook loggers under `extensions/` are not selected by check-test-select. The
// `extension` class of ci/ci-budget.yml is at its maximum, which R21 (e) does not raise, so the glob that would select them is
// not added to the paths. The list is exact and sorted: a third unselected file fails the test, and so does a name that is no
// longer an unselected closure file.
const UNSELECTED_EXCEPTIONS = [
  "extensions/core/hello-world/hooks/prompt-logger.ts",
  "extensions/core/hello-world/hooks/shell-logger.ts",
];

// Spec 0325 R21 (e): a change to any closure file of any capability selects check-test-select, so the check that reads the
// closures runs whenever they move. The paths are read as the pull-request list of the capability.
test("(real tree) the closure files that check-test-select does not select are exactly the two named exceptions (spec 0325 R21 (e))", () => {
  const text = fs.readFileSync(
    path.join(ROOT, "ci", "capabilities", "governance-former-gate.yml"),
    "utf8",
  );
  const list = pathListOf(text, "check-test-select");
  assert.ok(
    list !== undefined && list.items.length > 0,
    "check-test-select has pull-request paths",
  );
  const selectors = list.items.map((it) => globToRegExp(it.glob));
  const unselected = new Set<string>();
  for (const [, files] of closuresOf(ROOT))
    for (const f of files) if (!selectors.some((re) => re.test(f))) unselected.add(f);
  const found = [...unselected].sort();
  assert.deepEqual(
    found,
    UNSELECTED_EXCEPTIONS,
    `closure files that check-test-select leaves out: ${found.join(", ") || "none"} (the named exceptions: ${UNSELECTED_EXCEPTIONS.join(", ")}); add the file to the paths, or take a decision on spec 0325 R21 (e)`,
  );
});
