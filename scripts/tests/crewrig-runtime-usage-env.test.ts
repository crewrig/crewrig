// crewrig-runtime-usage-env.test.ts — the environment of the `usage` family (spec 0319 R6, usage row; R14 environment rows) and
// the two-mode messages of its modules (R11 b). The family passes through the allowed list (fifteen CREWRIG_* settings and
// the six MEMPALACE_* settings of spec 0315 R12), strips every other name of the classes, and a drift check fails when a
// CREWRIG_* name that the documents or the code of the usage trees mention is in neither list.
//
// SAFETY (owner-approved, ticket #2236). Every run is in a temporary HOME with a usage root inside the rig and two unused
// ports; the family is run at module level where a scratch copy of the version root replaces a module, so that no real
// module reads a variable that the test sets. The account's own daemon is never dialled.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, describe, test } from "node:test";
import {
  USAGE_ALLOWLIST_NAMES,
  USAGE_CREWRIG_ALLOWLIST,
  USAGE_STRIPPED_NAMES,
  USAGE_STRIPPED_PREFIXES,
  isStrippedForFamily,
} from "../lib/crewrig-cli/runtime/env-policy.ts";
import { FORMS, commandForm, commandLine } from "../lib/runtime-command.ts";
import { REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  NO_POSIX_FIXTURES,
  digestsOf,
  requireIsolation,
  runFamilyAtModuleLevel,
  runUsageModuleFile,
} from "./lib/runtime-rig.ts";
import { checkoutLikeCopy, lines, TASK_FORM, usageWorld } from "./lib/usage-family-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

/** What spec 0319 R6 lists for the `usage` family, written here from the spec and not derived from env-policy.ts. */
const SPEC_ALLOWED: readonly string[] = [
  "CREWRIG_USAGE_ROOT",
  "CREWRIG_USAGE_OFFLINE",
  "CREWRIG_USAGE_WING",
  "CREWRIG_USAGE_ALLOW_PRUNED",
  "CREWRIG_USAGE_MIRROR",
  "CREWRIG_USAGE_MIRROR_BACKOFF_MS",
  "CREWRIG_USAGE_MIRROR_LOCK_STALE_MS",
  "CREWRIG_USAGE_MIRROR_WAIT_MS",
  "CREWRIG_USAGE_MIRROR_TOOL_ERROR_BREAKER",
  "CREWRIG_USAGE_DRAIN_BUDGET_MS",
  "CREWRIG_USAGE_DRAIN_LOCK_STALE_MS",
  "CREWRIG_USAGE_TMP_STALE_MS",
  "CREWRIG_USAGE_INVENTORY_CONCURRENCY",
  "CREWRIG_SESSION_ID",
  "CREWRIG_TASK_DECLARATION_TTL_MS",
];
const SPEC_MEMPALACE: readonly string[] = [
  "MEMPALACE_MCP_HOST",
  "MEMPALACE_MCP_PORT",
  "MEMPALACE_CHROMA_HOST",
  "MEMPALACE_CHROMA_PORT",
  "MEMPALACE_PALACE_PATH",
  "MEMPALACE_PYTHON",
];
const SPEC_STRIPPED: readonly string[] = [
  "CREWRIG_USAGE_CAPTURE_TEST",
  "CREWRIG_USAGE_CAPTURE_CLI",
  "CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD",
  "CREWRIG_TASK",
  "CREWRIG_FORGE_HOSTS",
  "CREWRIG_TLS_CA",
];

