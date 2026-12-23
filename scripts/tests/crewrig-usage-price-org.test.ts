// crewrig-usage-price-org.test.ts — `usage price` takes the organization's `model-prices.org.json` into account, through the
// launcher, from the extracted archive with a temporary HOME (spec 0320 R14, R18; spec 0315 R16, R17, R23; spec 0319 R2 to
// R4, R6). Offline: the primary list is a pinned fixture, no price list or exchange rate is fetched, and `--cross-check`
// (which fetches a third-party list) is not run here. The organization directory is never written.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, describe, test } from "node:test";
import { REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { digestTree, requireIsolation, type RuntimeWorld } from "./lib/runtime-rig.ts";
import { usageWorld } from "./lib/usage-family-rig.ts";
import {
  TABLE_FILE,
  orgDirOf,
  pinPrimary,
  priceLines,
  recordFor,
  seedRecords,
  sha256Of,
  validTableText,
} from "./lib/usage-price-org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
before(() => requireIsolation(rigs));

const WINDOWS = process.platform === "win32";
const PERIOD = ["--period", "2026-12"];
const EPSILON = 1e-12;

/** The records of the fixture: one per resolution step, and the two copilot cases. */
function fixtureRecords() {
  return [
    recordFor("claude-sonnet-5", { session: "s-exact", idem: "k-exact" }),
    recordFor("org-only-1", { session: "s-added", idem: "k-added" }),
    recordFor("claude-opus-fixture", { session: "s-primary", idem: "k-primary" }),
    recordFor("claude-opus-9", { session: "s-family", idem: "k-family" }),
    recordFor("no-such-model", { session: "s-unpriced", idem: "k-unpriced" }),
    recordFor("claude-sonnet-5", {
      cli: "copilot-cli",
      session: "s-legacy",
      idem: "k-legacy",
    }),
    recordFor("claude-sonnet-5", {
      cli: "copilot-cli",
      session: "s-aiu",
      idem: "k-aiu",
      raw: { total_nano_aiu: 2e9, request_multiplier: 1 },
    }),
  ];
}

/** A world with the pinned primary list and the fixture records; `org` is the organization directory of the run. */
async function fixture() {
  const { world, env } = await usageWorld(rigs, servers);
  pinPrimary(env.CREWRIG_USAGE_ROOT as string);
  await seedRecords(world, env, fixtureRecords());
  return { world, env };
}

/** The price line of one model in one CLI. */
function lineOf(lines: Record<string, unknown>[], modelId: string, cli = "claude-code") {
  const found = lines.find((line) => line.modelId === modelId && line.cli === cli);
  assert.ok(found, `no price line for ${modelId} (${cli})`);
  return found;
}

function amountOf(line: Record<string, unknown>): number {
  assert.equal(typeof line.amountUsd, "number", JSON.stringify(line));
  return line.amountUsd as number;
}

/** Run `usage price` with the period, the organization directory and any extra arguments. */
async function price(
  world: RuntimeWorld,
  env: Record<string, string | undefined>,
  args: readonly string[],
  cwd?: string,
) {
  return world.run(["usage", "price", ...args], { env, cwd });
}

describe("R14: a table entry that shares an identifier with the primary list is the one a price is computed from", () => {
  test("org-exact: the organization rates replace the primary rates, and the step and the source are recorded", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "org-exact", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const line = lineOf(priceLines(run.stdout), "claude-sonnet-5");
    assert.equal(line.resolution && (line.resolution as { step: string }).step, "org-exact");
    assert.equal((line.resolution as { source: string }).source, "org");
    assert.ok(Math.abs(amountOf(line) - 0.0035) < EPSILON, `amount ${amountOf(line)}`);
  });

  test("org-added: an identifier only the table declares is priced from it", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "org-added", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const line = lineOf(priceLines(run.stdout), "org-only-1");
    assert.equal((line.resolution as { step: string }).step, "org-added");
    assert.equal((line.resolution as { source: string }).source, "org");
    assert.ok(Math.abs(amountOf(line) - 0.0004) < EPSILON, `amount ${amountOf(line)}`);
  });

  test("exact: an identifier only the primary list declares keeps the primary rates", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "exact", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const line = lineOf(priceLines(run.stdout), "claude-opus-fixture");
    assert.equal((line.resolution as { step: string }).step, "exact");
    assert.equal((line.resolution as { source: string }).source, "primary");
    assert.ok(Math.abs(amountOf(line) - 0.007) < EPSILON, `amount ${amountOf(line)}`);
  });

  test("family: a longer identifier resolves to the primary family entry, recorded as family", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "family", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const line = lineOf(priceLines(run.stdout), "claude-opus-9");
    assert.equal((line.resolution as { step: string }).step, "family");
    assert.equal((line.resolution as { source: string }).source, "primary");
    assert.equal(line.priceLabel, "~claude-opus-fixture");
    assert.ok(Math.abs(amountOf(line) - 0.007) < EPSILON, `amount ${amountOf(line)}`);
  });

  test("unpriced: no table and no primary entry gives no amount, never zero", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "unpriced", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const line = lineOf(priceLines(run.stdout), "no-such-model");
    assert.equal(line.unpriced, true);
    assert.equal(line.amountUsd, null);
    assert.equal((line.resolution as { step: string }).step, "unpriced");
  });
});

