// #2431 PR 1: `test-select-replay.ts --gap-globs [--write|--check]` over a mkdtemp git repository (gap-run.ts): the
// written proof and ledger, the fixed point once the YAML holds the recorded globs, and every way `--check` fails.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { globToRegExp } from "../lib/glob-engine.ts";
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

/** Writes the proof, then adds each recorded glob to its capability's `paths:` as the generated YAML would. */
function applyRecorded(repo: string): void {
  let yaml = read(repo, CAPS);
  for (const [id, globs] of recordedGlobs(read(repo, PROOF))) {
    const at = yaml.indexOf(`  - id: ${id}\n`);
    const pathsAt = yaml.indexOf("    paths:\n", at) + "    paths:\n".length;
    yaml =
      yaml.slice(0, pathsAt) + globs.map((g) => `      - "${g}"\n`).join("") + yaml.slice(pathsAt);
  }
  write(repo, CAPS, yaml);
}

test("--write records every added path with its provenance, in the proof and in the ledger", () => {
  const repo = fixture();

  const r = run(repo, "--write");

  assert.equal(r.status, 0, r.err);
  const proof = read(repo, PROOF);
  assert.match(
    proof,
    /^## lin-a\n.*class A\nA scripts\/lib\/a\.ts \| code edge: entry scripts\/tests\/a\.test\.ts, chain scripts\/tests\/a\.test\.ts -> scripts\/lib\/a\.ts; 1 gap file\(s\)$/ms,
  );
  assert.match(proof, /^A scripts\/lib\/shared\.ts \| code edge: /m);
  assert.doesNotMatch(
    proof,
    /^## (bare|nopaths)$/m,
    "no entry, or no `paths:`: no gap, no listing",
  );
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

test("generation is a fixed point: once the YAML holds the recorded globs a rerun records the same proof and --check passes", () => {
  const repo = fixture();
  run(repo, "--write");
  applyRecorded(repo);
  const before = [read(repo, PROOF), read(repo, DOC)];

  const again = run(repo, "--write");
  const check = run(repo, "--check");

  assert.equal(again.status, 0, again.err);
  assert.deepEqual([read(repo, PROOF), read(repo, DOC)], before);
  assert.equal(check.status, 0, check.err);
});

test("--check fails when the proof is stale and when the ledger is stale", () => {
  const repo = fixture();
  run(repo, "--write");
  applyRecorded(repo);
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

  assert.equal(first, "# T\n\n## Glob gap ledger\n\nv1\n## R11(b) replay evidence\n\nrows\n");
  assert.equal(second, first.replace("v1", "v2"));
  assert.throws(
    () => spliceLedger("# T\n", "## Glob gap ledger\n"),
    /no "## R11\(b\) replay evidence" heading/,
  );
});
