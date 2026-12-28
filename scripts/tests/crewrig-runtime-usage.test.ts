// crewrig-runtime-usage.test.ts — the `usage` family from the extracted archive (spec 0319 R2, R3, R4, R5, R8, R9; the
// scenarios "usage task is the Session Start declaration of the core rules", "a usage report without a price list names
// the route" and "the dashboard cannot be written into the version cache"). The environment (R6), the drift check and
// the two-mode messages are in crewrig-runtime-usage-env.test.ts.
//
// SAFETY (owner-approved, ticket #2236). A usage run is allowed through the launcher only with CREWRIG_USAGE_ROOT inside
// the rig, MEMPALACE_MCP_PORT and MEMPALACE_CHROMA_PORT set to ports where nothing listens, and an `--out` under the temporary
// root (assertLauncherRunIsSafe in runtime-rig.ts); `usage dashboard serve` runs only at module level, with a timeout. The
// MemPalace daemon that the inventory dials is a fake in its own process; the account's own is never reached.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { USAGE_SUBCOMMANDS } from "../lib/crewrig-cli/runtime/usage-table.ts";
import {
  CLOSED_PORT_DRAWS,
  REPO,
  closedPort,
  trackRigs,
  trackServers,
} from "./lib/launcher-rig.ts";
import { DEFAULT_DAEMON_PORTS } from "./lib/production-ports.ts";
import {
  NO_POSIX_FIXTURES,
  RLO,
  digestsOf,
  digestTree,
  filesUnder,
  newRuntimeWorld,
  requireIsolation,
  runModuleProbe,
  runUsageModuleFile,
  seedUsageRecords,
  startFakeMcp,
  tokenFileOf,
  usageEnvironment,
} from "./lib/runtime-rig.ts";
import { refusalAnswer } from "./lib/family-thread.ts";
import { DEFAULT_RECORDS, RAW, TASK_FORM, lines, usageWorld } from "./lib/usage-family-rig.ts";
import { makeRecord } from "./lib/usage-storage-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

const SUBCOMMANDS = USAGE_SUBCOMMANDS.map((sub) => sub.name);

