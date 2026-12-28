// golden-regen-selftest.ts [family...] | --shard <name> — the liveness check of the golden regenerations
// (issue #2139, PR 5). For each enrolled family it runs the regeneration once on a throwaway copy of the
// tracked tree and fails the family when the regeneration exits non-zero ("dead (exit N)") or changes a
// file of the copy ("would change <files>"). On main a live regeneration reproduces the stored bytes, so
// it writes nothing. The restore and refusal proofs belong to each family's own unit test.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/golden-regen-selftest.ts [family ...]
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/golden-regen-selftest.ts --shard <name>
//
// Linux only: elsewhere it prints one line and exits 0, and the CI task appends the NOTICE
// (linux-only-notice.ts). A family argument restricts the run; `--shard <name>` runs one SHARDS entry
// (one CI job each); no argument runs every family. Exit: 0 every family ok, 1 a family failed, 2 a
// usage error or a SHARDS table that does not place every family in exactly one shard. The copy holds
// `git ls-files -co --exclude-standard`, a copy of node_modules and one baseline commit; after each
// family it is restored to that commit.
//
// A family is enrolled when its regeneration runs to an empty diff on the tree on Linux. EXCLUDED
// lists the others with the reason; each one gets an issue, never a silent skip.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  COPIES,
  type Family,
  makeCopy,
  restore,
  runFamiliesInCopies,
  runFamily,
} from "./golden-regen-copies.ts";

const NODE = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
// The one setup suite this family regenerates end to end. The other seven setup golden suites run in
// compare mode in setup-oracle, where each case also has to pass assertRegenWritesNothing.
const SETUP_SUITE = "scripts/tests/setup-golden-claude.test.ts";

export const FAMILIES: readonly Family[] = [
  { id: "taskfile-tree", env: {}, args: [...NODE, "scripts/regen-taskfile-tree.ts"] },
  {
    id: "create-extension",
    env: {},
    args: [...NODE, "scripts/tests/lib/create-extension-golden-regen.ts"],
  },
  {
    id: "setup-golden",
    env: { SETUP_GOLDEN_REGEN: "1" },
    args: [...NODE, "--test", SETUP_SUITE],
  },
  {
    id: "resolve",
    env: { MODEL_RESOLVE_GOLDEN_REGEN: "1" },
    args: [
      ...NODE,
      "scripts/tests/lib/model-resolve-golden-regen.ts",
      "scripts/tests/fixtures/model-resolve-oracle",
    ],
  },
  { id: "install", env: {}, args: [...NODE, "scripts/tests/lib/install-golden-regen.ts"] },
  { id: "extension", env: {}, args: [...NODE, "scripts/tests/lib/extension-golden-regen.ts"] },
  {
    id: "harness-curator",
    env: { HC_GOLDEN_REGEN: "1" },
    args: [...NODE, "scripts/tests/lib/harness-curator-golden-regen.ts"],
  },
  {
    id: "skill-scripts",
    env: { SKILL_GOLDEN_OVERLAYS: "1" },
    args: [...NODE, "scripts/tests/lib/skill-scripts-golden-regen.ts"],
  },
  {
    id: "skill-scripts-base",
    env: { SKILL_GOLDEN_REGEN: "1" },
    args: [...NODE, "scripts/tests/lib/skill-scripts-golden-regen.ts"],
  },
  {
    id: "packaging-release",
    env: { PACKAGING_GOLDEN_REGEN: "1" },
    args: [...NODE, "scripts/tests/lib/packaging-release-golden-regen.ts"],
  },
];

/** Live TypeScript-recorded regenerations that are not enrolled, with the reason. */
export const EXCLUDED: readonly { readonly id: string; readonly reason: string }[] = [];

/** The CI shards, one job each (golden-regen-setup, -skills, -base); every family sits in exactly one. */
export const SHARDS: Readonly<Record<string, readonly string[]>> = {
  setup: ["setup-golden"],
  skills: [
    "skill-scripts",
    "create-extension",
    "harness-curator",
    "resolve",
    "install",
    "extension",
    "taskfile-tree",
  ],
  base: ["skill-scripts-base", "packaging-release"],
};

