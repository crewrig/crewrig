// #2431, spec 0325 R21: `test-select-replay.ts --gap-globs` over a mkdtemp git repository (gap-run.ts). The generated paths are
// the `# gap` marks of the capability files: `--write` adds and removes them, `--replan` makes them equal to the full plan,
// `--check` fails on the findings of a unit and prints the notice of a unit that differs, `--explain` prints each path.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { spliceLedger } from "../lib/test-select/gap-run.ts";
import {
  baseFiles,
  capEntry,
  git,
  inBlock,
  makeRepo,
  plainEnv,
} from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "test-select-replay.ts");
const PROOF = "docs/test-selection/glob-gap-proof.txt";
const DOC = "docs/test-selection.md";
const CAPS = "ci/capabilities/standalone.yml";
const LIN_A_HAND = '      - "scripts/tests/a.test.ts"\n';

/** `lin-a`, `lin-b`, `lin-c` and `windows-a` have gaps (their libs); `bare` has no entry; `nopaths` has no `paths:`. */
function fixture(): string {
  const base = baseFiles();
  return makeRepo({
    ...base,
    "taskfiles/ci/gate.yml": `${base["taskfiles/ci/gate.yml"]}  nopaths:\n    cmds:\n      - node scripts/tests/n.test.ts\n`,
    [CAPS]: `${base[CAPS]}${capEntry("nopaths", [])}`,
    "scripts/tests/n.test.ts": 'import "../lib/n.ts";\n',
    "scripts/lib/n.ts": "export const n = 1;\n",
    "docs/test-selection.md": "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    "docs/test-selection/edge-overrides.txt": "# none\n",
  });
}

function run(repo: string, ...args: string[]): { status: number | null; err: string; out: string } {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, "--gap-globs", ...args],
    {
      encoding: "utf8",
      env: { ...plainEnv(), REPO_DIR: repo },
    },
  );
  return { status: r.status, err: r.stderr, out: r.stdout };
}

const read = (repo: string, f: string): string => fs.readFileSync(path.join(repo, f), "utf8");
const write = (repo: string, f: string, text: string): void => {
  fs.writeFileSync(path.join(repo, f), text);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "edit"]);
};

/** The capability file text with `from` replaced by `to` once, committed as an edit (a hand or a conflict edit). */
function edit(repo: string, from: string, to: string): void {
  const text = read(repo, CAPS);
  assert.equal(text.split(from).length, 2, `one occurrence of ${JSON.stringify(from)}`);
  write(repo, CAPS, text.replace(from, to));
}

/** The items of the paths list of capability `id` in the capability file text, in order, without dash, quotes or mark. */
function itemsOf(yaml: string, id: string): string[] {
  const at = yaml.indexOf(`  - id: ${id}\n`);
  const next = yaml.indexOf("\n  - id: ", at + 1);
  return yaml
    .slice(at, next < 0 ? yaml.length : next)
    .split("\n")
    .filter((l) => /^ {6}- "/.test(l))
    .map((l) => /^ {6}- "([^"]+)"/.exec(l)?.[1] ?? "");
}

/** The generated paths of capability `id`: the items of its list that carry the `# gap` mark, in order. */
function markedOf(yaml: string, id: string): string[] {
  const at = yaml.indexOf(`  - id: ${id}\n`);
  const next = yaml.indexOf("\n  - id: ", at + 1);
  return yaml
    .slice(at, next < 0 ? yaml.length : next)
    .split("\n")
    .filter((l) => /^ {6}- "[^"]+" # gap$/.test(l))
    .map((l) => /^ {6}- "([^"]+)"/.exec(l)?.[1] ?? "");
}

/** The hand paths of capability `id`: the items without the mark. */
function handOf(yaml: string, id: string): string[] {
  const marked = new Set(markedOf(yaml, id));
  return itemsOf(yaml, id).filter((g) => !marked.has(g));
}

test("--check fails on an override that no call window meets (a stale override)", () => {
  const repo = fixture();
  write(
    repo,
    "docs/test-selection/edge-overrides.txt",
    "scripts/tests/a.test.ts -> scripts/lib/a.ts # never met\n",
  );

  const r = run(repo, "--write");

  assert.equal(r.status, 1);
  assert.match(r.err, /edge-overrides\.txt:1: .* meets no call window/);
  assert.ok(!fs.existsSync(path.join(repo, PROOF)), "nothing is written when an override is stale");
});