describe("R2: the usage family refuses what its table does not hold, with exit 2, the accepted list and no write", () => {
  /**
   * Run a refusal and check what R2 and R4 say of every one: exit 2, the accepted list, nothing written, no program started.
   * The refusal runs in the warm thread unless `spawned` (one case of the table keeps its launcher process).
   */
  async function refused(
    args: readonly string[],
    accepted: RegExp,
    spawned = false,
  ): Promise<string> {
    const { world } = await shared();
    const before = digestsOf(world);

    const run = await refusalAnswer(world, ["usage", ...args], { spawned });

    assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
    assert.equal(run.stdout, "", `${args.join(" ")}: standard output`);
    assert.match(run.stderr, accepted, args.join(" "));
    assert.deepEqual(digestsOf(world), before, `${args.join(" ")} wrote something`);
    assert.deepEqual(world.stubs.calls(), [], `${args.join(" ")} started a program`);
    return run.stderr;
  }

  let cached: ReturnType<typeof usageWorld> | undefined;
  const shared = (): ReturnType<typeof usageWorld> => (cached ??= usageWorld(rigs, servers));

  test("no subcommand, an unknown one and --org-dir name the accepted subcommands", async () => {
    const message = await refused(
      [],
      /a subcommand is required\. Accepted: query, price, task/,
      true,
    );
    for (const name of SUBCOMMANDS) assert.ok(message.includes(name), name);
    await refused(["nope"], /unknown subcommand\. Accepted: query/);
    await refused(["task:set"], /unknown subcommand/);
    await refused(["query", "--org-dir", "."], /--org-dir is not accepted/);
    await refused(["dashboard", "--org-dir=."], /--org-dir is not accepted/);
  });

  test("query and price: an unknown option, a stray argument, --help, a missing value, a value that is an option, a repeat", async () => {
    for (const sub of ["query", "price"]) {
      await refused([sub, "--bogus"], /option not accepted\. Accepted: .*--session/);
      await refused([sub, "stray"], /argument not accepted/);
      await refused([sub, "--help"], /option not accepted/);
      await refused([sub, "-h"], /option not accepted/);
      await refused([sub, "--period"], /--period needs a value/);
      await refused([sub, "--period", "--rollup"], /--period needs a value/);
      await refused([sub, "--period", "2026-12", "--period", "2026-11"], /--period is given twice/);
      await refused([sub, "--rollup", "--rollup"], /--rollup is given twice/);
    }
    await refused(["price", "--currency"], /--currency needs a value/);
    await refused(
      ["price", "--refresh-pricelist", "--refresh-pricelist"],
      /--refresh-pricelist is given twice/,
    );
    await refused(["query", "--refresh-pricelist"], /option not accepted/);
    await refused(["price", "--undrained"], /option not accepted/);
  });

  test("task: a verb is required, an unknown verb, an option of another verb, a bad --asset, no value, a repeat", async () => {
    await refused(["task"], /verb is required\. Accepted: set, show, clear/);
    await refused(["task", "reset"], /verb not accepted\. Accepted: set, show, clear/);
    await refused(["task", "--session", "s"], /verb is required/);
    await refused(
      ["task", "show", "--task-key", "x"],
      /task show: option not accepted\. Accepted: --session/,
    );
    await refused(["task", "clear", "--channel", "explicit"], /option not accepted/);
    await refused(["task", "show", "extra"], /argument not accepted/);
    await refused(["task", "set", "--asset", "nocolon"], /--asset must be <kind>:<ref>/);
    await refused(["task", "set", "--asset", ":ref"], /--asset must be <kind>:<ref>/);
    await refused(["task", "set", "--asset", "kind:"], /--asset must be <kind>:<ref>/);
    await refused(["task", "set", "--channel"], /--channel needs a value/);
    await refused(
      ["task", "set", "--task-key", "a", "--task-key", "b"],
      /--task-key is given twice/,
    );
    await refused(["task", "show", "--session", "a", "--session", "b"], /--session is given twice/);
  });

  test("attribute: a verb is required, an unknown verb, an option of another verb, a bad --asset", async () => {
    await refused(["attribute"], /verb is required\. Accepted: add, list, explain/);
    await refused(["attribute", "remove"], /verb not accepted/);
    await refused(["attribute", "list", "--reason", "x"], /attribute list: option not accepted/);
    await refused(["attribute", "list", "--task-key", "x"], /option not accepted/);
    await refused(["attribute", "explain", "--session", "s"], /option not accepted/);
    await refused(["attribute", "add", "--asset", "bad"], /--asset must be <kind>:<ref>/);
    await refused(["attribute", "add", "--reason"], /--reason needs a value/);
    await refused(
      ["attribute", "list", "--period", "2026-12", "--period", "2026-11"],
      /given twice/,
    );
  });

  test("prune <cli> <YYYY-MM>: a missing or unknown cli, a bad month, --force with --unprune, a repeat, a stray argument", async () => {
    await refused(
      ["prune"],
      /<cli> is required\. Accepted: <cli> \(claude-code, gemini-cli, copilot-cli, antigravity\)/,
    );
    await refused(["prune", "--force"], /<cli> is required/);
    for (const cli of ["claude", "codex", "Claude-Code", "claude-code/../x"]) {
      await refused(["prune", cli, "2026-12"], /<cli> not accepted/);
    }
    await refused(["prune", "claude-code"], /<YYYY-MM> is required/);
    for (const month of [
      "2026-13",
      "2026-00",
      "2026-1",
      "26-01",
      "2026/01",
      "abcd-ef",
      "2026-12-01",
      "2026-012",
    ]) {
      await refused(["prune", "claude-code", month], /<YYYY-MM> must be a month, as 2026-12/);
    }
    await refused(
      ["prune", "claude-code", "2026-12", "--force", "--unprune"],
      /at most 1 of the options/,
    );
    await refused(
      ["prune", "claude-code", "2026-12", "--unprune", "--force"],
      /at most 1 of the options/,
    );
    await refused(
      ["prune", "claude-code", "2026-12", "--force", "--force"],
      /--force is given twice/,
    );
    await refused(["prune", "claude-code", "2026-12", "extra"], /argument not accepted/);
    await refused(["prune", "claude-code", "2026-12", "--bogus"], /option not accepted/);
  });

  test("inventory: an unknown verb, an option of the other verb, a missing value; mirror, backfill: one option once", async () => {
    await refused(["inventory", "purge"], /verb not accepted\. Accepted: list, delete\./);
    await refused(["inventory", "list", "--commit"], /inventory list: option not accepted/);
    await refused(["inventory", "--confirm-count", "3"], /option not accepted/);
    await refused(["inventory", "delete", "--confirm-count"], /--confirm-count needs a value/);
    await refused(["inventory", "list", "--wing", "a", "--wing", "b"], /--wing is given twice/);
    await refused(["mirror", "--reconcile", "--reconcile"], /--reconcile is given twice/);
    await refused(["mirror", "--bogus"], /option not accepted\. Accepted: --reconcile/);
    await refused(["mirror", "extra"], /argument not accepted/);
    await refused(
      ["backfill", "--reset-cursors", "--reset-cursors"],
      /--reset-cursors is given twice/,
    );
    await refused(["backfill", "--bogus"], /option not accepted\. Accepted: --reset-cursors/);
  });

  test("drain takes no argument at all: an option, a word and --help are refused", async () => {
    for (const arg of ["--bogus", "extra", "--help", "-h", "--budget", "0"]) {
      await refused(
        ["drain", arg],
        /option not accepted\. Accepted: none|argument not accepted\. Accepted: none/,
      );
    }
  });

  test("dashboard: an unknown verb, --help, an option of the other verb, an empty --out, a missing --port value", async () => {
    await refused(
      ["dashboard", "export"],
      /verb not accepted\. Accepted: serve, report, or no verb \(page\)/,
    );
    await refused(["dashboard", "--help"], /dashboard: option not accepted/);
    await refused(["dashboard", "--json"], /dashboard: option not accepted/);
    await refused(["dashboard", "report", "--out", "x"], /dashboard report: option not accepted/);
    await refused(["dashboard", "--out", ""], /--out needs a path, and the path is empty/);
    await refused(["dashboard", "--out"], /--out needs a value/);
    await refused(["dashboard", "serve", "--port"], /--port needs a value/);
    await refused(["dashboard", "serve", "--out", "x"], /dashboard serve: option not accepted/);
    await refused(["dashboard", "serve", "--port", "1", "--port", "2"], /--port is given twice/);
    await refused(["dashboard", "report", "--json", "--json"], /--json is given twice/);
    await refused(
      ["dashboard", "--period", "2026-12", "--period", "2026-11"],
      /--period is given twice/,
    );
  });
});

