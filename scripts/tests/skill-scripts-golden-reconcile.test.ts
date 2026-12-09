// skill-scripts-golden-reconcile.test.ts — the base-mode regeneration of the skill-script goldens (spec
// 0258 R29; issue #2203). The pure decision (reconcileCase) is checked on synthetic cases: keep, rewrite
// of an untagged drift, refusal of a tagged drift and of a drift with overlays, new. The round trip runs
// the real regen on temporary copies of committed tables: github-actions/check-pinned-actions (untagged)
// gets a deleted and a corrupted case, both are restored byte-identical and listed, and a third regen
// writes nothing; github-actions/lint-workflow gets a corrupted case tagged (o), which is refused with
// exit 1 and left unmodified. The committed fixtures are never written: the regen runs with
// SKILL_GOLDEN_OUT pointing at the copy.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { SCRIPTS } from "./lib/skill-scripts-cases.ts";
import { reconcileCase } from "./lib/skill-scripts-golden-reconcile.ts";
import type { GoldenFiles } from "./lib/skill-scripts-golden.ts";
import type { SkillCase } from "./lib/skill-scripts-observe.ts";

const REGEN = path.resolve(import.meta.dirname, "lib", "skill-scripts-golden-regen.ts");
const COMMITTED = path.resolve(import.meta.dirname, "fixtures", "skill-scripts");
const UNTAGGED_TABLE = "github-actions/check-pinned-actions";
const TAGGED_TABLE = "github-actions/lint-workflow";
const TAGGED_CASE = "file-actionlint-killed";

const SAME = { "status.golden": "0\n", "stdout.golden": "x\n", "stderr.golden": "" };
const golden = (files: Readonly<Record<string, string>>): GoldenFiles =>
  new Map(Object.entries(files));
const UNTAGGED: SkillCase = { name: "case-a", script: UNTAGGED_TABLE };
const TAGGED: SkillCase = { name: "case-t", script: UNTAGGED_TABLE, deviation: "(o)" };

describe("reconcileCase (pure decision)", () => {
  test("keeps a case whose entry matches the stored set", () => {
    assert.deepEqual(reconcileCase(UNTAGGED, golden(SAME), golden(SAME)), {
      action: "keep",
      lines: [],
    });
  });

  test("rewrites an untagged drift without overlays from the entry", () => {
    const stored = golden({ ...SAME, "stdout.golden": "old\n" });
    assert.deepEqual(reconcileCase(UNTAGGED, stored, golden(SAME)), {
      action: "rewrite",
      lines: [`REWRITTEN ${UNTAGGED_TABLE}/case-a: stdout.golden`],
    });
  });

  test("refuses a tagged drift and names the case and the overlay mode", () => {
    const stored = golden({ ...SAME, "stdout.golden": "old\n" });
    const result = reconcileCase(TAGGED, stored, golden(SAME));
    assert.equal(result.action, "refuse");
    assert.equal(result.lines.length, 1);
    assert.ok(result.lines[0]?.startsWith(`REFUSED ${UNTAGGED_TABLE}/case-t: `), result.lines[0]);
    assert.ok(result.lines[0]?.includes("SKILL_GOLDEN_OVERLAYS=1"), result.lines[0]);
  });

  test("refuses an untagged drift of a case that stores overlays", () => {
    const stored = golden({ ...SAME, "stdout.overlay.golden": "y\n" });
    assert.equal(reconcileCase(UNTAGGED, stored, golden(SAME)).action, "refuse");
  });

  test("keeps a tagged case whose overlay is the entry's output", () => {
    const stored = golden({ ...SAME, "stdout.golden": "old\n", "stdout.overlay.golden": "x\n" });
    assert.deepEqual(reconcileCase(TAGGED, stored, golden(SAME)), { action: "keep", lines: [] });
  });

  test("records an untagged case with nothing stored as NEW", () => {
    assert.deepEqual(reconcileCase(UNTAGGED, new Map(), golden(SAME)), {
      action: "new",
      lines: [`NEW ${UNTAGGED_TABLE}/case-a`],
    });
  });

  test("refuses a tagged case with nothing stored", () => {
    assert.equal(reconcileCase(TAGGED, new Map(), golden(SAME)).action, "refuse");
  });
});

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** A temporary golden root holding a copy of one committed table, under the `<skill>/<script>` layout. */
function copyTable(table: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-scripts-reconcile-"));
  dirs.push(root);
  fs.cpSync(path.join(COMMITTED, table), path.join(root, table), { recursive: true });
  return root;
}