describe("R6: the allowed and the closed stripped list of the usage family are the lists of the spec", () => {
  test("the allowed list is exactly the fifteen CREWRIG_* settings and the six MEMPALACE_* settings of the table", () => {
    assert.deepEqual([...USAGE_CREWRIG_ALLOWLIST].sort(), [...SPEC_ALLOWED].sort());
    assert.deepEqual(
      [...USAGE_ALLOWLIST_NAMES].sort(),
      [...SPEC_ALLOWED, ...SPEC_MEMPALACE].sort(),
    );
  });

  test("the closed stripped list is the six names of the spec, and every CREWRIG_TEST_* name is stripped by its prefix", () => {
    assert.deepEqual([...USAGE_STRIPPED_NAMES].sort(), [...SPEC_STRIPPED].sort());
    assert.deepEqual([...USAGE_STRIPPED_PREFIXES], ["CREWRIG_TEST_"]);
  });

  test("the policy keeps the allowed names (in any letter case) and strips every other name of the classes, a new one included", () => {
    for (const name of [...SPEC_ALLOWED, ...SPEC_MEMPALACE]) {
      assert.equal(isStrippedForFamily("usage", name), false, name);
      assert.equal(isStrippedForFamily("usage", name.toLowerCase()), false, name.toLowerCase());
    }
    for (const name of [
      ...SPEC_STRIPPED,
      "CREWRIG_TEST_ANYTHING",
      "CREWRIG_TEST_SERVICE_PLATFORM",
      "CREWRIG_UNLISTED_FUTURE_SETTING",
      "CREWRIG_USAGE_UNLISTED",
      "MEMPALACE_MCP_HTTP_TOKEN",
      "MEMPALACE_MCP_TOKEN_FILE",
      "MEMPALACE_MCP_EVICT_CMD",
      "MEMPALACE_HISTORY_WING",
      "MCP_DAEMON_REPLACE_DEADLINE",
    ]) {
      assert.equal(isStrippedForFamily("usage", name), true, name);
    }
    for (const name of [
      "CREWRIG_RELEASE_BASE_URL",
      "HOME",
      "PATH",
      "NODE_EXTRA_CA_CERTS",
      "SSL_CERT_FILE",
    ]) {
      assert.equal(isStrippedForFamily("usage", name), false, name);
    }
  });
});

