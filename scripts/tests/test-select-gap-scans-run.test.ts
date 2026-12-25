// Spec 0325 R15, #2453, acceptance (i) to (iii) and (vi): `test-select-replay.ts --gap-globs [--write|--check]` over mkdtemp
// git repositories (CLI, REPO_DIR). The scans of the closure files become class S paths, an unaccounted enumerator and a
// stale table entry fail in every mode, and a fixture shaped like merge_group run 50385136465 fails the pull-request check
// before the directive and the cover and passes after. The directives of the fixtures are built from parts or live in
// fixture text, never as a rooted wildcard literal of this file (gap-wild.ts reads those as class W).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { baseFiles, capEntry, git, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "test-select-replay.ts");
const CAPS = "ci/capabilities/standalone.yml";
const PROOF = "docs/test-selection/glob-gap-proof.txt";
const TABLES = "docs/test-selection/gap-declarations.json";
const glob = (...parts: string[]): string => parts.join("/");
const DOCS = glob("docs", "**");
const SUITE = "scripts/tests/a.test.ts";

function run(repo: string, ...args: string[]): { status: number | null; err: string; out: string } {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, "--gap-globs", ...args],
    { encoding: "utf8", env: { ...plainEnv(), REPO_DIR: repo } },
  );
  return { status: r.status, err: r.stderr, out: r.stdout };
}

function fixture(extra: Record<string, string>): string {
  return makeRepo({
    ...baseFiles(),
    "docs/test-selection.md": "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    "docs/test-selection/edge-overrides.txt": "# none\n",
    ...extra,
  });
}
const read = (repo: string, f: string): string => fs.readFileSync(path.join(repo, f), "utf8");
const tables = (t: object): Record<string, string> => ({ [TABLES]: JSON.stringify(t) });
const findings = (err: string, kind: string): string[] =>
  err.split("\n").filter((l) => l.includes(`: ${kind}: `));

/** A suite that imports its lib and lists the tracked files through git, with an optional directive on top. */
const suite = (directive = ""): string =>
  `${directive}import "../lib/a.ts";\nimport { execFileSync } from "node:child_process";\nexport const files = execFileSync("git", ["ls-files", "--", "docs/guide"]);\n`;
const directive = (...globs: string[]): string => `// test-select: scans ${globs.join(", ")}\n`;

// --- (i) uncovered-scan, --write, second --check ---------------------------------------------------------

test("(i) a scans glob the paths miss fails --check, --write records class S, the next --check is green", () => {
  const repo = fixture({ [SUITE]: suite(directive(DOCS)) });

  const before = run(repo, "--check");
  const wrote = run(repo, "--write");
  const after = run(repo, "--check");

  assert.equal(before.status, 1);
  assert.deepEqual(findings(before.err, "uncovered-scan").length, 1);
  assert.match(
    before.err,
    new RegExp(`${SUITE}: uncovered-scan: capability lin-a: its paths do not match docs/\\*\\*`),
  );
  assert.equal(wrote.status, 0, wrote.err);
  assert.equal(after.status, 0, after.err);
  assert.match(read(repo, CAPS), /- "docs\/\*\*"/);
});

test("(i) the class S path is marked, and --explain names the declaring file, with no line number and no file count", () => {
  const repo = fixture({ [SUITE]: suite(directive(DOCS)) });

  assert.equal(run(repo, "--write").status, 0);
  assert.match(read(repo, CAPS), new RegExp(`- "${DOCS.replace("**", "\\*\\*")}" # gap`));
  const ex = run(repo, "--explain", "lin-a");
  const line = ex.out.split("\n").find((l) => l.startsWith(`S ${DOCS} | `));

  assert.ok(line !== undefined, ex.out);
  assert.equal(line, `S ${DOCS} | class S, scan declared by ${SUITE} (spec 0325 R15)`);
  assert.ok(!/\d+ (files?|literal)/.test(line), "no file count");
  assert.ok(!line.includes(`${SUITE}:`), "no line number");
  assert.ok(!fs.existsSync(path.join(repo, PROOF)), "no proof file");
});

test("(i) a glob the paths already match by file adds nothing and is no uncovered-scan", () => {
  const covered = glob("scripts", "tests", "a.*");
  const repo = fixture({ [SUITE]: suite(directive(covered)) });

  const c = run(repo, "--check");

  assert.equal(findings(c.err, "uncovered-scan").length, 0, c.err);
});

// --- (ii) undeclared-scan in every mode ---------------------------------------------------------------------

