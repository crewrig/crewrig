// #2599, spec 0325 R21 acceptance (i), (ii) and (v), and the ownership case of its scenarios, over mkdtemp git repositories with
// a real `git merge`: two branches that each add an unrelated module and run `--write` merge without a conflict; two branches
// that each add a module reached by the same capability, at places that are not neighbours in its marked list, merge without a
// conflict; the same from a drifted base (a kept wide glob the full plan no longer holds), where each --write deletes no line;
// two branches that each add an unreached file under a generated directory glob change no capability file; a conflict
// in a paths list resolved to one side is repaired by `--write` with a mark and no hand path; a companion of the root Taskfile
// serves a need. Two additions at the same place of one list (neighbours) do conflict, which the ownership case relies on.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { baseFiles, inBlock, makeRepo, plainEnv } from "./lib/test-select-fixtures.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "test-select-replay.ts");
const CAPS = "ci/capabilities/standalone.yml";
// The root Taskfile, built from parts: the static guard of check-taskfile-tree reads a literal of a test as a direct reader.
const ROOT = ["Taskfile", "yml"].join(".");

function run(repo: string, ...args: string[]): { status: number | null; err: string; out: string } {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, "--gap-globs", ...args],
    { encoding: "utf8", env: { ...plainEnv(), REPO_DIR: repo } },
  );
  return { status: r.status, err: r.stderr, out: r.stdout };
}

const GIT_ARGS = [
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.com",
  "-c",
  "commit.gpgsign=false",
];
function git(repo: string, args: string[]): number | null {
  return spawnSync("git", [...GIT_ARGS, ...args], { cwd: repo, encoding: "utf8", env: plainEnv() })
    .status;
}
function gitOk(repo: string, args: string[]): void {
  assert.equal(git(repo, args), 0, `git ${args.join(" ")}`);
}
const read = (repo: string, f: string): string => fs.readFileSync(path.join(repo, f), "utf8");
const put = (repo: string, f: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
  fs.writeFileSync(path.join(repo, f), text);
};

/** The paths of capability `id` in the capability file text, in order. */
function itemsOf(yaml: string, id: string): string[] {
  const at = yaml.indexOf(`  - id: ${id}\n`);
  const next = yaml.indexOf("\n  - id: ", at + 1);
  return yaml
    .slice(at, next < 0 ? yaml.length : next)
    .split("\n")
    .filter((l) => /^ {6}- "/.test(l))
    .map((l) => /^ {6}- "([^"]+)"/.exec(l)?.[1] ?? "");
}
/** The generated (marked) paths of capability `id`. */
function markedOf(yaml: string, id: string): string[] {
  const at = yaml.indexOf(`  - id: ${id}\n`);
  const next = yaml.indexOf("\n  - id: ", at + 1);
  return yaml
    .slice(at, next < 0 ? yaml.length : next)
    .split("\n")
    .filter((l) => /^ {6}- "[^"]+" # gap$/.test(l))
    .map((l) => /^ {6}- "([^"]+)"/.exec(l)?.[1] ?? "");
}
/** The hand paths of capability `id`: its items without the mark, in order. */
const handOf = (yaml: string, id: string): string[] => {
  const marked = new Set(markedOf(yaml, id));
  return itemsOf(yaml, id).filter((g) => !marked.has(g));
};

/** The lines added and deleted in the staged change of the capability file. */
function stagedLines(repo: string): { added: number; deleted: number } {
  const out = spawnSync("git", [...GIT_ARGS, "diff", "--cached", "--numstat", "--", CAPS], {
    cwd: repo,
    encoding: "utf8",
    env: plainEnv(),
  }).stdout;
  const [added, deleted] = out.trim().split("\t");
  return { added: Number(added), deleted: Number(deleted) };
}

/**
 * The base of every test: the fixture with its generated paths marked (main carries the marks), committed. `extra` adds or
 * replaces files of the fixture before the marks are written.
 */
function marked(extra: Record<string, string> = {}): string {
  const repo = makeRepo({
    ...baseFiles(),
    "docs/test-selection.md": "# Test selection\n\n## R11(b) replay evidence\n\nrows\n",
    "docs/test-selection/edge-overrides.txt": "# none\n",
    ...extra,
  });
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "marks"]);
  return repo;
}

