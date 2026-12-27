// Tests for the shard table of scripts/tests/lib/golden-regen-selftest.ts (issue #2321, step 3): the
// golden-regen CI job is split into three shards (golden-regen-setup, -skills, -base), and a family that
// sits in no shard would stop being checked by CI without any failure. These tests lock that the shards
// partition FAMILIES, that shardProblems reports every way a table can break, that the entry point refuses
// a bad `--shard` before it runs any regeneration, and that each shard capability runs its own shard.
// The entry point runs only its argument-validation paths here (exit 2 comes before any copy of the tree).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";

import { ciTaskCommands } from "./lib/ci-task-commands.ts";
import { readReferenceText, REPO } from "./lib/ci-reference-fixtures.ts";
import {
  changedVerdict,
  COPIES,
  type CopyOps,
  deadVerdict,
  FAMILIES,
  type Family,
  type FamilyOutcome,
  runFamiliesInCopies,
  SHARDS,
  shardProblems,
} from "./lib/golden-regen-selftest.ts";
import { yamlLib } from "./lib/yaml-lib.ts";

const ENTRY = path.join(REPO, "scripts", "tests", "lib", "golden-regen-selftest.ts");
const NODE_ARGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const FAMILY_IDS = FAMILIES.map((family) => family.id);

function runEntry(args: readonly string[]) {
  return spawnSync(process.execPath, [...NODE_ARGS, ENTRY, ...args], {
    cwd: REPO,
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("SHARDS covers FAMILIES", () => {
  it("places every family in exactly one shard and names no other family", () => {
    const placed = Object.values(SHARDS).flat();

    assert.deepEqual([...placed].sort(), [...FAMILY_IDS].sort());
    assert.equal(new Set(placed).size, placed.length, "a family is listed in two shards");
    assert.deepEqual(shardProblems(FAMILY_IDS, SHARDS), []);
  });

  it("has no empty shard", () => {
    for (const [name, ids] of Object.entries(SHARDS)) {
      assert.ok(ids.length > 0, `shard ${name} holds no family`);
    }
  });
});

describe("shardProblems", () => {
  const families = ["a", "b", "c"];

  it("accepts a partition", () => {
    assert.deepEqual(shardProblems(families, { one: ["a", "b"], two: ["c"] }), []);
  });

  it("reports a family in no shard", () => {
    const problems = shardProblems(families, { one: ["a"], two: ["c"] });

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /family b is in no shard/);
  });

  it("reports a family in two shards, naming both holders", () => {
    const problems = shardProblems(families, { one: ["a", "b"], two: ["b", "c"] });

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /family b is listed 2 times \(in one, two\)/);
  });

  it("reports a family listed twice in one shard", () => {
    const problems = shardProblems(families, { one: ["a", "a", "b", "c"] });

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /family a is listed 2 times/);
  });

  it("reports an unknown family id inside a shard", () => {
    const problems = shardProblems(families, { one: ["a", "b"], two: ["c", "ghost"] });

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /unknown family ghost/);
  });

  it("reports an empty shard", () => {
    const problems = shardProblems(families, { one: ["a", "b", "c"], two: [] });

    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /shard two holds no family/);
  });
});

describe("golden-regen-selftest entry point, argument errors", () => {
  const firstShard = Object.keys(SHARDS)[0] ?? "";

  it("exits 2 on an unknown shard, naming it and the known shards", () => {
    const result = runEntry(["--shard", "nope"]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown shard nope/);
    for (const name of Object.keys(SHARDS)) assert.ok(result.stderr.includes(name));
  });

  it("exits 2 when --shard is combined with a family id", () => {
    const result = runEntry(["--shard", firstShard, FAMILY_IDS[0] ?? ""]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage: --shard <name>, alone on the command line/);
  });

  it("exits 2 when a family id precedes --shard", () => {
    const result = runEntry([FAMILY_IDS[0] ?? "", "--shard", firstShard]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage: --shard/);
  });

  it("exits 2 when --shard has no value", () => {
    const result = runEntry(["--shard"]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage: --shard/);
  });

  it("exits 2 when --shard is followed by another flag", () => {
    const result = runEntry(["--shard", "--other"]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage: --shard/);
  });

  it("exits 2 on an unknown family id", () => {
    const result = runEntry(["no-such-family"]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown family no-such-family/);
  });
});