describe("R2: each row of the table is pinned against the usage text of the entry it replaces and against the module itself", () => {
  /** The `--option` tokens of the header comment of the task-form entry `scripts/usage-<name>.ts` (its usage text). */
  function usageTextOptions(name: string): Set<string> {
    const text = fs
      // test-select: loads scripts/usage-*.ts
      .readFileSync(path.join(REPO, "scripts", `usage-${name}.ts`), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("//"))
      .join("\n");
    const found = new Set(text.match(/--[a-z][a-z-]*/g) ?? []);
    found.delete("--disable-warning");
    return found;
  }

  const tableOptions = (sub: (typeof USAGE_SUBCOMMANDS)[number]): Set<string> =>
    new Set(
      [...sub.options, ...(sub.verbs ?? []).flatMap((verb) => verb.options)].map(
        (option) => option.name,
      ),
    );

  /** Spec 0320 R14: `--org-dir` of `usage price` is a launcher-only option; the worker takes it out before the module runs. */
  const LAUNCHER_ONLY = new Set(["--org-dir"]);

  for (const sub of USAGE_SUBCOMMANDS) {
    // test-select: loads scripts/usage-*.ts
    test(`${sub.name}: the options of the table are exactly the options of the usage text of scripts/usage-${sub.name}.ts`, () => {
      const table = [...tableOptions(sub)].filter((option) => !LAUNCHER_ONLY.has(option));
      assert.deepEqual(table.sort(), [...usageTextOptions(sub.name)].sort());
    });
  }

  /** The module of each subcommand and verb, relative to scripts/lib (the worker's own table), and a valid companion value. */
  const MODULES: Record<string, string> = {
    query: "usage-store/query.js",
    price: "usage-price/cli.js",
    task: "usage-store/declaration.js",
    attribute: "usage-store/ledger.js",
    prune: "usage-store/prune.js",
    mirror: "usage-store/mirror.js",
    drain: "usage-store/journal.js",
    dashboard: "usage-dashboard/cli.js",
    backfill: "usage-capture/backfill.js",
  };
  const VALUES: Record<string, string> = {
    "--session": "s1",
    "--agent": "a1",
    "--parent": "p1",
    "--period": "2026-12",
    "--cli": "claude-code",
    "--task-key": "2236",
    "--asset": "issue:2236",
    "--fidelity": "per-request",
    "--currency": "USD",
    "--channel": "explicit",
    "--reason": "a fixture reason",
    "--author": "fixture",
    "--record": "abc",
    "--from": "2026-12-01",
    "--to": "2026-12-31",
    "--model": "claude-sonnet-5",
    "--bucket": "day",
    "--sha": "0123456789abcdef0123456789abcdef01234567",
  };
  /** These options reach the network when the module reads them: the usage text pins them, the module is not run with them. */
  const NETWORK = new Set(["--refresh-pricelist", "--refresh-fx", "--fx-mirror", "--cross-check"]);
  const UNRECOGNISED =
    /unrecogni[sz]ed|unknown (option|argument|flag)|unexpected argument|invalid option|bad option/i;
  /** An option that no module knows: the module refuses it by name. */
  const SENTINEL = "--not-an-option-of-any-module";
  /**
   * The modules that do not refuse an unknown option (prune.js, mirror.js and backfill.js look for their own options in
   * argv and ignore the rest): each of their options keeps its own call, since SENTINEL would not be refused there.
   */
  const NAMES_NOTHING = new Set(["prune", "mirror", "backfill"]);

  test("every option of the table is accepted by the module it reaches: the module never calls it unrecognised", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const batches: Array<{ label: string; script: string; options: string[]; args: string[] }> = [];
    const probes: Array<{ label: string; script: string; args: string[] }> = [];
    for (const sub of USAGE_SUBCOMMANDS) {
      const script = MODULES[sub.name];
      if (script === undefined) continue; // inventory is the TypeScript main run in the worker itself
      const shapes = sub.verbs ?? [{ name: undefined, module: undefined, options: sub.options }];
      const positionals = (sub.positionals ?? []).map(
        (positional) => positional.values?.[0] ?? "2026-12",
      );
      for (const shape of shapes) {
        if (shape.module === "serve") continue; // a server: module level, with a timeout, in its own test
        const head = [...(shape.module === undefined ? [] : [shape.module]), ...positionals];
        const label = `${sub.name} ${shape.module ?? ""}`.replace(/\s+/g, " ").trim();
        const batch = { label, script, options: [] as string[], args: [...head] };
        for (const option of shape.options) {
          if (NETWORK.has(option.name)) continue;
          // The launcher's worker takes a launcher-only option out before the module runs (crewrig-usage-price-org.test.ts).
          if (LAUNCHER_ONLY.has(option.name)) continue;
          const value = option.takesValue ? [VALUES[option.name] ?? "x"] : [];
          if (NAMES_NOTHING.has(sub.name)) {
            probes.push({
              label: `${label} ${option.name}`,
              script,
              args: [...head, option.name, ...value],
            });
          } else {
            batch.options.push(option.name);
            batch.args.push(option.name, ...value);
          }
        }
        if (batch.options.length > 0) batches.push(batch);
      }
    }

    // A refusal of SENTINEL proves that every option before it was read: the parsers read from left to right and stop at
    // the first refusal, so an earlier refusal, for any reason, leaves SENTINEL out of stderr and fails the batch.
    const count = probes.length + batches.reduce((n, batch) => n + batch.options.length, 0);
    assert.ok(count > 60, `only ${count} options`);
    for (const batch of batches) {
      const args = [...batch.args, SENTINEL].map((arg, index, all) =>
        // a page `--out` is written into the rig, never beside the checkout
        all[index - 1] === "--out" ? path.join(world.rig.root, "page.html") : arg,
      );
      const run = await runUsageModuleFile(world, batch.script, args, env);

      assert.equal(run.code, 2, `${batch.label}: ${run.out}`);
      assert.ok(
        run.stderr.includes(SENTINEL),
        `${batch.label}: the module stopped before the end of ${batch.options.join(" ")}: ${run.out}`,
      );
    }
    for (const probe of probes) {
      const args = probe.args.map((arg, index, all) =>
        // a page `--out` is written into the rig, never beside the checkout
        all[index - 1] === "--out" ? path.join(world.rig.root, "page.html") : arg,
      );
      const run = await runUsageModuleFile(world, probe.script, args, env);

      assert.doesNotMatch(
        run.out,
        UNRECOGNISED,
        `${probe.label}: the module refuses an option of the table: ${run.out}`,
      );
      assert.notEqual(run.code, null, probe.label);
    }
  });

  test("an option that is not in the table is one the module does not know (it is refused by the module as well, where it parses)", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    for (const [script, args] of [
      ["usage-store/query.js", ["--bogus"]],
      ["usage-dashboard/cli.js", ["report", "--bogus"]],
      ["usage-store/declaration.js", ["bogus"]],
    ] as const) {
      const run = await runUsageModuleFile(world, script, args, env);

      assert.equal(run.code, 2, `${script}: ${run.out}`);
    }
  });
});