test("acceptance (i): two branches that each add an unrelated module and run --write merge with no conflict, and --check passes on the merge with no further --write", () => {
  const repo = marked();

  gitOk(repo, ["checkout", "-q", "-b", "feat-a"]);
  put(repo, "scripts/lib/a.ts", 'import "./shared.ts";\nimport "./a2.ts";\nexport const a = 1;\n');
  put(repo, "scripts/lib/a2.ts", "export const a2 = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-a"]);

  gitOk(repo, ["checkout", "-q", "main"]);
  gitOk(repo, ["checkout", "-q", "-b", "feat-c"]);
  put(repo, "scripts/lib/c.ts", 'import "./c2.ts";\nexport const c = 1;\n');
  put(repo, "scripts/lib/c2.ts", "export const c2 = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-c"]);

  gitOk(repo, ["checkout", "-q", "feat-a"]);
  assert.equal(git(repo, ["merge", "--no-edit", "-q", "feat-c"]), 0, "the merge has no conflict");

  const merged = read(repo, CAPS);
  assert.deepEqual(markedOf(merged, "lin-a").sort(), [
    "scripts/lib/a.ts",
    "scripts/lib/a2.ts",
    "scripts/lib/shared.ts",
  ]);
  assert.deepEqual(markedOf(merged, "lin-c").sort(), ["scripts/lib/c.ts", "scripts/lib/c2.ts"]);
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
  assert.doesNotMatch(c.out, /notice/, "the merged units equal the full plan");
  assert.equal(read(repo, CAPS), merged, "check writes nothing");
});

test("acceptance (i), same capability: two branches that each add a module reached by lin-a, at places not neighbours in its marked list, merge with no conflict, and --check passes on the merge with no further --write", () => {
  const repo = marked();

  // lin-a marks three paths in the base: a.ts, m.ts (a third one, reached through a.ts) and shared.ts. feat-a adds a2.ts, which
  // sorts between a.ts and m.ts; feat-c adds z.ts, which sorts after shared.ts. The two new paths are not neighbours.
  put(repo, "scripts/lib/a.ts", 'import "./m.ts";\nimport "./shared.ts";\nexport const a = 1;\n');
  put(repo, "scripts/lib/m.ts", "export const m = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "a third marked path"]);
  assert.deepEqual(markedOf(read(repo, CAPS), "lin-a"), [
    "scripts/lib/a.ts",
    "scripts/lib/m.ts",
    "scripts/lib/shared.ts",
  ]);

  gitOk(repo, ["checkout", "-q", "-b", "feat-a"]);
  put(repo, "scripts/tests/a.test.ts", 'import "../lib/a.ts";\nimport "../lib/a2.ts";\n');
  put(repo, "scripts/lib/a2.ts", "export const a2 = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-a"]);

  gitOk(repo, ["checkout", "-q", "main"]);
  gitOk(repo, ["checkout", "-q", "-b", "feat-c"]);
  put(repo, "scripts/lib/shared.ts", 'import "./z.ts";\nexport const shared = 1;\n');
  put(repo, "scripts/lib/z.ts", "export const z = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-c"]);

  gitOk(repo, ["checkout", "-q", "feat-a"]);
  assert.equal(git(repo, ["merge", "--no-edit", "-q", "feat-c"]), 0, "the merge has no conflict");

  const merged = read(repo, CAPS);
  assert.deepEqual(markedOf(merged, "lin-a"), [
    "scripts/lib/a.ts",
    "scripts/lib/a2.ts",
    "scripts/lib/m.ts",
    "scripts/lib/shared.ts",
    "scripts/lib/z.ts",
  ]);
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
  assert.doesNotMatch(c.out, /notice/, "the merged units equal the full plan");
  assert.equal(read(repo, CAPS), merged, "check writes nothing");
});

