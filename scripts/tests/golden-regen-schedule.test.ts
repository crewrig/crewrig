// golden-regen-schedule.test.ts — how a golden-regen shard runs its families (issue #2321, step 3; split from
// golden-regen-shards.test.ts, which keeps the shard table and the entry point). Two copies of the tree at once,
// one family at a time on each, the verdicts that name a dead or changed family, and runFamily's own outcomes (a
// timeout, a signal, an exit code). The scheduling tests run on fake copies and fake families
// (golden-regen-helpers.ts); runFamily runs a short child process.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  changedVerdict,
  COPIES,
  type CopyOps,
  deadVerdict,
  type Family,
  runFamiliesInCopies,
  runFamily,
} from "./lib/golden-regen-copies.ts";
import { fakeCopies, NODE_ARGS, PASS } from "./lib/golden-regen-helpers.ts";

describe("the scheduling of a shard: two copies at once, one family at a time on each", () => {
  const FAMILY_IDS = ["a", "b", "c", "d"];
  const ids = (families: readonly Family[]): string[] => families.map((family) => family.id);
  const families: Family[] = FAMILY_IDS.map((id) => ({ id, env: {}, args: [] }));

  it("runs the families on COPIES copies at once, one family at a time on each copy", async () => {
    const { ops, probe } = fakeCopies(PASS, () => 15);

    const reports = await runFamiliesInCopies(families, COPIES, ops);

    assert.equal(COPIES, 2);
    assert.equal(probe.made.length, COPIES);
    assert.equal(probe.maxAtOnce, COPIES, "both copies were busy at once");
    assert.equal(probe.maxPerCopy, 1, "a copy ran two families at once");
    assert.deepEqual(ids(reports.map((report) => report.family)), FAMILY_IDS);
    assert.ok(reports.every((report) => report.failure === undefined));
  });

  it("reports in the order of the table, whatever order the families finish in", async () => {
    const delays: Record<string, number> = { a: 60, b: 40, c: 20, d: 5 };
    const { ops } = fakeCopies(PASS, (id) => delays[id] ?? 0);

    const reports = await runFamiliesInCopies(families, COPIES, ops);

    assert.deepEqual(ids(reports.map((report) => report.family)), FAMILY_IDS);
  });

  it("a dead family does not stop the others, and its failure is named", async () => {
    const { ops, probe } = fakeCopies(
      (id) => (id === "b" ? { failure: deadVerdict("exit 1"), tail: "boom" } : PASS()),
      () => 5,
    );

    const reports = await runFamiliesInCopies(families, COPIES, ops);

    assert.deepEqual([...probe.ran].sort(), FAMILY_IDS, "every family ran");
    assert.deepEqual(
      reports.map((report) => report.failure),
      [undefined, "dead (exit 1)", undefined, undefined],
    );
    assert.equal(reports[1]?.tail, "boom");
  });

  it("a family that changes files fails with the files named, and the others run", async () => {
    const { ops, probe } = fakeCopies(
      (id) => ({
        failure: id === "c" ? changedVerdict(["golden/x.json", "golden/y.json"]) : undefined,
        tail: "",
      }),
      () => 5,
    );

    const reports = await runFamiliesInCopies(families, COPIES, ops);

    assert.deepEqual([...probe.ran].sort(), FAMILY_IDS, "every family ran");
    assert.equal(reports[2]?.failure, "would change golden/x.json, golden/y.json");
    assert.deepEqual(
      reports.filter((report) => report.failure !== undefined).map((report) => report.family.id),
      ["c"],
    );
  });

  it("a family that throws is reported as dead, and the others run", async () => {
    const base = fakeCopies(PASS, () => 5);
    const ops: CopyOps = {
      ...base.ops,
      run: async (family, dir) => {
        if (family.id === "b") {
          base.probe.ran.push(family.id);
          throw new Error("the process could not start");
        }
        return base.ops.run(family, dir);
      },
    };

    const reports = await runFamiliesInCopies(families, COPIES, ops);

    assert.equal(reports[1]?.failure, "dead (the process could not start)");
    assert.deepEqual(
      reports.filter((report) => report.failure === undefined).map((report) => report.family.id),
      ["a", "c", "d"],
    );
  });

  it("every copy is restored after each family and removed at the end", async () => {
    const { ops, probe } = fakeCopies(PASS, () => 5);

    await runFamiliesInCopies(families, COPIES, ops);

    assert.equal(probe.restored.length, FAMILY_IDS.length, "one restore per family");
    assert.deepEqual([...probe.removed].sort(), [...probe.made].sort(), "every copy is removed");
  });

  it("a copy that cannot be made fails the run, after the others have run and every copy is removed", async () => {
    const { ops, probe } = fakeCopies(PASS, () => 5, 1);

    await assert.rejects(runFamiliesInCopies(families, COPIES, ops), /no room for a copy/);

    assert.deepEqual([...probe.ran].sort(), FAMILY_IDS, "the first copy ran every family");
    assert.deepEqual(probe.removed, ["copy-0"], "the copy that was made is removed");
  });

  it("names the dead and the changed verdicts as the selftest prints them", () => {
    assert.equal(deadVerdict("exit 3"), "dead (exit 3)");
    assert.equal(changedVerdict([]), undefined);
    const many = Array.from({ length: 12 }, (_, i) => `f${i}`);
    assert.equal(changedVerdict(many), `would change ${many.slice(0, 10).join(", ")} and 2 more`);
  });
});

describe("runFamily: a family that is killed or runs past its limit says so in one phrase", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "golden-regen-family-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const probe = (script: string): Family => {
    return { id: "probe", env: {}, args: [...NODE_ARGS, "-e", script] };
  };

  it("a family that runs past its limit fails with the limit, not with the standard error it wrote", async () => {
    const outcome = await runFamily(
      probe('process.stderr.write("x".repeat(4096)); setTimeout(() => {}, 5000);'),
      dir,
      500,
    );

    assert.equal(outcome.failure, "dead (timed out after 500 ms)");
  });

  it("a family killed by a signal fails with the signal", async () => {
    const outcome = await runFamily(probe('process.kill(process.pid, "SIGKILL");'), dir);

    assert.equal(outcome.failure, "dead (killed by SIGKILL)");
  });

  it("a family that exits non-zero still fails with its exit code", async () => {
    const outcome = await runFamily(probe("process.exit(3);"), dir);

    assert.equal(outcome.failure, "dead (exit 3)");
  });
});