test("spliceLedger replaces an existing ledger, inserts a first one before R11(b), and refuses a page without R11(b)", () => {
  const page = "# T\n\n## R11(b) replay evidence\n\nrows\n";

  const first = spliceLedger(page, "## Glob gap ledger\n\nv1\n");
  const second = spliceLedger(first, "## Glob gap ledger\n\nv2\n");

  assert.equal(first, "# T\n\n## Glob gap ledger\n\nv1\n\n## R11(b) replay evidence\n\nrows\n");
  assert.equal(second, first.replace("v1", "v2"));
  assert.equal(spliceLedger(first, "## Glob gap ledger\n\nv1\n"), first, "a rerun changes nothing");
  assert.throws(
    () => spliceLedger("# T\n", "## Glob gap ledger\n"),
    /no "## R11\(b\) replay evidence" heading/,
  );
});

test("--write and --check refuse a wildcard select.reads glob that lists no file and declares no class S scan", () => {
  const repo = fixture();
  // The glob is joined at run time: a wildcard literal in this file would be a pattern read of the ci-parity job (gap-wild.ts).
  const glob = ["hooks", "*.ts"].join("/");
  fs.mkdirSync(path.join(repo, "hooks"));
  write(repo, "hooks/h.ts", "export {};\n");
  write(repo, CAPS, read(repo, CAPS).replace("reads: []", `reads: ["${glob}"]`));

  const w = run(repo, "--write");
  const c = run(repo, "--check");

  assert.equal(w.status, 1, w.err);
  assert.match(
    w.err,
    /lin-a: select\.reads hooks\/\*\.ts is a wildcard: list the files read, or declare a class S scan/,
  );
  assert.ok(!fs.existsSync(path.join(repo, PROOF)), "nothing is written while the finding stands");
  assert.equal(c.status, 1, c.err);
  assert.match(c.err, /lin-a: select\.reads hooks\/\*\.ts is a wildcard/);
});