test("(ii) an enumerator with no directive and no exemption fails in print, write and check; --write writes nothing", () => {
  const repo = fixture({ [SUITE]: suite() });

  const print = run(repo);
  const wrote = run(repo, "--write");
  const check = run(repo, "--check");

  for (const r of [print, wrote, check]) {
    assert.equal(r.status, 1, r.err);
    assert.match(
      r.err,
      new RegExp(
        `${SUITE}:3: undeclared-scan: ls-files in code; capabilities lin-a; pathspec docs/guide;`,
      ),
    );
    assert.match(r.err, /\/\/ test-select: scans/);
  }
  assert.equal(fs.existsSync(path.join(repo, PROOF)), false);
  assert.ok(!read(repo, CAPS).includes("docs/guide"));
});

test("(ii) the token in a comment only is no enumerator", () => {
  const repo = fixture({
    [SUITE]: `// the token ls-files is named here in a comment only\nimport "../lib/a.ts";\n`,
  });

  const print = run(repo);

  assert.equal(print.status, 0, print.err);
});

test("(ii) a file with a directive and a whole-tree exemption is accepted", () => {
  const exempt = tables({
    patternScanExemptions: {
      [SUITE]: { kind: "whole-tree-assert", reason: "the residual no glob expresses" },
    },
  });
  const repo = fixture({ ...exempt, [SUITE]: suite(directive(DOCS)) });

  const w = run(repo, "--write");

  assert.equal(w.status, 0, w.err);
  assert.equal(run(repo, "--check").status, 0);
});

// --- (iii) stale exemption, unknown kind, empty reason, stale waiver -----------------------------------------

test("(iii) a stale exemption, an unknown kind and an empty reason each fail, in print mode too", () => {
  const bad = tables({
    patternScanExemptions: {
      "scripts/lib/nope.ts": { kind: "tooling", reason: "matches nothing" },
      [SUITE]: { kind: "bogus", reason: "x" },
      "scripts/lib/unrelated.ts": { kind: "machinery", reason: "" },
    },
  });
  const repo = fixture({ ...bad, [SUITE]: suite(directive(DOCS)) });

  const print = run(repo);

  assert.equal(print.status, 1);
  assert.match(print.err, /stale-exemption: scripts\/lib\/nope\.ts: matches no enumerator/);
  assert.match(print.err, /stale-exemption: scripts\/tests\/a\.test\.ts: unknown kind/);
  assert.match(print.err, /stale-exemption: scripts\/lib\/unrelated\.ts: empty reason/);
  assert.equal(run(repo, "--write").status, 1);
});

test("(iii) a waiver whose glob the paths already cover is a stale-waiver; one with no declaring closure file too", () => {
  const covered = glob("scripts", "tests", "a.*");
  const waive = (g: string): Record<string, string> =>
    tables({ scanCoverWaivers: [{ capability: "lin-a", glob: g, class: "k", reason: "r" }] });

  const already = run(fixture({ ...waive(covered), [SUITE]: suite(directive(covered)) }));
  const none = run(fixture({ ...waive(DOCS), [SUITE]: suite(directive(covered)) }));

  assert.equal(already.status, 1);
  assert.match(
    already.err,
    /stale-waiver: lin-a scripts\/tests\/a\.\* \(class k\): the paths already cover the glob/,
  );
  assert.equal(none.status, 1);
  assert.match(
    none.err,
    /stale-waiver: lin-a docs\/\*\* \(class k\): no closure file and no patternScans entry declares the glob/,
  );
});

test("(iii) a live waiver adds no path and is excluded from uncovered-scan", () => {
  const waive = tables({
    scanCoverWaivers: [{ capability: "lin-a", glob: DOCS, class: "k", reason: "open gap" }],
  });
  const repo = fixture({ ...waive, [SUITE]: suite(directive(DOCS)) });

  const check = run(repo, "--check");
  const wrote = run(repo, "--write");

  assert.equal(findings(check.err, "uncovered-scan").length, 0, check.err);
  assert.equal(wrote.status, 0, wrote.err);
  const yaml = read(repo, CAPS);
  const lin = yaml.slice(yaml.indexOf("- id: lin-a"), yaml.indexOf("- id: lin-b"));
  assert.ok(!lin.includes("docs/"), lin);
  assert.ok(
    read(repo, "docs/test-selection.md").includes("docs/**"),
    "the waiver is listed as an open gap in the ledger",
  );
});