describe("scenario: usage task is the Session Start declaration of the core rules", () => {
  test("`usage task set --task-key 2236 --channel protocol` then `show`: project scope, keyed on the checkout that the command ran in", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const before = digestsOf(world);

    const set = await world.run(
      ["usage", "task", "set", "--task-key", "2236", "--channel", "protocol"],
      { env },
    );
    const show = await world.run(["usage", "task", "show"], { env });

    assert.equal(set.code, 0, set.out);
    assert.equal(show.code, 0, show.out);
    const declared = JSON.parse(set.stdout) as Record<string, unknown>;
    assert.equal(declared["taskHandoffKey"], "2236");
    assert.equal(declared["declaringChannel"], "protocol");
    assert.equal(fs.realpathSync(String(declared["checkoutRoot"])), fs.realpathSync(world.org));
    assert.deepEqual(JSON.parse(show.stdout), { scope: "project", record: declared });
    const after = digestsOf(world);
    assert.equal(
      after.versionRoot,
      before.versionRoot,
      "a declaration was written beneath the version root",
    );
    assert.equal(
      after.org,
      before.org,
      "a declaration was written into the organization directory",
    );
    assert.ok(
      filesUnder(env["CREWRIG_USAGE_ROOT"] ?? "").length > 0,
      "nothing was written under the usage root",
    );
    assert.doesNotMatch(set.out + show.out, TASK_FORM);
  });

  test("with CREWRIG_SESSION_ID the declaration is of the session scope, and only that session sees it", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    const set = await world.run(
      ["usage", "task", "set", "--task-key", "2236", "--channel", "protocol"],
      {
        env: { ...env, CREWRIG_SESSION_ID: "sess-1" },
      },
    );
    const same = await world.run(["usage", "task", "show"], {
      env: { ...env, CREWRIG_SESSION_ID: "sess-1" },
    });
    const other = await world.run(["usage", "task", "show"], {
      env: { ...env, CREWRIG_SESSION_ID: "sess-2" },
    });
    const none = await world.run(["usage", "task", "show"], { env });

    assert.equal((JSON.parse(set.stdout) as Record<string, unknown>)["sessionId"], "sess-1");
    assert.equal(
      "checkoutRoot" in (JSON.parse(set.stdout) as object),
      false,
      "a session declaration carries no checkout",
    );
    assert.equal((JSON.parse(same.stdout) as { scope: string }).scope, "session");
    assert.match(other.stdout, /no declaration record resolved/);
    assert.match(none.stdout, /no declaration record resolved/);
  });

  test("a project declaration is found from a sub-directory of the same checkout and not from another place", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const inside = path.join(world.org, "config");
    fs.mkdirSync(inside, { recursive: true });
    const elsewhere = world.rig.newDir("not-a-checkout");
    await world.run(["usage", "task", "set", "--task-key", "9999", "--channel", "explicit"], {
      env,
    });

    const sub = await world.run(["usage", "task", "show"], { env, cwd: inside });
    const away = await world.run(["usage", "task", "show"], { env, cwd: elsewhere });

    assert.equal((JSON.parse(sub.stdout) as { scope: string }).scope, "project");
    assert.doesNotMatch(away.stdout, /"taskHandoffKey":"9999"/);
  });

  test("`task clear` removes it, and `show` then says that no declaration resolves", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    await world.run(["usage", "task", "set", "--task-key", "2236", "--channel", "protocol"], {
      env,
    });

    const clear = await world.run(["usage", "task", "clear"], { env });
    const show = await world.run(["usage", "task", "show"], { env });

    assert.equal(clear.code, 0, clear.out);
    assert.match(show.stdout, /no declaration record resolved/);
  });
});