test("--write marks each added path with # gap in its capability file, writes no proof, and regenerates the ledger", () => {
  const repo = fixture();

  const r = run(repo, "--write");

  assert.equal(r.status, 0, r.err);
  const yaml = read(repo, CAPS);
  assert.deepEqual(markedOf(yaml, "lin-a").sort(), ["scripts/lib/a.ts", "scripts/lib/shared.ts"]);
  assert.match(yaml, /^ {6}- "scripts\/lib\/a\.ts" # gap$/m);
  assert.deepEqual(markedOf(yaml, "bare"), [], "no gap, no mark");
  assert.deepEqual(markedOf(yaml, "nopaths"), [], "no `paths:`: no mark");
  assert.ok(!fs.existsSync(path.join(repo, PROOF)), "no proof file is written");
  assert.ok(
    !read(repo, CAPS).includes("scripts/lib/unrelated.ts"),
    "a file no closure reaches is not added",
  );
  const doc = read(repo, DOC);
  assert.match(doc, /^## Glob gap ledger$/m);
  assert.ok(
    doc.indexOf("## Glob gap ledger") < doc.indexOf("## R11(b) replay evidence"),
    "the ledger sits before R11(b)",
  );
  assert.ok(doc.endsWith("## R11(b) replay evidence\n\nrows\n"), "the R11(b) section is untouched");
});

test("--write adds the generated paths after the hand paths, and the hand paths keep their lines and order", () => {
  const repo = fixture();
  const before = itemsOf(read(repo, CAPS), "lin-a");

  run(repo, "--write");

  const yaml = read(repo, CAPS);
  assert.deepEqual(handOf(yaml, "lin-a"), before);
  assert.deepEqual(itemsOf(yaml, "lin-a").slice(0, before.length), before);
});

test("generation is a fixed point: a rerun edits no file, and --check passes", () => {
  const repo = fixture();
  run(repo, "--write");
  const before = [read(repo, DOC), read(repo, CAPS)];

  const again = run(repo, "--write");
  const check = run(repo, "--check");

  assert.equal(again.status, 0, again.err);
  assert.deepEqual([read(repo, DOC), read(repo, CAPS)], before);
  assert.equal(check.status, 0, check.err);
});

test("--check fails when the ledger is stale, and --write makes it green again", () => {
  const repo = fixture();
  run(repo, "--write");
  write(
    repo,
    DOC,
    "# Test selection\n\n## Glob gap ledger\n\nan old ledger\n\n## R11(b) replay evidence\n\nrows\n",
  );

  const stale = run(repo, "--check");
  assert.equal(stale.status, 1);
  assert.match(stale.err, /docs\/test-selection\.md: the glob gap ledger is stale/);

  assert.equal(run(repo, "--write").status, 0);
  assert.equal(run(repo, "--check").status, 0);
});

test("uncovered-path: a planned path missing from the paths fails --check; --write adds it with its mark, then --check is green", () => {
  const repo = fixture();
  run(repo, "--write");
  edit(repo, '      - "scripts/lib/a.ts" # gap\n', "");

  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.match(
    c.err,
    /standalone\.yml: uncovered-path: lin-a: class A scripts\/lib\/a\.ts is missing from the paths \(code edge: entry scripts\/tests\/a\.test\.ts/,
  );

  assert.equal(run(repo, "--write").status, 0);
  assert.match(read(repo, CAPS), /^ {6}- "scripts\/lib\/a\.ts" # gap$/m);
  assert.equal(run(repo, "--check").status, 0);
});

test("unneeded-path: a marked path that serves no need fails --check; --write removes it and keeps the hand paths", () => {
  const repo = fixture();
  run(repo, "--write");
  edit(repo, LIN_A_HAND, `${LIN_A_HAND}      - "docs/readme.md" # gap\n`);

  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.match(c.err, /unneeded-path: lin-a: docs\/readme\.md is marked # gap but serves no need/);

  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  assert.ok(!yaml.includes("docs/readme.md"), "the unneeded generated path is removed");
  assert.ok(yaml.includes(LIN_A_HAND), "the hand path keeps its line, unmarked");
  assert.equal(run(repo, "--check").status, 0);
});

test("a hand path is never marked, unmarked or removed: it is no finding, and --write and --replan leave it as it is", () => {
  const repo = fixture();
  run(repo, "--write");
  edit(repo, LIN_A_HAND, `${LIN_A_HAND}      - "docs/readme.md"\n`);

  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
  assert.doesNotMatch(c.err, /docs\/readme\.md/);

  assert.equal(run(repo, "--write").status, 0);
  assert.equal(run(repo, "--write", "--replan", "lin-a").status, 0);
  const yaml = read(repo, CAPS);
  assert.ok(yaml.includes('      - "docs/readme.md"\n'), "still a hand path, unmarked");
  assert.ok(!yaml.includes('"docs/readme.md" # gap'));
  assert.equal(run(repo, "--check").status, 0);
});

test("--check prints one notice on stdout for a unit whose generated paths differ from the full plan, and does not fail", () => {
  const repo = fixture();
  run(repo, "--write");
  edit(repo, LIN_A_HAND, `${LIN_A_HAND}      - "scripts/lib/**" # gap\n`);

  const c = run(repo, "--check");

  assert.equal(c.status, 0, c.err);
  assert.match(
    c.out,
    /test-select-replay --gap-globs: notice: 1 unit\(s\) have generated paths that differ from the full plan \(lin-a\); --write --replan makes them equal/,
  );
  assert.doesNotMatch(c.err, /lin-a/, "the notice is not a finding");
});

test("--write changes no file of a unit that has only the notice; --write --replan makes its generated paths equal to the full plan", () => {
  const repo = fixture();
  run(repo, "--write");
  edit(repo, LIN_A_HAND, `${LIN_A_HAND}      - "scripts/lib/**" # gap\n`);
  const before = read(repo, CAPS);

  assert.equal(run(repo, "--write").status, 0);
  assert.equal(read(repo, CAPS), before, "a unit with no finding is left as it is");

  assert.equal(run(repo, "--write", "--replan", "lin-a").status, 0);
  const yaml = read(repo, CAPS);
  assert.deepEqual(
    markedOf(yaml, "lin-a").sort(),
    ["scripts/lib/a.ts", "scripts/lib/shared.ts"],
    "the wide glob is narrowed",
  );
  assert.ok(yaml.includes(LIN_A_HAND), "the hand path stays");
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
  assert.doesNotMatch(c.out, /notice/);
});

test("--explain prints the class, the provenance and the mark of each path, and writes nothing", () => {
  const repo = fixture();
  run(repo, "--write");
  const before = [read(repo, CAPS), read(repo, DOC)];

  const r = run(repo, "--explain", "lin-a");

  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^## lin-a: 3 paths, 2 generated \(# gap\), 1 hand; class A$/m);
  assert.match(r.out, /^hand scripts\/tests\/a\.test\.ts$/m);
  assert.match(
    r.out,
    /^A scripts\/lib\/a\.ts \| code edge: entry scripts\/tests\/a\.test\.ts, chain scripts\/tests\/a\.test\.ts -> scripts\/lib\/a\.ts$/m,
  );
  assert.deepEqual([read(repo, CAPS), read(repo, DOC)], before, "explain writes nothing");
});

test("--explain names no unknown capability: exit 2, with the reason", () => {
  const repo = fixture();

  const r = run(repo, "--explain", "no-such-capability");

  assert.equal(r.status, 2);
  assert.match(r.err, /no-such-capability: no capability with pull-request paths/);
});

test("closure successor: a module that a closure file starts importing fails --check as uncovered-path; --write adds it with its mark", () => {
  const repo = fixture();
  run(repo, "--write");
  write(repo, "scripts/lib/new.ts", "export const n = 1;\n");
  write(
    repo,
    "scripts/lib/a.ts",
    'import "./shared.ts";\nimport "./new.ts";\nexport const a = 1;\n',
  );

  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.match(c.err, /uncovered-path: lin-a: class A scripts\/lib\/new\.ts is missing/);

  assert.equal(run(repo, "--write").status, 0);
  assert.deepEqual(markedOf(read(repo, CAPS), "lin-a").sort(), [
    "scripts/lib/a.ts",
    "scripts/lib/new.ts",
    "scripts/lib/shared.ts",
  ]);
  assert.equal(run(repo, "--check").status, 0);
});

function bulkFixture(): string {
  const base = baseFiles();
  const dirs = Array.from({ length: 51 }, (_, i) => `d${i}`);
  const files: Record<string, string> = {
    ...base,
    "taskfiles/ci/gate.yml": `${base["taskfiles/ci/gate.yml"]}  bulk:\n    cmds:\n      - node scripts/tests/bulk.test.ts\n`,
    [CAPS]: `${base[CAPS]}${capEntry("bulk", ["scripts/tests/bulk.test.ts"])}`,
    "scripts/tests/bulk.test.ts": dirs.map((d) => `import "../../${d}/x.ts";\n`).join(""),
    "docs/test-selection.md": "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    "docs/test-selection/edge-overrides.txt": "# none\n",
  };
  for (const d of dirs) files[`${d}/x.ts`] = "export {};\n";
  return makeRepo(files);
}

test("acceptance (ii): a unit above 50 lossless lines gets its class B globs marked; an unreached file under one changes no file on --write", () => {
  const repo = bulkFixture();
  const hand = itemsOf(read(repo, CAPS), "bulk");

  assert.equal(run(repo, "--write").status, 0);

  const yaml = read(repo, CAPS);
  const globs = markedOf(yaml, "bulk");
  assert.ok(globs.length > 0, "bulk has marked class B globs");
  assert.deepEqual(handOf(yaml, "bulk"), hand);
  const withBulk = [read(repo, CAPS), read(repo, DOC)];

  write(repo, "d3/z.ts", "export {};\n");
  write(repo, "docs/unrelated.md", "unrelated\n");
  assert.equal(run(repo, "--write").status, 0);
  assert.deepEqual([read(repo, CAPS), read(repo, DOC)], withBulk, "--write changes no file");
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
});

test("the ledger holds no tracked-file count: an unrelated file leaves the ledger byte-identical after --write", () => {
  const repo = bulkFixture();
  assert.equal(run(repo, "--write").status, 0);
  const before = read(repo, DOC);
  assert.doesNotMatch(
    before,
    /\b\d+ gap files?\b|^## Pending/im,
    "no gap-file count, no pending section",
  );

  write(repo, "d3/z.ts", "export {};\n");
  write(repo, "docs/unrelated.md", "unrelated\n");
  assert.equal(run(repo, "--write").status, 0);

  assert.equal(
    read(repo, DOC),
    before,
    "the ledger is a function of the closures and the declarations",
  );
});

// The two members of the shard group of SHARD_GROUPS (gap-units.ts): one task each, the same closure and the same lists.
const SHARD = ["crewrig-launcher-ts", "crewrig-launcher-ts-b"] as const;
const [FIRST, SECOND] = SHARD;
const SEL = "{mode: shadow, reads: []}";
const A_HAND = '      - "scripts/tests/a.test.ts"\n';
const A_MARK = '      - "scripts/lib/a.ts" # gap\n';

function shardFixture(): string {
  const base = baseFiles();
  const tasks = SHARD.map(
    (id) => `  ${id}:\n    cmds:\n      - node scripts/tests/a.test.ts\n`,
  ).join("");
  return makeRepo({
    ...base,
    "taskfiles/ci/gate.yml": `${base["taskfiles/ci/gate.yml"]}${tasks}`,
    [CAPS]: `${base[CAPS]}${SHARD.map((id) => capEntry(id, ["scripts/tests/a.test.ts"], SEL)).join("")}`,
    "docs/test-selection.md": "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    "docs/test-selection/edge-overrides.txt": "# none\n",
  });
}

/** Edits the list of one capability of the capability file, and commits the edit. */
const editIn = (repo: string, id: string, from: string, to: string): void =>
  write(repo, CAPS, inBlock(read(repo, CAPS), id, from, to));

test("shard group: a marked path that serves no need in the second member alone fails --check and names that member; --write leaves the two lists identical", () => {
  const repo = shardFixture();
  assert.equal(run(repo, "--write").status, 0);
  editIn(repo, SECOND, A_HAND, `${A_HAND}      - "no/such/file.ts" # gap\n`);

  const c = run(repo, "--check");
  assert.equal(c.status, 1, c.err);
  assert.match(
    c.err,
    /standalone\.yml: unneeded-path: crewrig-launcher-ts-b: no\/such\/file\.ts is marked # gap but serves no need/,
  );
  assert.match(
    run(repo, "--explain", SECOND).out,
    /generated no\/such\/file\.ts \| not in the full plan/,
  );

  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  assert.deepEqual(markedOf(yaml, SECOND), markedOf(yaml, FIRST));
  assert.ok(!yaml.includes("no/such/file.ts"));
  assert.equal(run(repo, "--check").status, 0);
});

test("shard group: a path the group needs that the second member misses fails --check as uncovered-path naming that member; --write gives identical lists, once each", () => {
  const repo = shardFixture();
  assert.equal(run(repo, "--write").status, 0);
  editIn(repo, SECOND, A_MARK, "");

  const c = run(repo, "--check");
  assert.equal(c.status, 1, c.err);
  assert.match(
    c.err,
    /standalone\.yml: uncovered-path: crewrig-launcher-ts-b: class A scripts\/lib\/a\.ts is missing from the paths/,
  );
  assert.doesNotMatch(c.err, /crewrig-launcher-ts: uncovered-path/, "the first member holds it");

  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  assert.deepEqual(markedOf(yaml, SECOND), markedOf(yaml, FIRST));
  assert.equal(markedOf(yaml, SECOND).filter((g) => g === "scripts/lib/a.ts").length, 1);
  assert.equal(run(repo, "--check").status, 0);
  assert.equal(run(repo, "--write").status, 0);
  assert.equal(read(repo, CAPS), yaml, "a second write edits nothing");
});

test("shard group: a generated path that serves a need and that the first member alone holds fails --check as uncovered-path for the second; --write adds it to both", () => {
  const repo = shardFixture();
  assert.equal(run(repo, "--write").status, 0);
  editIn(repo, FIRST, A_HAND, `${A_HAND}      - "scripts/lib/**" # gap\n`);

  const c = run(repo, "--check");
  assert.equal(c.status, 1, c.err);
  assert.match(
    c.err,
    /standalone\.yml: uncovered-path: crewrig-launcher-ts-b: class \? scripts\/lib\/\*\* is missing/,
  );
  assert.doesNotMatch(c.err, /crewrig-launcher-ts: uncovered-path/);

  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  assert.deepEqual(markedOf(yaml, SECOND), markedOf(yaml, FIRST));
  assert.ok(markedOf(yaml, SECOND).includes("scripts/lib/**"));
  assert.equal(run(repo, "--check").status, 0);
});

test("--write --replan <capability> succeeds while another unit has a path finding, and that unit keeps its finding", () => {
  const repo = fixture();
  assert.equal(run(repo, "--write").status, 0);
  editIn(repo, "lin-a", LIN_A_HAND, `${LIN_A_HAND}      - "scripts/lib/**" # gap\n`);
  editIn(
    repo,
    "lin-b",
    '      - "scripts/tests/b.test.ts"\n',
    '      - "scripts/tests/b.test.ts"\n      - "docs/readme.md" # gap\n',
  );

  const r = run(repo, "--write", "--replan", "lin-a");
  assert.equal(r.status, 0, r.err);
  assert.match(
    r.out,
    /uncovered paths 0; unneeded generated paths 1;/,
    "the summary counts the finding that the other unit keeps",
  );
  assert.deepEqual(markedOf(read(repo, CAPS), "lin-a").sort(), [
    "scripts/lib/a.ts",
    "scripts/lib/shared.ts",
  ]);
  assert.ok(read(repo, CAPS).includes('"docs/readme.md" # gap'), "the other unit is not edited");
  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.match(c.err, /unneeded-path: lin-b: docs\/readme\.md is marked # gap but serves no need/);
});
