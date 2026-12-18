// Spec 0325 R6: a CI-definition change selects only the capabilities whose reference entry or Taskfile
// closure text differs between the base (HEAD^1) and the head tree; it is not part of the fail-safe set.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { computeShadow } from "../lib/test-select/worker.ts";
import {
  baseFiles,
  capEntry,
  commitChange,
  makeRepo,
  reference,
} from "./lib/test-select-fixtures.ts";

const IDS = ["lin-a", "lin-b", "lin-c", "windows-a"];
const GATE_YML = (extra: string): string =>
  "version: '3'\ntasks:\n" +
  "  lin-a:\n    cmds:\n      - task: shared\n      - node scripts/tests/a.test.ts\n" +
  "  lin-b:\n    cmds:\n      - task: shared\n      - node scripts/tests/b.test.ts\n" +
  `  lin-c:\n    cmds:\n      - node scripts/tests/c.test.ts\n  shared:\n    cmds:\n      - echo shared${extra}\n` +
  "  bare:\n    cmds:\n      - echo hi\n";

/** A repository whose base commit carries a shared task, then the change applied as the head commit. */
function withChange(change: Record<string, string>): string {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  commitChange(dir, change);
  return dir;
}
const shadowOf = (dir: string, changed: string[]) =>
  computeShadow({ repo: dir, changed: { files: changed } });
const selectedIds = (s: ReturnType<typeof shadowOf>): string[] =>
  IDS.filter((id) => s.decisions[id] === true);

const capFile = (dir: string): string =>
  fs.readFileSync(path.join(dir, "ci/capabilities/standalone.yml"), "utf8");

test("a change to another capability's entry in the same file does not select this one", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  const edited = capFile(dir).replace('name: "lin-b"', 'name: "lin-b renamed"');
  commitChange(dir, { "ci/capabilities/standalone.yml": edited });

  const s = shadowOf(dir, ["ci/capabilities/standalone.yml"]);

  assert.deepEqual(selectedIds(s), ["lin-b"]);
  assert.deepEqual(s.reasons["lin-b"], ["definition"]);
  assert.equal(s.files["lin-b"], "all", "selected with no selected entry runs every entry");
  assert.ok(!s.reasons["lin-a"]?.includes("definition"));
  assert.ok(!s.reasons["windows-a"]?.includes("definition"));
});

test("a change to its own entry selects it, a windows-* entry included", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  const edited = capFile(dir).replace(
    capEntry("windows-a", ["scripts/tests/w.test.ts"], "{mode: shadow, reads: []}"),
    capEntry(
      "windows-a",
      ["scripts/tests/w.test.ts", "scripts/lib/w.ts"],
      "{mode: shadow, reads: []}",
    ),
  );
  assert.notEqual(edited, capFile(dir), "the fixture edit applied");
  commitChange(dir, { "ci/capabilities/standalone.yml": edited });

  const s = shadowOf(dir, ["ci/capabilities/standalone.yml"]);

  assert.deepEqual(selectedIds(s), ["windows-a"]);
  assert.ok(s.reasons["windows-a"]?.includes("definition"));
});

test("a new capability is selected and the others are not", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  const added = reference(
    capFile(dir).replace(/^capabilities:\n/, ""),
    capEntry("fresh", ["x/**"]),
  );
  commitChange(dir, { "ci/capabilities/standalone.yml": added });

  const s = shadowOf(dir, ["ci/capabilities/standalone.yml"]);

  assert.equal(s.decisions["fresh"], true);
  assert.deepEqual(selectedIds(s), []);
});

test("a task change is attributed to the capability that reaches it, not to the others", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  const edited = GATE_YML("").replace("  lin-c:", "  lin-c:\n    env:\n      K: v\n");
  commitChange(dir, { "taskfiles/ci/gate.yml": edited });

  const s = shadowOf(dir, ["taskfiles/ci/gate.yml"]);

  assert.deepEqual(selectedIds(s), ["lin-c"]);
  assert.deepEqual(
    s.reasons["lin-c"]?.filter((r) => r !== "unaudited"),
    ["definition"],
  );
});

test("a shared task change selects the capabilities whose closure text moved, and only them", () => {
  const dir = withChange({ "taskfiles/ci/gate.yml": GATE_YML(" changed") });

  const s = shadowOf(dir, ["taskfiles/ci/gate.yml"]);

  assert.deepEqual(selectedIds(s), ["lin-a", "lin-b"]);
  assert.ok(!selectedIds(s).includes("windows-a"));
});

test("a change to the windows taskfile selects the windows capability alone", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  commitChange(dir, {
    "taskfiles/ci/windows.yml":
      "version: '3'\ntasks:\n  windows-a:\n    cmds:\n      - node scripts/tests/w.test.ts --flag\n",
  });

  const s = shadowOf(dir, ["taskfiles/ci/windows.yml"]);

  assert.deepEqual(selectedIds(s), ["windows-a"]);
});

test("a root Taskfile vars change selects every capability with the reason definition", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  commitChange(dir, {
    "Taskfile.yml": "version: '3'\nvars:\n  K: v\nincludes:\n  ci: ./taskfiles/ci.yml\n",
  });

  const s = shadowOf(dir, ["Taskfile.yml"]);

  for (const id of IDS) {
    assert.equal(s.decisions[id], true, id);
    assert.ok(s.reasons[id]?.includes("definition"), id);
    assert.ok(!s.reasons[id]?.includes("fail-safe"), `${id}: definition is not the fail-safe set`);
  }
});

test("a definition change that moves no closure text selects nothing", () => {
  const dir = makeRepo({ ...baseFiles(), "taskfiles/ci/gate.yml": GATE_YML("") });
  commitChange(dir, { "taskfiles/ci/gate.yml": `# a comment\n${GATE_YML("")}` });

  const s = shadowOf(dir, ["taskfiles/ci/gate.yml"]);

  assert.deepEqual(selectedIds(s), []);
});