describe("scenario: a usage report without a price list names the route", () => {
  test("`usage price --period 2026-12` over fixture records and no pinned list: exit 1, the launcher-form route, no `task usage:price`", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const before = digestsOf(world);

    const run = await world.run(["usage", "price", "--period", "2026-12"], { env });

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stderr,
      /no pinned pricelist snapshot at .*PINNED\.json — run node crewrig usage price --refresh-pricelist first/,
    );
    assert.doesNotMatch(run.out, TASK_FORM);
    assert.equal(digestsOf(world).versionRoot, before.versionRoot);
    assert.equal(digestsOf(world).org, before.org);
  });

  test("`usage dashboard report` names the same route in the text and in the JSON document", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();

    const text = await world.run(["usage", "dashboard", "report"], { env });
    const json = await world.run(["usage", "dashboard", "report", "--json"], { env });

    assert.equal(text.code, 0, text.out);
    assert.match(
      text.stdout,
      /no pinned price list — run node crewrig usage price --refresh-pricelist/,
    );
    assert.match(text.stdout, /regenerate: node crewrig usage dashboard/);
    assert.doesNotMatch(text.out, TASK_FORM);
    const view = JSON.parse(json.stdout) as {
      pricing: { available: boolean; hint: string };
      totals: { recordCount: number };
    };
    assert.equal(view.pricing.available, false);
    assert.equal(view.pricing.hint, "node crewrig usage price --refresh-pricelist");
    assert.equal(view.totals.recordCount, 2);
  });
});

describe("R8: the output of the usage commands is written through one terminal-safe writer, per stream", () => {
  const ODD = `ev${RLO}il\u009b\u007f`;

  test("`usage query` standard output: DEL, C1 and U+202E inside string values are \\uNNNN escapes and JSON.parse to the same value", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const record = makeRecord({
      requestInstant: "2026-12-03T10:00:00.000Z",
      session: "s2",
      idem: "k3",
      projectRoot: `/home/${ODD}/x\u0007y`,
    });
    await seedUsageRecords(world, env, [record]);

    const run = await world.run(["usage", "query", "--period", "2026-12"], { env });

    assert.equal(run.code, 0, run.out);
    const docs = lines(run.stdout).filter((line) => line !== "");
    assert.equal(docs.length, 3, run.stdout);
    for (const line of docs)
      assert.doesNotMatch(line, RAW, "a raw control character on a JSON line");
    const parsed = docs.map((line) => JSON.parse(line) as { identity: { projectRoot: string } });
    assert.ok(
      parsed.some((doc) => doc.identity.projectRoot === `/home/${ODD}/x\u0007y`),
      "the value changed",
    );
    const odd = docs.find((line) => line.includes("s2")) ?? "";
    assert.match(odd, /\\u202e/);
    assert.match(odd, /\\u009b/);
    assert.match(odd, /\\u007f/);
    assert.doesNotMatch(odd, /\\x[0-9a-f]{2}/, "a JSON line must not use the \\x form");
  });

  test(
    "a standard error line with the same characters is text-escaped (\\x and \\u forms), on one line",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const world = await newRuntimeWorld(rigs, servers);
      await world.cache();
      const root = path.join(world.rig.root, `root-${ODD}-\u001b[31m`);
      fs.mkdirSync(root, { recursive: true });
      const env = await usageEnvironment(world, {
        CREWRIG_USAGE_ROOT: root,
        CREWRIG_USAGE_OFFLINE: "1",
        CREWRIG_USAGE_MIRROR: "0",
      });
      // A price run over an empty store succeeds; a record in the period makes the missing price list the failure.
      await seedUsageRecords(world, env, [makeRecord(DEFAULT_RECORDS[0])]);

      const run = await world.run(["usage", "price", "--period", "2026-12"], { env });

      assert.equal(run.code, 1, run.out);
      assert.doesNotMatch(run.stderr, RAW);
      assert.match(run.stderr, /root-ev\\u202eil\\x9b\\x7f-\\x1b\[31m/);
      assert.equal(
        lines(run.stderr).filter((line) => line.startsWith("FATAL")).length,
        1,
        run.stderr,
      );
    },
  );

  test("`usage dashboard report --json` is one JSON document on standard output; the text report is text", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();

    const json = await world.run(["usage", "dashboard", "report", "--json"], { env });
    const text = await world.run(["usage", "dashboard", "report"], { env });

    assert.doesNotThrow(() => JSON.parse(json.stdout));
    assert.throws(() => JSON.parse(text.stdout));
    assert.doesNotMatch(json.stdout + text.stdout, RAW);
  });
});