describe("R14: provenance names the table, copilot.plan and copilot.aiuRateUsd are honoured", () => {
  test("a price computed with a table carries the file name and the SHA-256 of the table bytes", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "provenance", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const line = lineOf(priceLines(run.stdout), "org-only-1");
    assert.deepEqual(line.orgTable, { file: TABLE_FILE, sha256: sha256Of(validTableText()) });
  });

  test("copilot.plan marks a copilot price as a legacy-plan reference, and copilot.aiuRateUsd prices an AIU record", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "copilot", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const lines = priceLines(run.stdout);
    const legacy = lines.find(
      (line) =>
        (line.copilot as { legacyPlanReference?: boolean } | undefined)?.legacyPlanReference ===
        true,
    );
    assert.ok(legacy, run.stdout);
    assert.equal((legacy.copilot as { caveat: string }).caveat, "legacy-plan-reference-price");
    const aiu = lines.find(
      (line) => (line.copilot as { firstParty?: boolean })?.firstParty === true,
    );
    assert.ok(aiu, run.stdout);
    assert.ok(Math.abs(amountOf(aiu) - 0.02) < EPSILON, `amount ${amountOf(aiu)}`);
  });

  test("the roll-up uses the table too: the organization-added record is priced, the unknown one is not", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "rollup", validTableText());
    const absent = await price(world, env, [...PERIOD, "--rollup"], orgDirOf(world, "rollup-none"));
    const run = await price(world, env, [...PERIOD, "--rollup", "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const unpriced = (text: string): number =>
      (JSON.parse(text) as { byFidelity: Record<string, { unpricedCount: number }> }).byFidelity[
        "per-request"
      ]?.unpricedCount ?? -1;
    assert.equal(unpriced(run.stdout), 1, run.stdout);
    assert.equal(unpriced(absent.stdout), 2, absent.stdout);
  });
});

describe("R17 and R23: an absent, empty or malformed table", () => {
  test("absent: the primary list alone, exit 0, the one line on standard error and JSON lines on standard output", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "absent");
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    assert.match(run.stderr, /absent organization overlay model-prices\.org\.json/);
    assert.doesNotMatch(run.stdout, /absent/);
    const line = lineOf(priceLines(run.stdout), "claude-sonnet-5");
    assert.equal((line.resolution as { step: string }).step, "exact");
    assert.equal(line.orgTable, undefined);
  });

  test("empty (whitespace only): the same as absent", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "empty", " \n\t\n");
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    assert.match(run.stderr, /absent organization overlay model-prices\.org\.json/);
  });

  for (const [name, text, reason] of [
    ["not valid JSON", "{", /not valid JSON/],
    ["a root that is not an object", "[]", /the root is not an object/],
    ["entries that is not an object", '{"entries": []}', /entries is not an object/],
    ["copilot that is not an object", '{"copilot": 1}', /copilot is not an object/],
  ] as const) {
    test(`malformed (${name}): exit 1 naming the file, nothing on standard output`, async () => {
      const { world, env } = await fixture();
      const org = orgDirOf(world, `malformed-${name.split(" ")[0]}`, text);
      const run = await price(world, env, [...PERIOD, "--org-dir", org]);
      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /model-prices\.org\.json: /);
      assert.match(run.stderr, reason);
      assert.equal(run.stdout, "");
    });
  }

  test(
    "a link out of the organization directory is refused, naming the file, and nothing is read through it",
    { skip: WINDOWS && "a file link needs developer mode on Windows" },
    async () => {
      const { world, env } = await fixture();
      const org = orgDirOf(world, "escaping");
      const outside = path.join(world.rig.root, "outside-prices.json");
      fs.writeFileSync(outside, validTableText());
      fs.symlinkSync(outside, path.join(org, TABLE_FILE));
      const run = await price(world, env, [...PERIOD, "--org-dir", org]);
      assert.equal(run.code, 1, run.out);
      assert.match(
        run.stderr,
        /model-prices\.org\.json is a link that resolves outside the organization directory/,
      );
      assert.equal(run.stdout, "");
    },
  );

  test("a table larger than 1 MiB is refused: exit 1 naming the file and the limit, nothing on standard output", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "oversized", `{}${" ".repeat(1024 * 1024)}`);
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /model-prices\.org\.json: is larger than 1048576 bytes/);
    assert.equal(run.stdout, "");
  });

  test("a table of exactly 1 MiB is read: exit 0, the table is used and no size or absence line is written", async () => {
    const { world, env } = await fixture();
    const body = '{"entries": {}}';
    const org = orgDirOf(world, "at-limit", body + " ".repeat(1024 * 1024 - body.length));
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stderr, /larger|absent/);
    const line = lineOf(priceLines(run.stdout), "claude-sonnet-5");
    assert.equal((line.resolution as { step: string }).step, "exact");
  });
});