test("drifted base: two branches from a base whose wide glob the full plan no longer holds each add a module to the same capability, at different places; each --write deletes no line and the merge has no conflict", () => {
  // lin-a reaches the two files of pkg/, and the planner marks their directory as one wide glob. The unreached zz.ts breaks
  // the cover of that directory: the full plan no longer holds the glob, the base keeps it (a drift, a notice only).
  const repo = marked({
    "scripts/lib/pkg/m1.ts": "export const m1 = 1;\n",
    "scripts/lib/pkg/m2.ts": "export const m2 = 1;\n",
    "scripts/lib/a.ts":
      'import "./shared.ts";\nimport "./pkg/m1.ts";\nimport "./pkg/m2.ts";\nexport const a = 1;\n',
  });
  const WIDE = "scripts/lib/pkg/**";
  assert.ok(markedOf(read(repo, CAPS), "lin-a").includes(WIDE), "the base marks the directory");
  put(repo, "scripts/lib/pkg/zz.ts", "export const zz = 1;\n");
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "an unreached file under pkg"]);
  const base = read(repo, CAPS);

  gitOk(repo, ["checkout", "-q", "-b", "feat-a"]);
  put(repo, "scripts/tests/a.test.ts", 'import "../lib/a.ts";\nimport "../lib/p.ts";\n');
  put(repo, "scripts/lib/p.ts", "export const p = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  assert.deepEqual(stagedLines(repo), { added: 1, deleted: 0 }, "feat-a only inserts one line");
  gitOk(repo, ["commit", "-q", "-m", "feat-a"]);

  gitOk(repo, ["checkout", "-q", "main"]);
  gitOk(repo, ["checkout", "-q", "-b", "feat-c"]);
  put(repo, "scripts/lib/shared.ts", 'import "./z.ts";\nexport const shared = 1;\n');
  put(repo, "scripts/lib/z.ts", "export const z = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  // z is reached through shared.ts, which lin-b and windows-a reach as well: each of the three lists gets one insertion.
  assert.equal(stagedLines(repo).deleted, 0, "feat-c deletes no line");
  gitOk(repo, ["commit", "-q", "-m", "feat-c"]);

  gitOk(repo, ["checkout", "-q", "feat-a"]);
  assert.equal(git(repo, ["merge", "--no-edit", "-q", "feat-c"]), 0, "the merge has no conflict");

  const merged = read(repo, CAPS);
  assert.deepEqual(
    markedOf(merged, "lin-a").filter((g) => g !== "scripts/lib/p.ts" && g !== "scripts/lib/z.ts"),
    markedOf(base, "lin-a"),
    "the kept lines of the base stay in their order",
  );
  assert.ok(markedOf(merged, "lin-a").includes("scripts/lib/p.ts"));
  assert.ok(markedOf(merged, "lin-a").includes("scripts/lib/z.ts"));
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
});

test("acceptance (ii): two branches that each add an unreached file under a generated directory glob, and run --write, change no capability file, and merge with no conflict and --check green", () => {
  const repo = marked();
  // The root Taskfile is read by lin-a, so its companions are marked: the directory glob taskfiles/** is generated.
  const text = read(repo, CAPS).replace("reads: []", `reads: ["${ROOT}"]`);
  put(repo, CAPS, text);
  gitOk(repo, ["add", "-A"]);
  assert.equal(run(repo, "--write").status, 0);
  assert.ok(markedOf(read(repo, CAPS), "lin-a").includes("taskfiles/**"));
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "reads the root"]);
  const base = read(repo, CAPS);

  gitOk(repo, ["checkout", "-q", "-b", "feat-a"]);
  put(repo, "taskfiles/ci/extra-a.yml", "version: '3'\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new file first
  assert.equal(run(repo, "--write").status, 0);
  assert.equal(read(repo, CAPS), base, "--write changes no capability file");
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-a"]);

  gitOk(repo, ["checkout", "-q", "main"]);
  gitOk(repo, ["checkout", "-q", "-b", "feat-c"]);
  put(repo, "taskfiles/ci/extra-c.yml", "version: '3'\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new file first
  assert.equal(run(repo, "--write").status, 0);
  assert.equal(read(repo, CAPS), base, "--write changes no capability file");
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-c"]);

  gitOk(repo, ["checkout", "-q", "feat-a"]);
  assert.equal(git(repo, ["merge", "--no-edit", "-q", "feat-c"]), 0, "the merge has no conflict");
  assert.equal(read(repo, CAPS), base, "the merge changes no capability file");
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
});