describe("R5: `usage dashboard --out` never writes beneath the version cache, and writes where the user says", () => {
  test("a path inside the version root is refused with exit 1, naming the path on one line, before anything is written", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const before = digestTree(world.versionRoot);
    const target = path.join(world.versionRoot, "scripts", "out.html");

    const run = await world.run(["usage", "dashboard", "--out", target], { env });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stderr, new RegExp(`--out ".*out\\.html" is beneath the version cache`));
    assert.equal(lines(run.stderr).filter((line) => line !== "").length, 1, run.stderr);
    assert.equal(fs.existsSync(target), false);
    assert.equal(
      digestTree(world.versionRoot),
      before,
      "a file was written beneath the version root",
    );
  });

  test("the same, through a symbolic link in the fixture home and through a dangling one", async (t) => {
    const { world, env } = await usageWorld(rigs, servers);
    const before = digestTree(world.versionRoot);
    const link = path.join(world.home, "shortcut");
    const dangling = path.join(world.home, "dangling.html");
    try {
      fs.symlinkSync(world.versionRoot, link, "dir");
      fs.symlinkSync(path.join(world.versionRoot, "not-yet", "page.html"), dangling, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM")
        return t.skip("the machine refuses to create a symbolic link (EPERM)");
      throw error;
    }

    const viaDirectory = await world.run(
      ["usage", "dashboard", "--out", path.join(link, "out.html")],
      { env },
    );
    const viaDangling = await world.run(["usage", "dashboard", "--out", dangling], { env });

    for (const run of [viaDirectory, viaDangling]) {
      assert.equal(run.code, 1, run.out);
      assert.match(run.stderr, /is beneath the version cache/);
    }
    assert.equal(digestTree(world.versionRoot), before);
  });

  test("a path with U+202E and an escape in it is written escaped in the refusal", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const target = path.join(world.versionRoot, `ev${RLO}il\u001b[31m.html`);

    const run = await world.run(["usage", "dashboard", "--out", target], { env });

    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.stderr, RAW);
    assert.match(run.stderr, /ev\\u202eil\\x1b\[31m\.html/);
  });

  test("a relative --out lands in the directory the command was run in; an absolute one where it says", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const nested = path.join(world.org, "config");
    fs.mkdirSync(nested, { recursive: true });
    const absolute = path.join(world.rig.root, "elsewhere", "report.html");
    fs.mkdirSync(path.dirname(absolute), { recursive: true });

    const relative = await world.run(["usage", "dashboard", "--out", "page.html"], {
      env,
      cwd: nested,
    });
    const abs = await world.run(["usage", "dashboard", "--out", absolute], { env });

    assert.equal(relative.code, 0, relative.out);
    assert.equal(
      fs.realpathSync(relative.stdout.trim()),
      fs.realpathSync(path.join(nested, "page.html")),
    );
    assert.ok(fs.readFileSync(path.join(nested, "page.html"), "utf8").includes("<html"));
    assert.equal(abs.code, 0, abs.out);
    assert.ok(fs.existsSync(absolute));
  });

  test("the page with no --out is written under the usage root, and the version root and the organization stay as they were", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const before = digestsOf(world);

    const run = await world.run(["usage", "dashboard"], { env });

    assert.equal(run.code, 0, run.out);
    const page = run.stdout.trim();
    assert.ok(
      page.startsWith(fs.realpathSync(env["CREWRIG_USAGE_ROOT"] ?? "")) ||
        page.startsWith(env["CREWRIG_USAGE_ROOT"] ?? ""),
      page,
    );
    assert.ok(fs.existsSync(page));
    assert.equal(digestsOf(world).versionRoot, before.versionRoot);
    assert.equal(digestsOf(world).org, before.org);
  });
});

describe("R9: with nothing to report each subcommand answers with an empty result and the code of the task form", () => {
  test("query, attribute list, drain, mirror, backfill and prune over an empty usage root exit 0 and create nothing outside it", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const before = digestsOf(world);
    const empties: Array<[string[], number]> = [
      [["query", "--period", "2026-12"], 0],
      [["query", "--undrained"], 0],
      [["attribute", "list", "--period", "2026-12"], 0],
      [["drain"], 0],
      [["mirror"], 0],
      [["backfill"], 0],
      [["prune", "claude-code", "2026-01"], 0],
      [["dashboard", "report"], 0],
    ];

    for (const [args, code] of empties) {
      const run = await world.run(["usage", ...args], { env });

      assert.equal(run.code, code, `${args.join(" ")}: ${run.out}`);
      assert.doesNotMatch(run.out, TASK_FORM, args.join(" "));
    }
    assert.equal(digestsOf(world).versionRoot, before.versionRoot);
    assert.equal(digestsOf(world).org, before.org);
  });

  test("a usage report over an empty store says so in one line (`EMPTY`) and a query prints no line", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    const report = await world.run(["usage", "dashboard", "report"], { env });
    const query = await world.run(["usage", "query", "--period", "2026-12"], { env });

    assert.match(report.stdout, /EMPTY: The usage store holds no record/);
    assert.equal(query.stdout, "");
  });

  test("backfill finds no transcript of the assistants in the fixture home: three lines of zeros, exit 0", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    const run = await world.run(["usage", "backfill"], { env });

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /claude-code: 0 stored, 0 duplicate, 0 rejected — from 0 source\(s\)/);
  });
});