/** A world whose records alias a primary entry to an organization target, and the reverse, next to their targets. */
async function aliasFixture() {
  const { world, env } = await usageWorld(rigs, servers);
  pinPrimary(env.CREWRIG_USAGE_ROOT as string);
  await seedRecords(world, env, [
    recordFor("ref-to-primary", { session: "s-alias-primary", idem: "k-alias-primary" }),
    recordFor("pointer-to-org", { session: "s-alias-org", idem: "k-alias-org" }),
    recordFor("claude-opus-fixture", { session: "s-opus", idem: "k-opus" }),
    recordFor("org-only-1", { session: "s-only", idem: "k-only" }),
  ]);
  return { world, env };
}

describe("R14: resolution.source follows an alias, and a table changed between its check and its read is refused", () => {
  test("an organization entry that aliases a primary target: the price is the target's, and the source is primary", async () => {
    const { world, env } = await aliasFixture();
    const org = orgDirOf(world, "alias-org-to-primary", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const lines = priceLines(run.stdout);
    const line = lineOf(lines, "ref-to-primary");
    const resolution = line.resolution as { step: string; entryKey: string; source: string };
    assert.equal(resolution.step, "alias");
    assert.equal(resolution.entryKey, "claude-opus-fixture");
    assert.equal(resolution.source, "primary");
    const target = lineOf(lines, "claude-opus-fixture");
    assert.ok(Math.abs(amountOf(line) - amountOf(target)) < EPSILON, `amount ${amountOf(line)}`);
  });

  test("a primary entry that aliases an organization target: the price is the target's, and the source is org", async () => {
    const { world, env } = await aliasFixture();
    const org = orgDirOf(world, "alias-primary-to-org", validTableText());
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    const lines = priceLines(run.stdout);
    const line = lineOf(lines, "pointer-to-org");
    const resolution = line.resolution as { step: string; entryKey: string; source: string };
    assert.equal(resolution.step, "alias");
    assert.equal(resolution.entryKey, "org-only-1");
    assert.equal(resolution.source, "org");
    const target = lineOf(lines, "org-only-1");
    assert.ok(Math.abs(amountOf(line) - amountOf(target)) < EPSILON, `amount ${amountOf(line)}`);
  });

  test("a table changed between its check and its read is refused: exit 1, the table named, and no price", async () => {
    // The launcher hands the worker the identity its check computed (--org-table-sha256). The worker reads the file
    // again: the same identity on unchanged bytes prices, and once the bytes change the read refuses. The worker is the
    // checkout's scripts/lib/usage-price/cli.js, the same source the archive ships.
    const { world, env } = await aliasFixture();
    const org = orgDirOf(world, "changed", validTableText());
    const file = path.join(org, TABLE_FILE);
    const checked = sha256Of(validTableText());
    const worker = path.join(REPO, "scripts", "lib", "usage-price", "cli.js");
    const childEnv = Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    const args = [worker, ...PERIOD, "--org-table", file, "--org-table-sha256", checked];
    const same = spawnSync(process.execPath, args, { env: childEnv, encoding: "utf8" });
    assert.equal(same.status, 0, same.stderr);
    assert.ok(priceLines(same.stdout).length > 0, same.stdout);
    fs.writeFileSync(file, `${validTableText()}\n`);
    const stale = spawnSync(process.execPath, args, { env: childEnv, encoding: "utf8" });
    assert.equal(stale.status, 1, stale.stdout);
    assert.match(stale.stderr, /model-prices\.org\.json changed between its check and its read/);
    assert.equal(stale.stdout, "");
  });
});

describe("R14: --org-dir, the working directory, and the usage errors", () => {
  test("--org-dir is read; without it the working directory is read; a directory with no table is absent", async () => {
    const { world, env } = await fixture();
    const withTable = orgDirOf(world, "with-table", validTableText());
    const without = orgDirOf(world, "without-table");
    const byOption = await price(world, env, [...PERIOD, "--org-dir", withTable], without);
    const byCwd = await price(world, env, PERIOD, withTable);
    const cwdAbsent = await price(world, env, PERIOD, without);
    const stepOf = (stdout: string): unknown =>
      (lineOf(priceLines(stdout), "org-only-1").resolution as { step: string }).step;
    assert.equal(stepOf(byOption.stdout), "org-added");
    assert.equal(stepOf(byCwd.stdout), "org-added");
    assert.equal(stepOf(cwdAbsent.stdout), "unpriced");
  });

  test("usage errors are exit 2 with a message and nothing written: repeated, without a value, unknown, or in the `=` form", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "usage-errors", validTableText());
    const cases: [string[], RegExp][] = [
      [[...PERIOD, "--org-dir", org, "--org-dir", org], /--org-dir is given twice/],
      [[...PERIOD, "--org-dir"], /--org-dir needs a value/],
      [[...PERIOD, "--org-dir", "--session"], /--org-dir needs a value/],
      [[...PERIOD, `--org-dir=${org}`], /option not accepted/],
      [[...PERIOD, "--org-table", org], /option not accepted/],
    ];
    for (const [args, message] of cases) {
      const run = await price(world, env, args);
      assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
      assert.match(run.stderr, message);
      assert.equal(run.stdout, "");
    }
  });

  test("an --org-dir that names no directory is exit 1 and the path is named", async () => {
    const { world, env } = await fixture();
    const missing = path.join(world.rig.root, "no-such-directory");
    const run = await price(world, env, [...PERIOD, "--org-dir", missing]);
    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, /--org-dir names no directory: .*no-such-directory/);
    assert.equal(run.stdout, "");
  });

  test("the other subcommands and families still refuse --org-dir with the same message, exit 2", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "refused", validTableText());
    for (const args of [
      ["usage", "query", "--org-dir", org],
      ["usage", "task", "show", "--org-dir", org],
      ["usage", "dashboard", "report", "--org-dir", org],
      ["mempalace", "status", "--org-dir", org],
    ]) {
      const run = await world.run(args, { env });
      assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
      assert.match(run.stderr, /--org-dir is not accepted/);
    }
  });
});

