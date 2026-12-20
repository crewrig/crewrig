// Spec 0278 R23, R28 (d): every `ci:<id>` task named by the mapping fixture is defined in the group file
// its capability names (the `group` field of ci/capabilities/, spec 0287 R11), each file of the `ci`
// sub-tree stays within 200 lines, and `task --list-all` on the split tree is byte-identical to the
// baseline captured on the pre-split tree.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { loadTaskfileTree, plainTaskEnv } from "../lib/taskfile-tree.ts";
import { REPO } from "./lib/governance-sandbox.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const FIXTURES = path.join(REPO, "scripts", "tests", "fixtures", "taskfile-tree");
const CONTROL = [
  "pre-push",
  "pre-ready",
  "hooks-install",
  "hooks-uninstall",
  "hooks-status",
  "queue-only",
];
// The capabilities without a `group` that hold a ci:* task (standalone-other.yml): the alert (spec 0284) in
// governance.yml, the durations refresh (spec 0147 R46) in the governance overflow file governance-b.yml.
const UNGROUPED = new Map([
  ["alert-scheduled-failure", "taskfiles/ci/governance.yml"],
  ["ci-durations-refresh", "taskfiles/ci/governance-b.yml"],
]);

/** The `group` of every capability of ci/capabilities/; undefined when a capability has none. */
function capabilityGroups(): Map<string, string | undefined> {
  const dir = path.join(REPO, "ci", "capabilities");
  const groups = new Map<string, string | undefined>();
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith(".yml")) continue;
    const doc = yaml.load(fs.readFileSync(path.join(dir, f), "utf8")) as {
      capabilities: { id: string; group?: string }[];
    };
    for (const c of doc.capabilities) groups.set(c.id, c.group);
  }
  return groups;
}

/**
 * The file of a group, taskfiles/ci/<group>.yml; the `windows` group spans windows.yml and windows-b.yml, and the
 * `governance` group governance.yml and governance-b.yml.
 */
function groupFiles(group: string): string[] {
  if (group === "windows") return ["taskfiles/ci/windows.yml", "taskfiles/ci/windows-b.yml"];
  if (group === "governance")
    return ["taskfiles/ci/governance.yml", "taskfiles/ci/governance-b.yml"];
  return [`taskfiles/ci/${group}.yml`];
}

/** The defining file(s) of `ci:<id>`: taskfiles/ci.yml for the control tasks, else its capability's group. */
function expectedFiles(id: string, groups: Map<string, string | undefined>): string[] {
  if (CONTROL.includes(id)) return ["taskfiles/ci.yml"];
  const exception = UNGROUPED.get(id);
  if (exception !== undefined) return [exception];
  const group = groups.get(id);
  return group === undefined ? [] : groupFiles(group);
}

describe("taskfiles/ci split (spec 0278 R23)", () => {
  const tree = loadTaskfileTree(REPO);
  const ciTasks = tree.tasks.filter((t) => t.name.startsWith("ci:"));
  const mapping = JSON.parse(
    fs.readFileSync(path.join(FIXTURES, "mapping.json"), "utf8"),
  ) as Record<string, string>;
  const ciNames = Object.keys(mapping).filter((n) => n.startsWith("ci:"));
  const groups = capabilityGroups();

  it("defines each ci:* name of the mapping fixture in the file of its capability group", () => {
    assert.ok(ciNames.length > 0, "the mapping fixture lists no ci:* task");
    assert.equal(ciTasks.length, ciNames.length);
    for (const t of ciTasks) {
      const expected = expectedFiles(t.name.slice("ci:".length), groups);
      assert.ok(
        expected.includes(t.file),
        `${t.name} is in ${t.file}, expected ${JSON.stringify(expected)}`,
      );
    }
  });

  it("matches the committed mapping fixture", () => {
    for (const t of ciTasks) assert.equal(mapping[t.name], t.file, t.name);
  });

  it("keeps every file of taskfiles/ci.yml + taskfiles/ci/*.yml at or under 200 lines", () => {
    const files = ["taskfiles/ci.yml"];
    for (const f of fs.readdirSync(path.join(REPO, "taskfiles", "ci")).sort()) {
      if (f.endsWith(".yml")) files.push(`taskfiles/ci/${f}`);
    }
    for (const f of files) {
      const lines = fs.readFileSync(path.join(REPO, f), "utf8").trimEnd().split("\n").length;
      assert.ok(lines <= 200, `${f} has ${lines} lines`);
    }
  });

  const hasTask = spawnSync("task", ["--version"], { encoding: "utf8" }).status === 0;
  if (!hasTask)
    process.stderr.write("ci-taskfile-split: NOTICE `task` absent, list-all case skipped\n");
  it(
    "task --list-all is byte-identical to the pre-split baseline (R28 d)",
    { skip: !hasTask },
    () => {
      const r = spawnSync("task", ["--color=false", "--list-all"], {
        cwd: REPO,
        encoding: "utf8",
        env: plainTaskEnv(REPO),
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(
        r.stdout,
        fs.readFileSync(path.join(FIXTURES, "ci-list-all.baseline.txt"), "utf8"),
      );
    },
  );
});
