// ci-linux-test-single-run.test.ts — a top-level test file runs in at most one Linux capability of
// Build & Validate (issue #2321, step 3c). Every capability of the five Build groups except the
// Windows group runs on ubuntu. Its task `ci:<id>` is resolved over the Taskfile tree (the `{task: ...}`
// calls followed, as scripts/lib/ci-push/closure.ts does), and each `scripts/tests/<name>.test.ts` it
// names, literally or through a `*` glob expanded over the directory, counts as one run of that test.
// A file named by two such capabilities runs twice on Linux and fails here. Exempt: the Node.js 24.0.0
// floor capabilities (`node-24-0` in the id), which run the entry-form tests on that release on purpose
// (spec 0255 R3, spec 0250 R3), and `crewrig-launcher-floor`, which runs the launcher floor suite on Node.js 22 for its
// real case while `crewrig-launcher-ts` runs its simulated cases on the current release (spec 0314 R4, R10). Read-only: the reference, the Taskfile tree and the directory listing.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { docOf, readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { globToRegExp } from "../lib/glob-engine.ts";
import { loadTaskfileTree, resolveTaskRef, type TaskfileTree } from "../lib/taskfile-tree.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TESTS_DIR = path.join(REPO, "scripts", "tests");
/** The groups of the five Build & Validate callees. `windows` runs on Windows; the empty group is standalone. */
const LINUX_GROUPS = new Set(["gate", "modules", "governance", "extensions", "integration"]);
const FLOOR = /node-24-0|launcher-floor/;
const TEST_TOKEN = /scripts\/tests\/([^\s'"/]+\.test\.ts)/g;

/** The shell commands a task runs, in order, with its `{task: ...}` calls followed. */
export function reachedCmds(tree: TaskfileTree, name: string, depth = 0): string[] {
  const entry = tree.byName.get(name);
  if (entry === undefined || depth > 8) return [];
  const def = entry.definition as { cmd?: unknown; cmds?: unknown } | undefined;
  const cmds: unknown[] = Array.isArray(def?.cmds) ? (def.cmds as unknown[]) : [];
  const items: unknown[] = [def?.cmd, ...cmds];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item === "string") out.push(item);
    else if (item !== null && typeof item === "object") {
      const o = item as { cmd?: unknown; task?: unknown };
      if (typeof o.cmd === "string") out.push(o.cmd);
      else if (typeof o.task === "string") {
        const callee = resolveTaskRef(tree, entry.file, o.task);
        if (callee !== undefined) out.push(...reachedCmds(tree, callee.name, depth + 1));
      }
    }
  }
  return out;
}

/** The top-level test files a command list names: literal names, and `*` globs expanded over `names`. */
export function testsNamedBy(cmds: readonly string[], names: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const cmd of cmds)
    for (const m of cmd.matchAll(TEST_TOKEN)) {
      const token = m[1] ?? "";
      if (token.includes("*")) {
        const re = globToRegExp(token);
        for (const n of names) if (re.test(n)) out.add(n);
      } else if (names.includes(token)) out.add(token);
    }
  return out;
}

/** Each test file named by two or more of `ids` (floor capabilities excluded), with the ids that run it. */
export function duplicateRuns(
  ids: readonly string[],
  cmdsOf: (id: string) => string[],
  names: readonly string[],
): Map<string, string[]> {
  const runs = new Map<string, string[]>();
  for (const id of ids) {
    if (FLOOR.test(id)) continue;
    for (const name of testsNamedBy(cmdsOf(id), names))
      runs.set(name, [...(runs.get(name) ?? []), id]);
  }
  return new Map([...runs].filter(([, by]) => by.length > 1));
}

const names = fs
  .readdirSync(TESTS_DIR)
  .filter((n) => n.endsWith(".test.ts") && fs.statSync(path.join(TESTS_DIR, n)).isFile())
  .sort();
const tree = loadTaskfileTree(REPO);
const linux = readCapabilities(docOf(readReference(REPO)))
  .filter((c) => LINUX_GROUPS.has(c.group))
  .map((c) => c.id);
const cmdsOf = (id: string): string[] => reachedCmds(tree, `ci:${id}`);

test("the guard reads the Build & Validate Linux capabilities and the whole test directory", () => {
  assert.ok(linux.length >= 90, `only ${linux.length} Linux capabilities were read`);
  assert.ok(names.length >= 500, `only ${names.length} top-level test files were listed`);
  assert.ok(
    testsNamedBy(["'{{.REPO_DIR}}/scripts/tests/governance-*.test.ts'"], names).size >= 10,
    "the governance glob expands to fewer than 10 suites",
  );
});

test("no test file runs in two Linux capabilities of Build & Validate (issue #2321, step 3c)", () => {
  const dupes = duplicateRuns(linux, cmdsOf, names);
  const lines = [...dupes].map(([t, by]) => `  - scripts/tests/${t} runs in ${by.join(", ")}`);
  assert.equal(
    dupes.size,
    0,
    `a test file runs in two Linux jobs; keep it in one capability whose path filter covers its inputs:\n${lines.join("\n")}`,
  );
});

test("self-test: a test named by two capabilities is reported, a Node.js 24.0.0 floor run is not", () => {
  const cmds: Record<string, string[]> = {
    alpha: [
      "node --test '{{.REPO_DIR}}/scripts/tests/governance-*.test.ts' {{.REPO_DIR}}/scripts/tests/x.test.ts",
    ],
    beta: ["node --test {{.REPO_DIR}}/scripts/tests/x.test.ts"],
    "install-ts-node-24-0": ["node --test {{.REPO_DIR}}/scripts/tests/x.test.ts"],
  };
  const found = duplicateRuns(Object.keys(cmds), (id) => cmds[id] ?? [], [
    "governance-one.test.ts",
    "x.test.ts",
  ]);
  assert.deepEqual([...found], [["x.test.ts", ["alpha", "beta"]]]);
});
