// #2431: `test-select-replay.ts --gap-globs [--write|--check]` over a mkdtemp git repository (gap-run.ts): the
// written proof and ledger, the fixed point once the YAML holds the recorded globs, and every way `--check` fails.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { globToRegExp } from "../lib/glob-engine.ts";
import { editPaths } from "../lib/test-select/gap-paths.ts";
import { spliceLedger } from "../lib/test-select/gap-run.ts";
import { recordedGlobs } from "../lib/test-select/gap-render.ts";
import { baseFiles, capEntry, git, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "test-select-replay.ts");
const PROOF = "docs/test-selection/glob-gap-proof.txt";
const DOC = "docs/test-selection.md";
const CAPS = "ci/capabilities/standalone.yml";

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

/** The quoted items of the paths list of capability `id` in the capability file text, in order. */
function itemsOf(yaml: string, id: string): string[] {
  const at = yaml.indexOf(`  - id: ${id}\n`);
  const next = yaml.indexOf("\n  - id: ", at + 1);
  return yaml
    .slice(at, next < 0 ? yaml.length : next)
    .split("\n")
    .filter((l) => /^ {6}- "/.test(l))
    .map((l) => l.trim().slice(3, -1));
}

/** Removes the item `glob` from the capability file, committed as an edit: its paths then lack a recorded glob. */
function dropItem(repo: string, glob: string): void {
  write(repo, CAPS, read(repo, CAPS).replace(`      - "${glob}"\n`, ""));
}

test("--write records every added path with its provenance, in the proof and in the ledger", () => {
  const repo = fixture();

  const r = run(repo, "--write");

  assert.equal(r.status, 0, r.err);
  const proof = read(repo, PROOF);
  assert.match(
    proof,
    /^## lin-a\n.*class A\nA scripts\/lib\/a\.ts \| code edge: entry scripts\/tests\/a\.test\.ts, chain scripts\/tests\/a\.test\.ts -> scripts\/lib\/a\.ts$/ms,
  );
  assert.match(proof, /^A scripts\/lib\/shared\.ts \| code edge: /m);
  assert.match(
    proof,
    /^## bare\nclosure \S+; paths (\d+) -> \1; class none$/m,
    "no entry: no gap, no added line",
  );
  assert.doesNotMatch(proof, /^## nopaths$/m, "no `paths:`: no section");
  assert.doesNotMatch(proof, /lib\/n\.ts/);
  for (const glob of [...recordedGlobs(proof).values()].flat())
    for (const f of ["scripts/lib/unrelated.ts", "docs/readme.md", "package.json"])
      assert.ok(!globToRegExp(glob).test(f), `${glob} is lossless: it does not match ${f}`);
  assert.ok(fs.existsSync(path.join(repo, "scripts/lib/unrelated.ts")), "the control file exists");
  const doc = read(repo, DOC);
  assert.match(doc, /^## Glob gap ledger$/m);
  assert.ok(
    doc.indexOf("## Glob gap ledger") < doc.indexOf("## R11(b) replay evidence"),
    "the ledger sits before R11(b)",
  );
  assert.ok(doc.endsWith("## R11(b) replay evidence\n\nrows\n"), "the R11(b) section is untouched");
});

test("--write adds each planned glob to its capability's paths after the paths it had, in plan order", () => {
  const repo = fixture();
  const original = itemsOf(read(repo, CAPS), "lin-a");

  run(repo, "--write");

  const after = itemsOf(read(repo, CAPS), "lin-a");
  const recorded = recordedGlobs(read(repo, PROOF)).get("lin-a") ?? [];
  assert.ok(recorded.length > 0, "lin-a has recorded globs");
  assert.deepEqual(after, [...original, ...recorded]);
});

test("generation is a fixed point: a rerun edits no file, records the same proof, and --check passes", () => {
  const repo = fixture();
  run(repo, "--write");
  const before = [read(repo, PROOF), read(repo, DOC), read(repo, CAPS)];

  const again = run(repo, "--write");
  const check = run(repo, "--check");

  assert.equal(again.status, 0, again.err);
  assert.deepEqual([read(repo, PROOF), read(repo, DOC), read(repo, CAPS)], before);
  assert.equal(check.status, 0, check.err);
});

test("--check fails when the proof is stale and when the ledger is stale", () => {
  const repo = fixture();
  run(repo, "--write");
  write(repo, PROOF, `${read(repo, PROOF)}A stray.ts | invented\n`);

  const staleProof = run(repo, "--check");
  run(repo, "--write");
  write(
    repo,
    DOC,
    read(repo, DOC).replace("## Glob gap ledger", "## Glob gap ledger\n\nedited by hand"),
  );
  const staleLedger = run(repo, "--check");

  assert.equal(staleProof.status, 1);
  assert.match(staleProof.err, /glob-gap-proof\.txt is stale/);
  assert.equal(staleLedger.status, 1);
  assert.match(staleLedger.err, /glob gap ledger is stale/);
});

test("--check fails when a recorded glob is missing from the paths of its capability", () => {
  const repo = fixture();
  run(repo, "--write");
  dropItem(repo, "scripts/lib/a.ts");

  const r = run(repo, "--check");

  assert.equal(r.status, 1);
  assert.match(
    r.err,
    /recorded path\(s\) are not in the pull-request paths of their capability, e\.g\. lin-a scripts\/lib\/a\.ts/,
  );
});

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

test("editPaths adds after the last item, keeps the list's comments in place, and removes by value with or without quotes", () => {
  const text = [
    "  - id: cap",
    "    trigger:",
    "      - on: pull-request",
    "        branches: [main]",
    "    paths:",
    '      - "a.ts"',
    "      # the second group",
    "      - b.ts",
    '      - "c.ts"',
    "    portability: portable",
    "  - id: other",
    "    paths:",
    '      - "z.ts"',
  ].join("\n");

  const out = editPaths(text, "cap", { add: ["d/**"], remove: ["b.ts", "a.ts"] });

  assert.equal(
    out,
    [
      "  - id: cap",
      "    trigger:",
      "      - on: pull-request",
      "        branches: [main]",
      "    paths:",
      "      # the second group",
      '      - "c.ts"',
      '      - "d/**"',
      "    portability: portable",
      "  - id: other",
      "    paths:",
      '      - "z.ts"',
    ].join("\n"),
  );
});

test("--check stays green when an unrelated tracked file appears, also under the directory of a recorded read", () => {
  const repo = fixture();
  write(repo, CAPS, read(repo, CAPS).replaceAll("reads: []", 'reads: ["config/a.json"]'));
  fs.mkdirSync(path.join(repo, "config"));
  write(repo, "config/a.json", "{}\n");
  assert.equal(run(repo, "--write").status, 0);
  assert.match(read(repo, PROOF), /^R config\/a\.json \| /m, "config/a.json is a recorded read");

  write(repo, "config/b.json", "{}\n");
  write(repo, "docs/unrelated.md", "unrelated\n");
  const r = run(repo, "--check");

  assert.equal(r.status, 0, r.err);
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

test("--check fails when the closure of a capability changes: its fingerprint moves and its proof is stale", () => {
  const repo = fixture();
  assert.equal(run(repo, "--write").status, 0);
  write(repo, "scripts/lib/new.ts", "export const z = 1;\n");
  write(repo, "scripts/tests/a.test.ts", 'import "../lib/a.ts";\nimport "../lib/new.ts";\n');

  const r = run(repo, "--check");

  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /glob-gap-proof\.txt is stale/);
});

test("--check ignores a comment inserted above a wildcard literal, and goes stale when the literal changes", () => {
  const repo = fixture();
  const wild = ["hooks", "*.ts"].join("/");
  const body = `import "../lib/a.ts";\nconst g = "${wild}";\n`;
  fs.mkdirSync(path.join(repo, "hooks"));
  write(repo, "hooks/h.ts", "export {};\n");
  write(repo, "scripts/tests/a.test.ts", body);
  assert.equal(run(repo, "--write").status, 0);
  assert.match(
    read(repo, PROOF),
    /^W hooks\/\*\.ts \| pattern read, scripts\/tests\/a\.test\.ts; 1 literal\(s\)$/m,
  );

  write(repo, "scripts/tests/a.test.ts", `// a comment above the literal\n${body}`);
  assert.equal(run(repo, "--check").status, 0, "a line shift alone changes no record line");

  write(repo, "scripts/tests/a.test.ts", body.replace(wild, ["hooks", "*.js"].join("/")));
  const r = run(repo, "--check");
  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /glob-gap-proof\.txt is stale/);
});

test("--check fails, and names the capability, when a path is added outside the record", () => {
  const repo = fixture();
  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  const at = yaml.indexOf("  - id: lin-a\n");
  const eol = yaml.indexOf("\n", yaml.indexOf('      - "', at));
  write(repo, CAPS, `${yaml.slice(0, eol + 1)}      - "scripts/lib/zz.ts"\n${yaml.slice(eol + 1)}`);

  const r = run(repo, "--check");

  assert.equal(r.status, 1, r.err);
  assert.match(r.err, /lin-a has \d+ pull-request paths, the record says \d+/);
});

test("editPaths edits a pull-request trigger's own paths, not the capability's, and reports what it cannot edit", () => {
  const text = [
    "  - id: cap",
    "    trigger:",
    "      - on: pull-request",
    "        branches: [main]",
    "        paths:",
    '          - "own.ts"',
    "      - on: push",
    "        branches: [main]",
    "    paths:",
    '      - "cap.ts"',
    "    portability: portable",
  ].join("\n");

  assert.equal(
    editPaths(text, "cap", { add: ["n.ts"], remove: [] }),
    text.replace('          - "own.ts"\n', '          - "own.ts"\n          - "n.ts"\n'),
  );
  assert.equal(editPaths(text, "absent", { add: ["n.ts"], remove: [] }), undefined);
  const bare =
    "  - id: bare\n    trigger:\n      - on: pull-request\n        branches: [main]\n    command:\n      - task ci:bare\n";
  assert.throws(
    () => editPaths(bare, "bare", { add: ["n.ts"], remove: [] }),
    /bare: no pull-request paths/,
  );
});

/** `bulk` imports one file from each of 51 top-level directories: its lossless collapse has 51 lines, so it is class B. */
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

test("--write puts the class B globs of a unit above 50 lossless lines into its paths; --check stays green when an unrelated file appears under one", () => {
  const repo = bulkFixture();
  const original = itemsOf(read(repo, CAPS), "bulk");

  assert.equal(run(repo, "--write").status, 0);

  const proof = read(repo, PROOF);
  assert.match(proof, /^## bulk\nclosure \S+; paths \d+ -> \d+; class B$/m);
  assert.match(
    proof,
    /^B \S+ \| class B, 75% directory cover; code edge: entry scripts\/tests\/bulk\.test\.ts, chain /m,
  );
  const globs = recordedGlobs(proof).get("bulk") ?? [];
  assert.ok(globs.length > 0, "bulk has recorded class B globs");
  assert.deepEqual(itemsOf(read(repo, CAPS), "bulk"), [...original, ...globs]);

  write(repo, "d3/z.ts", "export {};\n");
  write(repo, "docs/unrelated.md", "unrelated\n");
  const r = run(repo, "--check");

  assert.equal(r.status, 0, r.err);
});

test("the proof holds no tracked-file count: an unrelated file leaves it byte-identical after --write", () => {
  const repo = bulkFixture();
  assert.equal(run(repo, "--write").status, 0);
  const before = read(repo, PROOF);
  assert.doesNotMatch(
    before,
    /\b\d+ gap files?\b|^## Pending/im,
    "no gap-file count, no pending section",
  );

  write(repo, "d3/z.ts", "export {};\n");
  write(repo, "docs/unrelated.md", "unrelated\n");
  assert.equal(run(repo, "--write").status, 0);

  assert.equal(
    read(repo, PROOF),
    before,
    "the record is a function of the closure and the declarations",
  );
});