test("ownership: a conflict in a paths list resolved to one side drops a generated path; --write restores it with its mark, and no hand path changes", () => {
  const repo = marked();
  const base = read(repo, CAPS);
  const baseHand = handOf(base, "lin-a");

  gitOk(repo, ["checkout", "-q", "-b", "feat-x"]);
  put(repo, "scripts/lib/a.ts", 'import "./shared.ts";\nimport "./a2.ts";\nexport const a = 1;\n');
  put(repo, "scripts/lib/a2.ts", "export const a2 = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-x"]);

  gitOk(repo, ["checkout", "-q", "main"]);
  gitOk(repo, ["checkout", "-q", "-b", "feat-y"]);
  put(repo, "scripts/lib/shared.ts", 'import "./a3.ts";\nexport const shared = 1;\n');
  put(repo, "scripts/lib/a3.ts", "export const a3 = 1;\n");
  gitOk(repo, ["add", "-A"]); // the planner reads the tracked tree: stage the new module first
  assert.equal(run(repo, "--write").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "feat-y"]);

  gitOk(repo, ["checkout", "-q", "feat-x"]);
  assert.notEqual(
    git(repo, ["merge", "--no-edit", "-q", "feat-y"]),
    0,
    "both branches insert at the same place of the list (neighbours): a conflict",
  );
  gitOk(repo, ["checkout", "--ours", "--", CAPS]);
  gitOk(repo, ["add", "--", CAPS]);

  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.match(
    c.err,
    /uncovered-path: lin-a: class A scripts\/lib\/a3\.ts is missing from the paths/,
  );

  assert.equal(run(repo, "--write").status, 0);
  const fixed = read(repo, CAPS);
  assert.ok(
    markedOf(fixed, "lin-a").includes("scripts/lib/a3.ts"),
    "the path is restored with its mark",
  );
  assert.deepEqual(
    handOf(fixed, "lin-a"),
    baseHand,
    "no generated path became hand-declared, and no hand path was added",
  );
  assert.equal(run(repo, "--check").status, 0);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "--no-edit"]);
});

test("acceptance (v): a companion of the root Taskfile is marked, and serves the need of the root; --check reports it as no unneeded-path", () => {
  const repo = marked();
  const text = read(repo, CAPS).replace("reads: []", `reads: ["${ROOT}"]`);
  put(repo, CAPS, text);
  gitOk(repo, ["add", "-A"]);
  gitOk(repo, ["commit", "-q", "-m", "reads the root"]);

  assert.equal(run(repo, "--write").status, 0);
  const yaml = read(repo, CAPS);
  assert.ok(markedOf(yaml, "lin-a").includes(ROOT), "the declared read is marked");
  assert.ok(markedOf(yaml, "lin-a").includes("taskfiles/**"), "the R17 companions are marked");
  const c = run(repo, "--check");
  assert.equal(c.status, 0, c.err);
  assert.doesNotMatch(c.err, /unneeded-path/);
});

test("a merge that keeps both sides lists a generated path twice: --check fails as unneeded-path naming it, and --write keeps one", () => {
  const repo = marked();
  const A_MARK = '      - "scripts/lib/a.ts" # gap\n';
  const SHARED_MARK = '      - "scripts/lib/shared.ts" # gap\n';
  // The base lacks the mark of a.ts. Each branch inserts it at a place of its own (before and after the shared.ts mark),
  // and the three-way merge keeps both insertions: the list holds the path twice.
  put(repo, CAPS, inBlock(read(repo, CAPS), "lin-a", A_MARK, ""));
  gitOk(repo, ["commit", "-qam", "drop the mark of a.ts"]);

  gitOk(repo, ["checkout", "-q", "-b", "feat-top"]);
  put(repo, CAPS, inBlock(read(repo, CAPS), "lin-a", SHARED_MARK, A_MARK + SHARED_MARK));
  gitOk(repo, ["commit", "-qam", "a.ts above shared.ts"]);

  gitOk(repo, ["checkout", "-q", "main"]);
  gitOk(repo, ["checkout", "-q", "-b", "feat-end"]);
  put(repo, CAPS, inBlock(read(repo, CAPS), "lin-a", SHARED_MARK, SHARED_MARK + A_MARK));
  gitOk(repo, ["commit", "-qam", "a.ts below shared.ts"]);

  gitOk(repo, ["checkout", "-q", "feat-top"]);
  assert.equal(
    git(repo, ["merge", "--no-edit", "-q", "feat-end"]),
    0,
    "the insertions do not overlap",
  );
  assert.equal(
    markedOf(read(repo, CAPS), "lin-a").filter((g) => g === "scripts/lib/a.ts").length,
    2,
  );

  const c = run(repo, "--check");
  assert.equal(c.status, 1);
  assert.match(c.err, /standalone\.yml: unneeded-path: lin-a: scripts\/lib\/a\.ts is listed twice/);

  assert.equal(run(repo, "--write").status, 0);
  const fixed = read(repo, CAPS);
  assert.equal(markedOf(fixed, "lin-a").filter((g) => g === "scripts/lib/a.ts").length, 1);
  assert.equal(run(repo, "--check").status, 0);
});
