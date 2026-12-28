// The helpers of golden-regen-shards.test.ts and golden-regen-schedule.test.ts. The scheduling tests run on fake copies and fake families that record what
// happens to them (the real copies and families are exercised by the selftest on Linux). The entry point is run as a
// child process for its argument-validation paths only (exit 2 comes before any copy of the tree).

import { spawnSync } from "node:child_process";
import path from "node:path";

import { REPO } from "./ci-reference-fixtures.ts";
import type { CopyOps, FamilyOutcome } from "./golden-regen-copies.ts";

export const ENTRY = path.join(REPO, "scripts", "tests", "lib", "golden-regen-selftest.ts");
export const NODE_ARGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
export function runEntry(args: readonly string[]) {
  return spawnSync(process.execPath, [...NODE_ARGS, ENTRY, ...args], {
    cwd: REPO,
    encoding: "utf8",
    timeout: 60_000,
  });
}

export interface Probe {
  readonly made: string[];
  readonly ran: string[];
  readonly restored: string[];
  readonly removed: string[];
  maxPerCopy: number;
  maxAtOnce: number;
}

/** Fake copies: a family takes `delay(id)` milliseconds and answers `outcome(id)`; `failMakeAt` makes that copy fail. */
export function fakeCopies(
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

export const PASS = (): FamilyOutcome => ({ failure: undefined, tail: "" });
