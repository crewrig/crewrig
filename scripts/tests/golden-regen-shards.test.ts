// Tests for the shard table of scripts/tests/lib/golden-regen-selftest.ts (issue #2321, step 3): the
// golden-regen CI job is split into three shards (golden-regen-setup, -skills, -base), and a family that
// sits in no shard would stop being checked by CI without any failure. These tests lock that the shards
// partition FAMILIES, that shardProblems reports every way a table can break, that the entry point refuses
// a bad `--shard` before it runs any regeneration, and that each shard capability runs its own shard. How a
// shard schedules its families is golden-regen-schedule.test.ts (split to stay under 300 lines, no case dropped).

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ciTaskCommands } from "./lib/ci-task-commands.ts";
import { readReferenceText, REPO } from "./lib/ci-reference-fixtures.ts";
import { runEntry } from "./lib/golden-regen-helpers.ts";
import { FAMILIES, SHARDS, shardProblems } from "./lib/golden-regen-selftest.ts";
import { yamlLib } from "./lib/yaml-lib.ts";

const FAMILY_IDS = FAMILIES.map((family) => family.id);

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

describe("the setup golden suites: one regenerated, all eight checked", () => {
  const EIGHT = ["claude", "gemini", "copilot", "antigravity"].flatMap((cli) => [
    `scripts/tests/setup-golden-${cli}.test.ts`,
    `scripts/tests/setup-golden-${cli}-b.test.ts`,
  ]);

  it("the setup-golden family regenerates exactly one suite, and it is one of the eight", () => {
    const family = FAMILIES.find((entry) => entry.id === "setup-golden");
    assert.ok(family !== undefined, "the setup-golden family is missing");
    const suites = family.args.filter((arg) => arg.endsWith(".test.ts"));
    assert.equal(suites.length, 1);
    assert.ok(EIGHT.includes(suites[0] ?? ""), `${suites[0]} is not one of the eight suites`);
  });

  it("ci:setup-oracle names all eight setup golden suites", () => {
    const commands = ciTaskCommands("setup-oracle").join("\n");
    for (const suite of EIGHT) {
      assert.ok(commands.includes(suite), `ci:setup-oracle does not name ${suite}`);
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