describe("the read-only subcommands leave the version root and the organization directory identical", () => {
  test("query, price, dashboard report, attribute list, inventory and task show change neither digest and print no secret", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const before = digestsOf(world);
    const commands = [
      ["query", "--period", "2026-12"],
      ["query", "--period", "2026-12", "--rollup"],
      ["price", "--period", "2026-12"],
      ["dashboard", "report"],
      ["dashboard", "report", "--json"],
      ["attribute", "list", "--period", "2026-12"],
      ["inventory", "list", "--json"],
      ["task", "show"],
    ];

    const outputs: string[] = [];
    for (const args of commands) outputs.push((await world.run(["usage", ...args], { env })).out);

    assert.equal(digestsOf(world).versionRoot, before.versionRoot);
    assert.equal(digestsOf(world).org, before.org);
    for (const out of outputs) assert.doesNotMatch(out, /Bearer|SENTINEL|TOKEN-FIXTURE/i);
  });
});

describe("usage inventory through a fake MemPalace daemon (the account's own is never dialled)", () => {
  const ROOM = "usage-records";
  const drawerOf = (
    index: number,
    cli = "claude-code",
  ): { drawer_id: string; wing: string; room: string; content: string } => ({
    drawer_id: `d${index}`,
    wing: "w1",
    room: ROOM,
    content: JSON.stringify(
      makeRecord({
        cli,
        requestInstant: "2026-12-01T10:00:00.000Z",
        session: `s${index}`,
        idem: `k${index}`,
      }),
    ),
  });

  /** A world whose usage environment names the fake daemon and a token file under the temporary HOME. */
  async function withDaemon(count: number): Promise<{
    uw: Awaited<ReturnType<typeof usageWorld>>;
    mcp: Awaited<ReturnType<typeof startFakeMcp>>;
    env: Record<string, string | undefined>;
  }> {
    const uw = await usageWorld(rigs, servers);
    const mcp = await startFakeMcp(
      uw.world.rig,
      Array.from({ length: count }, (_, index) => drawerOf(index)),
    );
    const palace = path.join(uw.world.home, "palace");
    fs.mkdirSync(palace);
    const token = tokenFileOf(uw.world.home, palace);
    fs.mkdirSync(path.dirname(token), { recursive: true });
    fs.writeFileSync(token, "TOKEN-FIXTURE-1\n", { mode: 0o600 });
    return {
      uw,
      mcp,
      env: { ...uw.env, MEMPALACE_MCP_PORT: String(mcp.port), MEMPALACE_PALACE_PATH: palace },
    };
  }

  test("`inventory list --json` confirms the valid usage-record drawers; it deletes nothing and prints no token", async () => {
    const { uw, mcp, env } = await withDaemon(3);

    const run = await uw.world.run(["usage", "inventory", "list", "--json"], { env });
    await mcp.close();

    assert.equal(run.code, 0, run.out);
    const report = JSON.parse(run.stdout) as {
      outcome: string;
      confirmedTotal: number;
      excludedTotal: number;
    };
    assert.equal(report.outcome, "inventory");
    // The checkout confirms the same fixture (the schemas it carries); the archive must too.
    assert.equal(
      report.excludedTotal,
      0,
      `the archive excludes drawers that are valid: ${run.stdout.slice(0, 300)}`,
    );
    assert.equal(report.confirmedTotal, 3);
    assert.ok(!run.out.includes("TOKEN-FIXTURE-1"), "the token is in the output");
    assert.deepEqual(
      mcp.calls().filter((call) => call.tool === "mempalace_delete_drawer"),
      [],
    );
    assert.ok(mcp.calls().every((call) => call.hasBearer));
  });

  test("the checkout confirms the very same fixture drawers (the fixture is valid: only the archive differs)", async () => {
    const { uw, mcp, env } = await withDaemon(3);

    const run = await runModuleProbe(
      uw.world,
      `const { main } = await load("usage-inventory/inventory.ts");
process.exitCode = await main(args);
`,
      ["list", "--json"],
      env,
      { root: REPO },
    );
    await mcp.close();

    assert.equal(run.code, 0, run.out);
    assert.equal((JSON.parse(run.stdout) as { confirmedTotal: number }).confirmedTotal, 3);
  });

  test("`inventory delete` is a dry run until --commit; a wide delete is refused whatever CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD says", async () => {
    const { uw, mcp, env } = await withDaemon(30);

    const dry = await uw.world.run(["usage", "inventory", "delete", "--wing", "w1"], { env });
    const wide = await uw.world.run(["usage", "inventory", "delete", "--wing", "w1", "--commit"], {
      env: { ...env, CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD: "1000" },
    });
    await mcp.close();

    assert.match(dry.stdout, /DRY RUN/);
    assert.equal(
      mcp.drawerIds().length,
      30,
      "a drawer was deleted by a dry run or by a refused wide delete",
    );
    assert.notEqual(wide.code, 0, wide.out);
    assert.match(
      wide.out,
      /exceeds 25|more than 25/,
      "the threshold of the environment loosened the guard",
    );
  });

  test("a missing usage-record schema is a failure to confirm: exit 1 and one line naming the schemas directory; a delete deletes nothing", async () => {
    const { uw, mcp, env } = await withDaemon(3);
    fs.rmSync(path.join(uw.world.versionRoot, "schemas", "usage-record", "v1.schema.json"));

    const text = await uw.world.run(["usage", "inventory", "list"], { env });
    const json = await uw.world.run(["usage", "inventory", "list", "--json"], { env });
    const del = await uw.world.run(["usage", "inventory", "delete", "--wing", "w1", "--commit"], {
      env,
    });
    await mcp.close();

    assert.equal(text.code, 1, text.out);
    assert.equal(text.stderr.trim().split("\n").length, 1, text.stderr);
    assert.match(text.stderr, /UNCONFIRMED \(schemas: .*schemas[\\/]usage-record/);
    assert.equal(json.code, 1, json.out);
    assert.equal((JSON.parse(json.stdout) as { outcome: string }).outcome, "unconfirmed");
    assert.equal(del.code, 1, del.out);
    assert.match(del.out, /UNCONFIRMED/);
    assert.equal(mcp.drawerIds().length, 3, "a drawer was deleted without a confirmed schema");
    assert.deepEqual(
      mcp.calls().filter((call) => call.tool === "mempalace_delete_drawer"),
      [],
    );
  });

  test("an unreachable daemon is UNCONFIRMED: exit 1 and one line, never an empty inventory", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    const run = await world.run(["usage", "inventory", "list", "--json"], { env });

    assert.equal(run.code, 1, run.out);
    assert.equal((JSON.parse(run.stdout) as { outcome: string }).outcome, "unconfirmed");
  });
});