describe("R6, drift check: a CREWRIG_* name that the documents or the usage code mention is in the allowed list or in the closed stripped list", () => {
  /** The names a text mentions (`CREWRIG_[A-Z0-9_]+`), without the trailing-underscore prefixes of a family of names. */
  function namesIn(text: string): string[] {
    return [...text.matchAll(/CREWRIG_[A-Z0-9_]+/g)]
      .map((match) => match[0])
      .filter((name) => !name.endsWith("_"));
  }

  /**
   * The check: the names of `texts` that are in neither `allowed` nor `stripped`, nor start with a stripped prefix. A newly
   * documented or newly read variable fails it until an amendment of spec 0319 places it.
   */
  function unplaced(
    texts: Readonly<Record<string, string>>,
    allowed: readonly string[],
    stripped: readonly string[],
    prefixes: readonly string[],
  ): Array<{ name: string; file: string }> {
    const found: Array<{ name: string; file: string }> = [];
    for (const [file, text] of Object.entries(texts)) {
      for (const name of new Set(namesIn(text))) {
        if (name === "CREWRIG_RELEASE_BASE_URL") continue; // the launcher's own variable, outside the classes
        if (allowed.includes(name) || stripped.includes(name)) continue;
        if (prefixes.some((prefix) => name.startsWith(prefix))) continue;
        found.push({ name, file });
      }
    }
    return found;
  }

  /** The four documents of the spec and the source of the module trees that the usage subcommands run. */
  function realTexts(): Record<string, string> {
    const texts: Record<string, string> = {};
    for (const doc of [
      "usage-storage",
      "usage-attribution",
      "usage-organization",
      "usage-pricing",
    ]) {
      texts[`docs/${doc}.md`] = fs.readFileSync(path.join(REPO, "docs", `${doc}.md`), "utf8");
    }
    for (const tree of [
      "usage-store",
      "usage-price",
      "usage-dashboard",
      "usage-inventory",
      "usage-capture",
    ]) {
      const root = path.join(REPO, "scripts", "lib", tree);
      for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.(js|cjs|mjs|ts)$/.test(entry.name)) continue;
        const file = path.join(entry.parentPath, entry.name);
        texts[path.relative(REPO, file)] = fs.readFileSync(file, "utf8");
      }
    }
    return texts;
  }

  test("over the real documents and the real code: no name is unplaced, and the scan is not vacuous", () => {
    const texts = realTexts();

    assert.ok(Object.keys(texts).length > 30, `the scan read ${Object.keys(texts).length} files`);
    const names = new Set(Object.values(texts).flatMap(namesIn));
    for (const name of [
      "CREWRIG_USAGE_ROOT",
      "CREWRIG_SESSION_ID",
      "CREWRIG_TASK",
      "CREWRIG_USAGE_INVENTORY_WIDE_DELETE_THRESHOLD",
    ]) {
      assert.ok(names.has(name), `${name} is not found by the scan`);
    }
    assert.deepEqual(
      unplaced(texts, USAGE_CREWRIG_ALLOWLIST, USAGE_STRIPPED_NAMES, USAGE_STRIPPED_PREFIXES),
      [],
    );
  });

  test("the check can fail: a new variable in a document or in code is reported with its file, however the text is written", () => {
    const texts = {
      "docs/new.md": "Set `CREWRIG_USAGE_BRAND_NEW_SETTING=1` before the run.",
      "scripts/lib/usage-store/new.js": "const v = process.env.CREWRIG_SOMETHING_ELSE_ENTIRELY;",
      "scripts/lib/usage-store/ok.js":
        "process.env.CREWRIG_USAGE_ROOT; process.env.CREWRIG_TEST_X; process.env.CREWRIG_TASK;",
    };

    const found = unplaced(
      texts,
      USAGE_CREWRIG_ALLOWLIST,
      USAGE_STRIPPED_NAMES,
      USAGE_STRIPPED_PREFIXES,
    );

    assert.deepEqual(found, [
      { name: "CREWRIG_USAGE_BRAND_NEW_SETTING", file: "docs/new.md" },
      { name: "CREWRIG_SOMETHING_ELSE_ENTIRELY", file: "scripts/lib/usage-store/new.js" },
    ]);
  });

  test("the check can fail on the lists too: a name removed from the allowed list, or from the stripped list, is reported", () => {
    const text = {
      "docs/x.md": "CREWRIG_USAGE_ROOT CREWRIG_SESSION_ID CREWRIG_TASK CREWRIG_FORGE_HOSTS",
    };

    const withoutAllowed = unplaced(
      text,
      USAGE_CREWRIG_ALLOWLIST.filter((n) => n !== "CREWRIG_SESSION_ID"),
      USAGE_STRIPPED_NAMES,
      USAGE_STRIPPED_PREFIXES,
    );
    const withoutStripped = unplaced(
      text,
      USAGE_CREWRIG_ALLOWLIST,
      USAGE_STRIPPED_NAMES.filter((n) => n !== "CREWRIG_FORGE_HOSTS"),
      USAGE_STRIPPED_PREFIXES,
    );
    const withoutPrefix = unplaced(
      { "a.js": "CREWRIG_TEST_X" },
      USAGE_CREWRIG_ALLOWLIST,
      USAGE_STRIPPED_NAMES,
      [],
    );

    assert.deepEqual(
      withoutAllowed.map((f) => f.name),
      ["CREWRIG_SESSION_ID"],
    );
    assert.deepEqual(
      withoutStripped.map((f) => f.name),
      ["CREWRIG_FORGE_HOSTS"],
    );
    assert.deepEqual(
      withoutPrefix.map((f) => f.name),
      ["CREWRIG_TEST_X"],
    );
  });
});