describe("R5, R9 and R6: nothing is written in the organization directory, no refresh is blocked, the task form is never named", () => {
  test("a run with a table writes nothing in the organization directory", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "read-only", validTableText());
    const before = digestTree(org);
    const run = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(run.code, 0, run.out);
    assert.equal(digestTree(org), before);
    assert.deepEqual(fs.readdirSync(org), [TABLE_FILE]);
  });

  test("the refresh modes name no table: the worker reads none, so a malformed table does not block them", async () => {
    // The launcher cannot run a refresh offline (it reaches the network), so the worker's decision is asserted directly.
    // Loaded here, so that a tree without the worker fails this case alone and not the whole file.
    const { priceOrgArguments } = await import("../lib/crewrig-cli/runtime/usage-price-org.ts");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-price-org-"));
    try {
      fs.writeFileSync(path.join(dir, TABLE_FILE), "{");
      assert.deepEqual(priceOrgArguments(["--refresh-fx", "--org-dir", dir], dir), {
        ok: true,
        args: ["--refresh-fx"],
        absent: false,
      });
      const priced = priceOrgArguments(["--period", "2026-12", "--org-dir", dir], dir);
      assert.equal(priced.ok, false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("no message of the launcher form names the task form", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "no-task", validTableText());
    const outputs = [
      (await price(world, env, [...PERIOD, "--org-dir", org])).out,
      (await price(world, env, [...PERIOD, "--org-dir", path.join(world.rig.root, "missing")])).out,
      (await price(world, env, [...PERIOD, "--org-dir"])).out,
    ];
    for (const out of outputs) assert.doesNotMatch(out, /\btask\b/);
  });
});

describe("stored prices: a price computed before the table changed is computed again", () => {
  test("a price stored without a table is recomputed once the table declares its identifier", async () => {
    const { world, env } = await fixture();
    const org = orgDirOf(world, "stored");
    const first = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(
      (lineOf(priceLines(first.stdout), "org-only-1").resolution as { step: string }).step,
      "unpriced",
    );
    fs.writeFileSync(path.join(org, TABLE_FILE), validTableText());
    const second = await price(world, env, [...PERIOD, "--org-dir", org]);
    assert.equal(second.code, 0, second.out);
    const line = lineOf(priceLines(second.stdout), "org-only-1");
    assert.equal((line.resolution as { step: string }).step, "org-added");
    assert.ok(Math.abs(amountOf(line) - 0.0004) < EPSILON);
  });
});