describe(
  "`usage dashboard serve` runs at module level, with a timeout, and stops on SIGTERM",
  { skip: NO_POSIX_FIXTURES },
  () => {
    test("it serves on a loopback port until it is terminated, and the terminated child writes nothing beneath the version root", async () => {
      const { world, env, seed } = await usageWorld(rigs, servers);
      await seed();
      const before = digestTree(world.versionRoot);
      const file = path.join(world.versionRoot, "scripts", "lib", "usage-dashboard", "cli.js");
      const child = spawn(
        process.execPath,
        ["--disable-warning=ExperimentalWarning", file, "serve", "--port", "0"],
        {
          cwd: world.org,
          env: world.rig.env(world.env(env)),
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
      const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);

      try {
        const url = await new Promise<string>((resolve, reject) => {
          const poll = setInterval(() => {
            const match = /(http:\/\/127\.0\.0\.1:\d+\/?)/.exec(out);
            if (match?.[1] !== undefined) {
              clearInterval(poll);
              resolve(match[1]);
            }
          }, 50);
          child.once("exit", () =>
            reject(new Error(`the server ended before it listened: ${out}`)),
          );
        });
        const response = await fetch(url);
        assert.equal(response.status, 200);
      } finally {
        child.kill("SIGTERM");
        await new Promise<void>((resolve) => child.once("exit", () => resolve()));
        clearTimeout(timer);
      }

      assert.equal(digestTree(world.versionRoot), before);
    });
  },
);

// The write-time mirror catch-up from an archive (it spawns the shipped mirror.js, not scripts/usage-mirror.ts) is tested in
// crewrig-runtime-usage-security.test.ts, with the mirror left enabled and a fake daemon: the former `todo` is gone.

// #2501: closedPort() never hands out a default daemon port that runtime-rig refuses.
test("closedPort redraws past every default daemon port", async () => {
  const drawn = [41893, 8001, 8021, 52000];
  let calls = 0;
  const port = await closedPort(async () => drawn[calls++] as number);
  assert.equal(port, 52000);
  assert.equal(calls, 4, "each refused port is redrawn, none is returned");
});

test("closedPort keeps a port that is not a default daemon port, on the first draw", async () => {
  let calls = 0;
  assert.equal(await closedPort(async () => (calls++, 52001)), 52001);
  assert.equal(calls, 1);
});

test("closedPort gives up after CLOSED_PORT_DRAWS refused draws", async () => {
  let calls = 0;
  await assert.rejects(
    closedPort(async () => (calls++, 41893)),
    /no OS-assigned port outside/,
  );
  assert.equal(calls, CLOSED_PORT_DRAWS);
});

test("the default draw never returns a default daemon port", async () => {
  for (let i = 0; i < 20; i++)
    assert.ok(!DEFAULT_DAEMON_PORTS.includes(String(await closedPort())));
});