describe(
  "R6: each allowed variable reaches the module, each stripped one and every seam does not (a probe module, run by the family)",
  { skip: NO_POSIX_FIXTURES },
  () => {
    /** A scratch copy of the version root whose `usage-store/query.js` reports the environment it was started with. */
    async function probeRoot(
      world: Awaited<ReturnType<typeof usageWorld>>["world"],
    ): Promise<string> {
      const copy = path.join(world.rig.root, "env-probe-root");
      fs.cpSync(world.versionRoot, copy, { recursive: true });
      fs.writeFileSync(
        path.join(copy, "scripts", "lib", "usage-store", "query.js"),
        'process.stdout.write(JSON.stringify({ env: process.env, cwd: process.cwd(), argv: process.argv.slice(2) }) + "\\n");\n',
      );
      return copy;
    }

    async function dump(extra: Record<string, string | undefined>): Promise<{
      env: Record<string, string | undefined>;
      cwd: string;
      world: Awaited<ReturnType<typeof usageWorld>>["world"];
    }> {
      const { world, env } = await usageWorld(rigs, servers);
      const root = await probeRoot(world);

      const run = await runFamilyAtModuleLevel(world, "usage", ["query", "--period", "2026-12"], {
        env: { ...env, ...extra },
        root,
      });

      assert.equal(run.code, 0, run.out);
      const report = JSON.parse(run.stdout) as {
        env: Record<string, string | undefined>;
        cwd: string;
      };
      return { env: report.env, cwd: report.cwd, world };
    }

    test("every one of the fifteen CREWRIG_* and six MEMPALACE_* settings of the allowed list reaches the module with its value", async () => {
      const { world } = await usageWorld(rigs, servers);
      const palace = path.join(world.rig.root, "palace");
      const python = path.join(world.rig.root, "python-fixture");
      fs.mkdirSync(palace);
      fs.writeFileSync(python, "#!/bin/sh\n", { mode: 0o755 });
      const values: Record<string, string> = Object.fromEntries(
        SPEC_ALLOWED.filter((name) => name !== "CREWRIG_USAGE_ROOT").map((name) => [
          name,
          `value-of-${name}`,
        ]),
      );
      Object.assign(values, {
        MEMPALACE_MCP_HOST: "127.0.0.2",
        MEMPALACE_CHROMA_HOST: "127.0.0.3",
        MEMPALACE_CHROMA_PORT: "65001",
        MEMPALACE_PALACE_PATH: palace,
        MEMPALACE_PYTHON: python,
      });

      const { env, world: probed } = await dump(values);

      for (const [name, value] of Object.entries(values)) assert.equal(env[name], value, name);
      assert.ok(
        env["CREWRIG_USAGE_ROOT"]?.startsWith(probed.rig.root),
        "the usage root is the rig's",
      );
      assert.ok(env["MEMPALACE_MCP_PORT"] !== undefined);
    });

    test("the strip is closed: the six names of the stripped list, every CREWRIG_TEST_*, the secrets, the seams and a new name do not reach it", async () => {
      const stripped = [
        ...SPEC_STRIPPED,
        "CREWRIG_TEST_SERVICE_PLATFORM",
        "CREWRIG_TEST_ANYTHING",
        "CREWRIG_USAGE_UNLISTED_SETTING",
        "CREWRIG_UNLISTED_FUTURE_SETTING",
        "MEMPALACE_MCP_HTTP_TOKEN",
        "MEMPALACE_MCP_TOKEN_FILE",
        "MEMPALACE_MCP_EVICT_CMD",
        "MEMPALACE_MCP_EXPECTED_PID",
        "MEMPALACE_HISTORY_WING",
        "MCP_DAEMON_REPLACE_DEADLINE",
      ];
      const { world } = await usageWorld(rigs, servers);
      const values = Object.fromEntries(
        stripped.map((name) => [name, path.join(world.rig.root, `value-of-${name}`)]),
      );

      const { env } = await dump({ ...values, MEMPALACE_MCP_HTTP_TOKEN: "SENTINEL-ENV-TOKEN" });

      for (const name of stripped) assert.equal(env[name], undefined, `${name} reached the module`);
      assert.ok(!JSON.stringify(env).includes("SENTINEL-ENV-TOKEN"));
      // what is outside the classes is untouched
      assert.equal(typeof env["HOME"], "string");
      assert.equal(typeof env["PATH"], "string");
    });

    test("the module is started in the directory the command was run in: the organization clone, not the version root", async () => {
      const { cwd, world } = await dump({});

      assert.equal(fs.realpathSync(cwd), fs.realpathSync(world.org));
    });
  },
);