/** The problems of a shard table: a family in no shard or in several, an empty shard, an unknown family. */
export function shardProblems(
  families: readonly string[],
  shards: Readonly<Record<string, readonly string[]>>,
): string[] {
  const problems: string[] = [];
  const placed = Object.values(shards).flat();
  for (const id of families) {
    const count = placed.filter((placedId) => placedId === id).length;
    if (count === 0) {
      problems.push(`family ${id} is in no shard`);
    } else if (count > 1) {
      const holders = Object.keys(shards).filter((name) => shards[name]?.includes(id));
      problems.push(
        `family ${id} is listed ${count} times (in ${holders.join(", ")}); it must be listed once`,
      );
    }
  }
  for (const id of new Set(placed)) {
    if (!families.includes(id)) problems.push(`shard table names unknown family ${id}`);
  }
  for (const [name, ids] of Object.entries(shards)) {
    if (ids.length === 0) problems.push(`shard ${name} holds no family`);
  }
  return problems;
}

function say(message: string): void {
  process.stdout.write(`golden-regen-selftest: ${message}\n`);
}

function complain(message: string): void {
  process.stderr.write(`golden-regen-selftest: ${message}\n`);
}

async function main(argv: readonly string[]): Promise<number> {
  const known = FAMILIES.map((family) => family.id);
  const table = shardProblems(known, SHARDS);
  if (table.length > 0) {
    complain(`SHARDS does not place every family in exactly one shard: ${table.join("; ")}`);
    return 2;
  }
  const shardNames = Object.keys(SHARDS).join(", ");
  let only: readonly string[] | undefined; // undefined: every family
  let shard: string | undefined;
  if (argv.includes("--shard")) {
    const name = argv[1];
    if (argv.length !== 2 || argv[0] !== "--shard" || name === undefined || name.startsWith("--")) {
      complain(`usage: --shard <name>, alone on the command line; shards: ${shardNames}`);
      return 2;
    }
    if (!Object.hasOwn(SHARDS, name)) {
      complain(`unknown shard ${name}; shards: ${shardNames}`);
      return 2;
    }
    shard = name;
    only = SHARDS[name];
  } else {
    const unknown = argv.filter((id) => !known.includes(id));
    if (unknown.length > 0) {
      complain(`unknown family ${unknown.join(", ")}; families: ${known.join(", ")}`);
      return 2;
    }
    only = argv.length === 0 ? undefined : argv;
  }
  if (process.platform !== "linux") {
    say("skipped: not Linux, so no regeneration was run");
    return 0;
  }
  const selected = FAMILIES.filter((family) => only === undefined || only.includes(family.id));
  if (shard !== undefined) say(`shard ${shard}: ${selected.map((family) => family.id).join(", ")}`);
  for (const excluded of EXCLUDED) say(`excluded ${excluded.id}: ${excluded.reason}`);

  const reports = await runFamiliesInCopies(selected, COPIES, {
    make: () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "golden-regen-selftest-"));
      try {
        makeCopy(dir);
      } catch (error) {
        fs.rmSync(dir, { recursive: true, force: true });
        throw error;
      }
      return dir;
    },
    run: runFamily,
    restore,
    remove: (dir) => fs.rmSync(dir, { recursive: true, force: true }),
  });
  let failed = 0;
  for (const report of reports) {
    const seconds = report.seconds.toFixed(1);
    if (report.failure === undefined) {
      say(`${report.family.id} ok (${seconds}s)`);
      continue;
    }
    failed += 1;
    if (report.tail !== "") process.stderr.write(`${report.tail}\n`);
    complain(`FAIL ${report.family.id}: ${report.failure} (${seconds}s)`);
  }
  say(
    failed === 0
      ? `all ${selected.length} families ok`
      : `${failed} of ${selected.length} families failed`,
  );
  return failed === 0 ? 0 : 1;
}

// Guarded, so that a test can import SHARDS and shardProblems without running the selftest.
const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      complain(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
