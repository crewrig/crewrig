// Tests for scripts/regen-taskfile-tree.ts (issue #2139, PR 1). The regen restores a deleted or
// corrupted baseline fixture byte for byte, writes nothing when nothing differs, and exits 2 when
// `task` is absent. Each run writes to a temporary directory and reads the small Taskfile fixture
// scripts/tests/fixtures/taskfile-tree/nested (through CREWRIG_REPO_DIR), so the committed fixtures
// are never touched. The restore case needs the task binary and is skipped with a reason without it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const script = path.join(repoRoot, "scripts", "regen-taskfile-tree.ts");
const nested = path.join(repoRoot, "scripts", "tests", "fixtures", "taskfile-tree", "nested");
const FILES = ["baseline-list-all.json", "mapping.json", "ci-list-all.baseline.txt"];

const hasTask = spawnSync("task", ["--version"], { encoding: "utf8" }).status === 0;

function regen(outDir: string, env: NodeJS.ProcessEnv = {}) {
  return spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", script, outDir],
    { encoding: "utf8", env: { ...process.env, CREWRIG_REPO_DIR: nested, ...env } },
  );
}

describe("regen-taskfile-tree (issue #2139, PR 1)", () => {
  it("exits 2 and writes nothing when task is absent", () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "regen-taskfile-tree-"));
    const noTask = fs.mkdtempSync(path.join(os.tmpdir(), "regen-taskfile-tree-path-"));
    try {
      const r = regen(out, { PATH: noTask });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /task is not on PATH/);
      assert.deepEqual(fs.readdirSync(out), []);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
      fs.rmSync(noTask, { recursive: true, force: true });
    }
  });

  it(
    "restores a deleted and a corrupted fixture byte for byte and writes only what differs",
    { skip: hasTask ? false : "task is not on PATH, so the list-all oracle cannot run" },
    () => {
      const out = fs.mkdtempSync(path.join(os.tmpdir(), "regen-taskfile-tree-"));
      try {
        const first = regen(out);
        assert.equal(first.status, 0, first.stderr);
        for (const f of FILES) assert.match(first.stdout, new RegExp(`wrote .*${f}`));

        // The nested fixture has two tasks; task itself names their defining files.
        const mapping: unknown = JSON.parse(
          fs.readFileSync(path.join(out, "mapping.json"), "utf8"),
        );
        assert.deepEqual(mapping, { "a:b:leaf": "b.yml", "a:mid": "a.yml" });
        const baseline: unknown = JSON.parse(
          fs.readFileSync(path.join(out, "baseline-list-all.json"), "utf8"),
        );
        assert.deepEqual(baseline, [
          { name: "a:b:leaf", desc: "" },
          { name: "a:mid", desc: "" },
        ]);

        const good = new Map<string, Buffer>();
        for (const f of FILES) good.set(f, fs.readFileSync(path.join(out, f)));
        fs.rmSync(path.join(out, "mapping.json"));
        fs.writeFileSync(path.join(out, "baseline-list-all.json"), "[]\n");

        const second = regen(out);
        assert.equal(second.status, 0, second.stderr);
        assert.match(second.stdout, /wrote .*mapping\.json/);
        assert.match(second.stdout, /wrote .*baseline-list-all\.json/);
        assert.doesNotMatch(second.stdout, /ci-list-all/);
        for (const f of FILES) {
          assert.deepEqual(fs.readFileSync(path.join(out, f)), good.get(f), `${f} is restored`);
        }

        const third = regen(out);
        assert.equal(third.status, 0, third.stderr);
        assert.match(third.stdout, /nothing changed/);
        assert.doesNotMatch(third.stdout, /wrote /);
      } finally {
        fs.rmSync(out, { recursive: true, force: true });
      }
    },
  );
});