describe("R6: the behaviour of the three variables that the spec names", () => {
  test(
    "CREWRIG_USAGE_CAPTURE_CLI names a program that no usage subcommand ever runs: the marker is never created",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const { world, env, seed } = await usageWorld(rigs, servers);
      await seed();
      const marker = path.join(world.rig.root, "capture-cli-marker");
      const script = path.join(world.rig.root, "capture.cjs");
      fs.writeFileSync(
        script,
        `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`,
      );

      for (const args of [
        ["backfill"],
        ["drain"],
        ["mirror"],
        ["query", "--period", "2026-12"],
        ["dashboard", "report"],
        ["attribute", "list", "--period", "2026-12"],
      ]) {
        await world.run(["usage", ...args], {
          env: { ...env, CREWRIG_USAGE_CAPTURE_CLI: script, CREWRIG_USAGE_CAPTURE_TEST: "1" },
        });
      }

      assert.equal(fs.existsSync(marker), false, "the capture override ran a script");
    },
  );

  test("CREWRIG_SESSION_ID selects the session scope of `usage task`; it is not stripped", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    await world.run(["usage", "task", "set", "--task-key", "1", "--channel", "explicit"], {
      env: { ...env, CREWRIG_SESSION_ID: "sess-9" },
    });
    const show = await world.run(["usage", "task", "show"], {
      env: { ...env, CREWRIG_SESSION_ID: "sess-9" },
    });

    assert.equal((JSON.parse(show.stdout) as { scope: string }).scope, "session");
  });

  test("CREWRIG_USAGE_ROOT is where the records go (the default `~/.crewrig/usage` of the account is never touched)", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();

    const root = env["CREWRIG_USAGE_ROOT"] ?? "";
    const inRoot = fs.readdirSync(root, { recursive: true }).length;

    assert.ok(inRoot > 0, "the records are not under the usage root");
    assert.equal(
      fs.existsSync(path.join(world.home, ".crewrig", "usage")),
      false,
      "the default usage root was created in the HOME",
    );
  });
});

describe("R11 b: a message names the launcher form in an archive and the task form in a root that holds a Taskfile.yml", () => {
  const MODULES = {
    price: "usage-price/cli.js",
    dashboard: "usage-dashboard/cli.js",
    declaration: "usage-store/declaration.js",
    ledger: "usage-store/ledger.js",
  } as const;

  test("a missing price list: the archive prints `node crewrig usage price --refresh-pricelist`, a checkout keeps its flag and names no launcher", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const checkout = checkoutLikeCopy(world);

    const archive = await runUsageModuleFile(world, MODULES.price, ["--period", "2026-12"], env);
    const task = await runUsageModuleFile(world, MODULES.price, ["--period", "2026-12"], env, {
      root: checkout,
    });

    assert.equal(archive.code, 1, archive.out);
    assert.match(archive.stderr, /run node crewrig usage price --refresh-pricelist first/);
    assert.doesNotMatch(archive.out, TASK_FORM);
    assert.equal(task.code, 1, task.out);
    assert.match(task.stderr, /run --refresh-pricelist first/);
    assert.doesNotMatch(task.out, /node crewrig/);
  });

  test("the report: `regenerate` and the price hints name node crewrig usage ... in an archive and task usage:... in a checkout", async () => {
    const { world, env, seed } = await usageWorld(rigs, servers);
    await seed();
    const checkout = checkoutLikeCopy(world);

    const archive = await runUsageModuleFile(world, MODULES.dashboard, ["report"], env);
    const task = await runUsageModuleFile(world, MODULES.dashboard, ["report"], env, {
      root: checkout,
    });

    assert.match(archive.stdout, /regenerate: node crewrig usage dashboard/);
    assert.match(archive.stdout, /run node crewrig usage price --refresh-pricelist/);
    assert.match(
      archive.stdout,
      /persist a recomputed price: node crewrig usage price --period <YYYY-MM> --as-of-today/,
    );
    assert.doesNotMatch(archive.out, TASK_FORM);
    assert.match(task.stdout, /regenerate: task usage:dashboard/);
    assert.match(task.stdout, /run task usage:price -- --refresh-pricelist/);
    assert.doesNotMatch(task.out, /node crewrig/);
  });

  test("the usage text of the declaration and of the ledger: `node crewrig usage task|attribute` in an archive, `node scripts/usage-*.ts` in a checkout", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const checkout = checkoutLikeCopy(world);

    const archive = [
      await runUsageModuleFile(world, MODULES.declaration, ["bogus"], env),
      await runUsageModuleFile(world, MODULES.ledger, ["bogus"], env),
    ];
    const task = [
      await runUsageModuleFile(world, MODULES.declaration, ["bogus"], env, { root: checkout }),
      await runUsageModuleFile(world, MODULES.ledger, ["bogus"], env, { root: checkout }),
    ];

    assert.match(
      archive[0]?.out ?? "",
      /Usage: node crewrig usage task set --channel explicit\|protocol/,
    );
    assert.match(archive[1]?.out ?? "", /Usage: node crewrig usage attribute add/);
    assert.match(
      task[0]?.out ?? "",
      /Usage: node scripts\/usage-task\.ts set --channel explicit\|protocol/,
    );
    assert.match(task[1]?.out ?? "", /Usage: node scripts\/usage-attribute\.ts add/);
    for (const run of archive) assert.doesNotMatch(run.out, TASK_FORM);
    for (const run of task) assert.doesNotMatch(run.out, /node crewrig/);
  });

  test("the family refuses nothing differently in the two modes: the version root and the organization stay identical", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const before = digestsOf(world);

    await runUsageModuleFile(world, MODULES.declaration, ["bogus"], env);

    assert.deepEqual(digestsOf(world), before);
  });
});