test("a change to a closure file's scans moves the class S need: --check fails, and --write re-plans the unit", () => {
  const repo = fixture({ [SUITE]: suite(directive(DOCS)) });
  assert.equal(run(repo, "--write").status, 0);
  assert.equal(run(repo, "--check").status, 0);

  fs.writeFileSync(path.join(repo, SUITE), suite(directive(glob("scripts", "lib", "**"))));
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "edit"]);

  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.ok(findings(c.err, "uncovered-scan").length > 0, c.err);
  assert.ok(
    findings(c.err, "unneeded-path").some((l) => l.includes(`${DOCS} is marked # gap`)),
    c.err,
  );

  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  assert.ok(yaml.includes(`- "${glob("scripts", "lib", "**")}" # gap`), "the scan glob is marked");
  assert.ok(!yaml.includes(`"${DOCS}" # gap`), "the path that serves nothing is removed");
  assert.equal(run(repo, "--check").status, 0);
});

// --- (vi) the replay of run 50385136465 -------------------------------------------------------------------

const FR = {
  lib: glob("scripts", "lib", "framework-release", "**"),
  driver: glob("scripts", "framework-release-*.ts"),
  tests: glob("scripts", "tests", "framework-release-*.test.ts"),
  helpers: glob("scripts", "tests", "lib", "framework-release-*.ts"),
};
const FR_FILES: Record<string, string> = {
  "scripts/lib/framework-release/x.ts": "export const x = 1;\n",
  "scripts/framework-release-driver.ts": "export const d = 1;\n",
  "scripts/tests/framework-release-vendor.test.ts": "export const t = 1;\n",
  "scripts/tests/lib/framework-release-fx.ts": "export const f = 1;\n",
};
/** The suite of run 50385136465: a COVERED table of directories and patterns filtering `git ls-files`. */
const releaseSuite = (head: string): string =>
  [
    `${head}import "../lib/a.ts";`,
    'import { execFileSync } from "node:child_process";',
    `const COVERED = { directories: ["scripts/lib/framework-release/"], patterns: [/^scripts\\/framework-release-.*\\.ts$/] };`,
    'export const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\\n");',
    "export const covered = tracked.filter((f) => COVERED.directories.some((d) => f.startsWith(d)));",
    "",
  ].join("\n");
const releaseRepo = (head: string): string => {
  const base = baseFiles();
  return fixture({
    ...FR_FILES,
    "taskfiles/ci/gate.yml": `${base["taskfiles/ci/gate.yml"]}  release-driver-modules-ts:\n    cmds:\n      - node scripts/tests/monorepo-release-file-size.test.ts\n`,
    [CAPS]: `${base[CAPS]}${capEntry("release-driver-modules-ts", ["scripts/tests/monorepo-release-file-size.test.ts"], "{mode: shadow, reads: []}")}`,
    "scripts/tests/monorepo-release-file-size.test.ts": releaseSuite(head),
  });
};

test("(vi) replay of PR #2452: undeclared-scan, then one uncovered-scan per framework-release glob, then green after --write", () => {
  // Before the directive: the suite lists tracked files and declares nothing.
  const repo = releaseRepo("");
  const undeclared = run(repo, "--check");
  assert.equal(undeclared.status, 1);
  assert.match(
    undeclared.err,
    /monorepo-release-file-size\.test\.ts:\d+: undeclared-scan: ls-files in code; capabilities release-driver-modules-ts/,
  );

  // With the directive and without the cover: four uncovered-scan findings, each naming the capability and the glob.
  const declared = releaseRepo(directive(FR.lib, FR.driver, FR.tests, FR.helpers));
  const uncovered = run(declared, "--check");
  const lines = findings(uncovered.err, "uncovered-scan");
  assert.equal(uncovered.status, 1);
  assert.equal(findings(uncovered.err, "undeclared-scan").length, 0, uncovered.err);
  assert.equal(lines.length, 4, uncovered.err);
  for (const g of Object.values(FR))
    assert.ok(
      lines.some(
        (l) =>
          l.includes("release-driver-modules-ts") &&
          l.includes(g) &&
          l.includes("monorepo-release-file-size.test.ts"),
      ),
      g,
    );

  // After --write the pull-request check passes, and the paths hold the four globs.
  const wrote = run(declared, "--write");
  const green = run(declared, "--check");
  assert.equal(wrote.status, 0, wrote.err);
  assert.equal(green.status, 0, green.err);
  const yaml = read(declared, CAPS);
  const entry = yaml.slice(yaml.indexOf("- id: release-driver-modules-ts"));
  for (const g of Object.values(FR)) assert.ok(entry.includes(`"${g}"`), `${g} in the paths`);
});