describe("each shard has its own capability and task", () => {
  const reference = yamlLib.load(readReferenceText(REPO)) as {
    capabilities: { id: string; command?: string[] }[];
  };

  for (const [shard, ids] of Object.entries(SHARDS)) {
    const capabilityId = `golden-regen-${shard}`;

    it(`${capabilityId} runs --shard ${shard} and lists exactly its families in the notice`, () => {
      const capability = reference.capabilities.find((entry) => entry.id === capabilityId);
      assert.ok(capability !== undefined, `capability ${capabilityId} is missing`);
      assert.deepEqual(capability.command, [`task ci:${capabilityId}`]);

      const commands = ciTaskCommands(capabilityId);
      const selftest = commands.filter((cmd) => cmd.includes("golden-regen-selftest.ts"));
      assert.equal(selftest.length, 1);
      assert.match(selftest[0] ?? "", new RegExp(`golden-regen-selftest\\.ts --shard ${shard}$`));

      const notice = commands.filter((cmd) => cmd.includes("linux-only-notice.ts "));
      assert.equal(notice.length, 1);
      const named = (notice[0] ?? "").split("linux-only-notice.ts ")[1]?.split(" ") ?? [];
      assert.deepEqual([...named].sort(), [capabilityId, ...ids].sort());
    });
  }
});

// The scheduling of a shard runs without Linux and without a regeneration: the copies and the families are fakes that
// record what happens to them (the real copies and families are exercised by the selftest on Linux).
describe("the scheduling of a shard: two copies at once, one family at a time on each", () => {
  const FAMILY_IDS = ["a", "b", "c", "d"];
  const ids = (families: readonly Family[]): string[] => families.map((family) => family.id);
  const families: Family[] = FAMILY_IDS.map((id) => ({ id, env: {}, args: [] }));

  interface Probe {
    readonly made: string[];
    readonly ran: string[];
    readonly restored: string[];
    readonly removed: string[];
    maxPerCopy: number;
    maxAtOnce: number;
  }

  /** Fake copies: a family takes `delay(id)` milliseconds and answers `outcome(id)`; `failMakeAt` makes that copy fail. */
  function fakeCopies(
    outcome: (id: string) => FamilyOutcome,
    delay: (id: string) => number,
    failMakeAt = -1,
  ): { ops: CopyOps; probe: Probe } {
    const probe: Probe = {
      made: [],
      ran: [],
      restored: [],
      removed: [],
      maxPerCopy: 0,
      maxAtOnce: 0,
    };
    const busy = new Map<string, number>();
    let atOnce = 0;
    const ops: CopyOps = {
      make: () => {
        if (probe.made.length === failMakeAt) throw new Error("no room for a copy");
        const dir = `copy-${probe.made.length}`;
        probe.made.push(dir);
        return dir;
      },
      run: async (family, dir) => {
        probe.ran.push(family.id);
        busy.set(dir, (busy.get(dir) ?? 0) + 1);
        probe.maxPerCopy = Math.max(probe.maxPerCopy, busy.get(dir) ?? 0);
        atOnce += 1;
        probe.maxAtOnce = Math.max(probe.maxAtOnce, atOnce);
        await new Promise((resolve) => setTimeout(resolve, delay(family.id)));
        busy.set(dir, (busy.get(dir) ?? 1) - 1);
        atOnce -= 1;
        return outcome(family.id);
      },
      restore: (dir) => void probe.restored.push(dir),
      remove: (dir) => void probe.removed.push(dir),
    };
    return { ops, probe };
  }

  const PASS = (): FamilyOutcome => ({ failure: undefined, tail: "" });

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
