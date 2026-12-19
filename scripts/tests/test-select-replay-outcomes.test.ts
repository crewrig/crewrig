// Spec 0325 R11(b): one fixture per outcome of the replay, decided on the head tree of a mkdtemp git repository
// (familyDecisions), and `--check` failing on an unclassified row. Nothing is fetched.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import type { ReplayRow, Verdict } from "../lib/test-select/replay.ts";
import {
  currentDecls,
  familyDecisions,
  type CurrentDecls,
} from "../lib/test-select/replay-decide.ts";
import { archiveTree, git as gitOut, treeFiles } from "../lib/test-select/replay-git.ts";
import { baseFiles, commitChange, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "test-select-replay.ts");

/** git at a fixed commit time. */
function gitAt(dir: string, iso: string, args: string[]): void {
  const r = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: dir, encoding: "utf8", env: { ...plainEnv(), GIT_COMMITTER_DATE: iso } },
  );
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
}

/** The head tree of a fixture whose head commit changes `change`, decided for the family `lin-a`. */
function decide(change: Record<string, string>, decl: CurrentDecls, family = "lin-a"): Verdict {
  const repo = makeRepo({ ...baseFiles(), "scripts/plugins/keep.ts": "" });
  commitChange(repo, change);
  const base = gitOut(repo, ["rev-parse", "HEAD^1"]).trim();
  const tree = archiveTree(repo, "HEAD");
  try {
    const { ids, verdicts } = familyDecisions({
      repo,
      base,
      changed: Object.keys(change),
      headDir: tree.dir,
      headFiles: treeFiles(repo, "HEAD"),
      family,
      decl,
    });
    return verdicts.get(ids[0] as string) as Verdict;
  } finally {
    tree.cleanup();
  }
}
const noDecls = currentDecls([], () => undefined, new Map());
const withDecls = (over: Partial<CurrentDecls>): CurrentDecls => ({ ...noDecls, ...over });

test("outcome selected: a changed file in the closure, no declaration needed", () => {
  const v = decide({ "scripts/lib/a.ts": 'import "./shared.ts";\nexport const a = 2;\n' }, noDecls);

  assert.equal(v.outcome, "selected");
  assert.match(v.evidence, /closure, scripts\/lib\/a\.ts reaches scripts\/tests\/a\.test\.ts/);
});

test("outcome fixed by declaration: a data file that only a select.reads of the branch catches", () => {
  const change = { "data/x.json": "{}\n" };

  const without = decide(change, noDecls);
  const fixed = decide(change, withDecls({ select: new Map([["lin-a", ["data/**"]]]) }));

  assert.equal(without.outcome, "unclassified");
  assert.equal(fixed.outcome, "fixed by declaration");
  assert.match(fixed.evidence, /reads, data\/x\.json matches data\/\*\*/);
});

test("outcome fixed by declaration: a file-level reads declaration of the branch catches a data file", () => {
  const v = decide(
    { "data/y.json": "{}\n" },
    withDecls({ reads: new Map([["scripts/lib/a.ts", ["data/**"]]]) }),
  );

  assert.equal(v.outcome, "fixed by declaration");
  assert.match(v.evidence, /reads, data\/y\.json matches data\/\*\*/);
});

test("outcome fixed by declaration: a loads edge of the branch reaches the changed file", () => {
  const v = decide(
    { "scripts/plugins/p.ts": "export {};\n" },
    withDecls({ loads: new Map([["scripts/lib/a.ts", ["scripts/plugins/*.ts"]]]) }),
  );

  assert.equal(v.outcome, "fixed by declaration");
  assert.match(v.evidence, /scripts\/lib\/a\.ts declares loads scripts\/plugins\/\*\.ts/);
});

test("R15 (a): the overlay of the branch carries the scans of a file as data reads, and the replay decides on them", () => {
  const text = "// test-select: reads data/r/**\n// test-select: scans data/s/**\nexport {};\n";
  const decl = currentDecls(
    ["scripts/lib/a.ts", "scripts/lib/b.ts"],
    (f) => (f === "scripts/lib/a.ts" ? text : "export {};\n"),
    new Map(),
  );

  const v = decide({ "data/s/y.json": "{}\n" }, decl);

  assert.deepEqual(decl.reads.get("scripts/lib/a.ts"), ["data/r/**", "data/s/**"]);
  assert.equal(decl.reads.has("scripts/lib/b.ts"), false);
  assert.equal(v.outcome, "fixed by declaration");
  assert.match(v.evidence, /reads, data\/s\/y\.json matches data\/s\/\*\*/);
});

test("a change nothing selects, and a family absent from the head tree, are unclassified", () => {
  assert.equal(decide({ "docs/readme.md": "v2\n" }, noDecls).outcome, "unclassified");
  assert.equal(decide({ "docs/readme.md": "v2\n" }, noDecls, "gone").outcome, "unclassified");
});

// --- the CLI -----------------------------------------------------------------------------------------------

/** `test-select-replay.ts --check` over a fixture repository and a one-row table whose head is HEAD. */
function check(change: Record<string, string>, extra: Partial<ReplayRow> = {}) {
  const repo = makeRepo(baseFiles());
  commitChange(repo, change);
  const headSha = gitOut(repo, ["rev-parse", "HEAD"]).trim();
  gitAt(repo, "2026-12-18T00:00:00Z", ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const cols = [
    "1",
    "fail",
    "lin-a",
    "push",
    "main",
    headSha,
    "2026-12-05T00:00:00Z",
    "-",
    "-",
    "job",
    extra.manual ?? "",
    extra.manualRuns ?? "",
    "n",
  ];
  const header =
    "run\trole\tfamily\tevent\tbranch\thead\tcreated_at\tpr\tbase_ref\tfailing_jobs\tmanual\tmanual_runs\tnote";
  const rows = path.join(repo, "rows.tsv");
  fs.writeFileSync(rows, `${header}\n${cols.join("\t")}\n`);
  const run = (flag: string[]) =>
    spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, ...flag, "--rows", rows],
      {
        cwd: repo,
        encoding: "utf8",
        env: { ...plainEnv(), REPO_DIR: repo },
      },
    );
  return run;
}

test("--check fails on an unclassified row and names it; without --check the replay still exits 0", () => {
  const run = check({ "docs/readme.md": "v2\n" });

  const strict = run(["--check"]);
  const lax = run([]);

  assert.equal(strict.status, 1, strict.stderr);
  assert.match(strict.stderr, /unclassified 1: no outcome/);
  assert.match(strict.stderr, /unclassified=1/);
  assert.equal(lax.status, 0, lax.stderr);
  assert.match(lax.stdout, /\| 1 \| push \|.*\| unclassified \|/);
});

test("--check passes when every failing row ends in an outcome", () => {
  const run = check({ "scripts/lib/a.ts": 'import "./shared.ts";\nexport const a = 2;\n' });

  const r = run(["--check"]);

  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /unclassified=0/);
  assert.match(r.stdout, /\| selected \| lin-a: closure, scripts\/lib\/a\.ts/);
});