describe("R11 b: the table of usage-store/layout.js (JavaScript) and the usage rows of runtime-command.ts (TypeScript) are one table", () => {
  /** The pairs of the LAUNCHER_FORMS map of layout.js, read from its source (the map is not exported). */
  function layoutRows(): Map<string, string> {
    const source = fs.readFileSync(
      path.join(REPO, "scripts", "lib", "usage-store", "layout.js"),
      "utf8",
    );
    const block = /const LAUNCHER_FORMS = new Map\(\[([\s\S]*?)\]\);/.exec(source)?.[1] ?? "";
    const rows = new Map<string, string>();
    for (const match of block.matchAll(/\[\s*'([^']+)',\s*'([^']+)'\s*\]/g))
      rows.set(match[1] ?? "", match[2] ?? "");
    return rows;
  }

  const usageRows = (): Map<string, string> =>
    new Map([...FORMS].filter(([, launcher]) => launcher.startsWith("node crewrig usage ")));

  test("the two tables hold the same 23 rows, spelling for spelling", () => {
    const js = layoutRows();
    const ts = usageRows();

    assert.equal(ts.size, 23);
    assert.deepEqual([...js].sort(), [...ts].sort());
  });

  test("commandForm and commandLine answer the same in both languages, for both roots and for arguments (`-- --refresh-pricelist`)", async () => {
    const { world } = await usageWorld(rigs, servers);
    const checkout = checkoutLikeCopy(world);
    // An ES `import()` takes a URL: an absolute Windows path (`C:\\...`) has the scheme `c:` and is refused.
    // test-select: loads scripts/lib/usage-store/layout.js
    const layout = (await import(
      pathToFileURL(path.join(world.versionRoot, "scripts", "lib", "usage-store", "layout.js")).href
    )) as {
      default: {
        commandForm: (spelling: string, root?: string) => string;
        commandLine: (spelling: string, args?: string, root?: string) => string;
        isCheckout: (root?: string) => boolean;
      };
    };
    const js = layout.default;
    assert.equal(js.isCheckout(checkout), true);
    assert.equal(js.isCheckout(world.versionRoot), false);

    for (const [spelling, launcher] of usageRows()) {
      for (const root of [world.versionRoot, checkout]) {
        assert.equal(
          js.commandForm(spelling, root),
          commandForm(spelling, root),
          `${spelling} @ ${root}`,
        );
        assert.equal(
          js.commandLine(spelling, "--refresh-pricelist", root),
          commandLine(spelling, "--refresh-pricelist", root),
          `${spelling} line`,
        );
        assert.equal(
          js.commandLine(spelling, "", root),
          commandLine(spelling, "", root),
          `${spelling} bare`,
        );
      }
      assert.equal(commandForm(spelling, world.versionRoot), launcher);
      assert.equal(commandForm(spelling, checkout), spelling, "a checkout keeps the spelling");
    }
    assert.equal(
      commandLine("task usage:price", "--refresh-pricelist", checkout),
      "task usage:price -- --refresh-pricelist",
    );
    assert.equal(
      commandLine("node scripts/usage-task.ts", "show", checkout),
      "node scripts/usage-task.ts show",
    );
    assert.equal(
      commandLine("task usage:price", "--refresh-pricelist", world.versionRoot),
      "node crewrig usage price --refresh-pricelist",
    );
  });

  test("a spelling that no table holds is printed as it is in both languages, so a missing row shows in a scan", () => {
    assert.equal(commandForm("task usage:capture", "/nowhere"), "task usage:capture");
    assert.equal(
      lines(commandLine("task usage:capture", "x", "/nowhere"))[0],
      "task usage:capture x",
    );
  });
});
