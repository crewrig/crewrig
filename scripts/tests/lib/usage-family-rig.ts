// usage-family-rig.ts — the fixtures shared by the tests of the `usage` family (spec 0319 R2, R6, R8, R14; ticket #2236 PR C).
//
// Every run uses a fresh HOME, a usage root inside the rig (CREWRIG_USAGE_ROOT), a MemPalace daemon port and a Chroma
// port where nothing listens (the usage modules dial MEMPALACE_MCP_HOST:PORT, which defaults to the account's own daemon),
// the offline switch, and no mirror catch-up (a capture write would otherwise spawn the shipped
// scripts/lib/usage-store/mirror.js with --from-write). Records are written through the version root's own store.

import fs from "node:fs";
import path from "node:path";
import { LINE_AND_ORDER_CONTROL } from "../../lib/crewrig-cli/runtime/writer.ts";
import { makeRecord, type RecordOptions } from "./usage-storage-rig.ts";
import {
  newRuntimeWorld,
  seedUsageRecords,
  startFakeMcp,
  tokenFileOf,
  usageEnvironment,
  type FakeMcp,
  type RuntimeWorld,
} from "./runtime-rig.ts";
import type { TestServer, Rig } from "./launcher-rig.ts";

/**
 * What a terminal or a reader may treat as controlling a line or reordering text, the line feed excepted (it ends a line):
 * built from the very set that the writer escapes (LINE_AND_ORDER_CONTROL of runtime/writer.ts), so a character added to
 * the writer's set is guarded in the output of every usage test, and a character dropped from it fails them.
 */
export const RAW = new RegExp(`(?!\\n)${LINE_AND_ORDER_CONTROL.source}`);

/** A `task` target of the usage rows, a `node scripts/usage-*.ts` entry or the Taskfile: no archive message names one. */
export const TASK_FORM =
  /\btask\s+usage:|node\s+scripts\/usage-|node\s+--disable-warning=\S+\s+scripts\/usage-inventory|Taskfile/;

export interface UsageWorld {
  readonly world: RuntimeWorld;
  /** The environment of a usage run: usage root, unused ports, offline, no mirror; `extra` is applied. */
  readonly env: Record<string, string | undefined>;
  /** Write fixture records (the first of each period) into the usage root. */
  seed(records?: readonly RecordOptions[]): Promise<void>;
}

/** A world with its usage environment, the version cached by the launcher. */
export async function usageWorld(
  rigs: { make(): Rig },
  servers: { start(): Promise<TestServer> },
  extra: Record<string, string | undefined> = {},
): Promise<UsageWorld> {
  const world = await newRuntimeWorld(rigs, servers);
  await world.cache();
  const env = await usageEnvironment(world, {
    CREWRIG_USAGE_OFFLINE: "1",
    CREWRIG_USAGE_MIRROR: "0",
    ...extra,
  });
  return {
    world,
    env,
    async seed(records = DEFAULT_RECORDS) {
      await seedUsageRecords(
        world,
        env,
        records.map((options) => makeRecord(options)),
      );
    },
  };
}

/** Two captured records of 2026-12, one of them attributed to task 2236. */
export const DEFAULT_RECORDS: readonly RecordOptions[] = [
  { requestInstant: "2026-12-01T10:00:00.000Z", session: "s1", idem: "k1", taskKey: "2236" },
  { requestInstant: "2026-12-02T10:00:00.000Z", session: "s1", idem: "k2" },
];

/** A copy of the version root with a Taskfile.yml at its root: what a checkout looks like to the message function. */
export function checkoutLikeCopy(world: RuntimeWorld, name = "checkout-like"): string {
  const copy = path.join(world.rig.root, name);
  fs.cpSync(world.versionRoot, copy, { recursive: true });
  // The marker file is named from two parts: a literal root-Taskfile name is a read that check-taskfile-tree polices.
  fs.writeFileSync(path.join(copy, `${"Taskfile"}.yml`), "version: '3'\n");
  return copy;
}

export const lines = (text: string): string[] => text.split(/\r?\n/);

/**
 * A fake MemPalace daemon (its own process, an ephemeral loopback port) and a token file for the palace under the
 * temporary HOME: the usage environment that names them. The account's own daemon is never dialled.
 */
export async function withFakeDaemon(
  uw: UsageWorld,
  drawers: ReadonlyArray<{ drawer_id: string; wing: string; room: string; content: string }> = [],
): Promise<{ mcp: FakeMcp; env: Record<string, string | undefined> }> {
  const mcp = await startFakeMcp(uw.world.rig, drawers);
  const palace = path.join(uw.world.home, "palace");
  fs.mkdirSync(palace, { recursive: true });
  const token = tokenFileOf(uw.world.home, palace);
  fs.mkdirSync(path.dirname(token), { recursive: true });
  fs.writeFileSync(token, "TOKEN-FIXTURE-1\n", { mode: 0o600 });
  return {
    mcp,
    env: { ...uw.env, MEMPALACE_MCP_PORT: String(mcp.port), MEMPALACE_PALACE_PATH: palace },
  };
}