/** Every file under `dir` by its `/`-separated path, with its bytes. */
function snapshot(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (at: string, rel: string): void => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const next = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(at, entry.name), next);
      else out.set(next, fs.readFileSync(path.join(at, entry.name)));
    }
  };
  walk(dir, "");
  return out;
}

/** Runs the base regen on `table` with its goldens under `root`; the test runner's context is withheld. */
function regen(root: string, table: string) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SKILL_GOLDEN_REGEN: "1",
    SKILL_GOLDEN_OUT: root,
  };
  delete env["NODE_TEST_CONTEXT"];
  delete env["SKILL_GOLDEN_OVERLAYS"];
  return spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", REGEN, table],
    { encoding: "utf8", env },
  );
}

describe("base regeneration round trip on temporary copies", () => {
  test("the tables have the tags the round trip assumes", () => {
    const tableCases = (script: string): readonly SkillCase[] => {
      const entry = SCRIPTS.find((s) => s.script === script);
      assert.ok(entry, script);
      return entry.cases;
    };
    assert.ok(tableCases(UNTAGGED_TABLE).every((c) => c.deviation === undefined));
    assert.ok(
      tableCases(TAGGED_TABLE).some((c) => c.name === TAGGED_CASE && c.deviation === "(o)"),
    );
  });

  test("a deleted and a corrupted untagged case are restored byte-identical and listed; a third regen writes nothing", () => {
    const root = copyTable(UNTAGGED_TABLE);
    const table = path.join(root, UNTAGGED_TABLE);
    const committed = snapshot(path.join(COMMITTED, UNTAGGED_TABLE));

    const first = regen(root, UNTAGGED_TABLE);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout, "golden unchanged\n");
    assert.deepEqual(snapshot(table), committed);

    fs.rmSync(path.join(table, "hex-39"), { recursive: true });
    fs.writeFileSync(path.join(table, "dash-form", "stdout.golden"), "corrupted\n");

    const second = regen(root, UNTAGGED_TABLE);
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(second.stdout.trimEnd().split("\n").sort(), [
      `NEW ${UNTAGGED_TABLE}/hex-39`,
      `REWRITTEN ${UNTAGGED_TABLE}/dash-form: stdout.golden`,
    ]);
    assert.deepEqual(snapshot(table), committed);

    const third = regen(root, UNTAGGED_TABLE);
    assert.equal(third.status, 0, third.stderr);
    assert.equal(third.stdout, "golden unchanged\n");
    assert.deepEqual(snapshot(path.join(COMMITTED, UNTAGGED_TABLE)), committed);
  });

  test("a corrupted tagged case is refused with exit 1 and left unmodified", () => {
    const root = copyTable(TAGGED_TABLE);
    const table = path.join(root, TAGGED_TABLE);
    fs.writeFileSync(path.join(table, TAGGED_CASE, "stdout.golden"), "corrupted\n");
    const before = snapshot(table);

    const run = regen(root, TAGGED_TABLE);
    assert.equal(run.status, 1, run.stderr);
    assert.ok(run.stdout.startsWith(`REFUSED ${TAGGED_TABLE}/${TAGGED_CASE}: `), run.stdout);
    assert.equal(run.stdout.trimEnd().split("\n").length, 1, run.stdout);
    assert.deepEqual(snapshot(table), before);
  });
});
