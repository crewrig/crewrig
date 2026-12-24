// usage-price-org-rig.ts — the fixtures of crewrig-usage-price-org.test.ts (spec 0320 R14): a pinned primary price list
// written into the usage root of the rig, an organization directory with its own `model-prices.org.json`, and usage
// records whose model is set by the test. Everything is offline: no price list is fetched and no record leaves the rig.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { RecordOptions } from "./usage-storage-rig.ts";
import { makeRecord } from "./usage-storage-rig.ts";
import type { RuntimeWorld } from "./runtime-rig.ts";
import { seedUsageRecords } from "./runtime-rig.ts";

export const PINNED_SHA = "a".repeat(40);
export const TABLE_FILE = "model-prices.org.json";

/** The primary price list: the pinned snapshot of the fixture. Each rate is USD per token. */
export const PRIMARY_ENTRIES = {
  "claude-sonnet-5": { input_cost_per_token: 0.000003, output_cost_per_token: 0.000015 },
  "claude-opus-fixture": { input_cost_per_token: 0.00002, output_cost_per_token: 0.0001 },
  // An alias of the primary list whose target only the organization table declares (spec 0209 alias step).
  "pointer-to-org": { aliasOf: "org-only-1" },
};

/** The organization table: one entry overrides a primary one, one is new, and the copilot settings. */
export const TABLE_ENTRIES = {
  entries: {
    "claude-sonnet-5": { input_cost_per_token: 0.00001, output_cost_per_token: 0.00005 },
    "org-only-1": { input_cost_per_token: 0.000002, output_cost_per_token: 0.000004 },
    // An alias of the organization table whose target only the primary list declares.
    "ref-to-primary": { aliasOf: "claude-opus-fixture" },
  },
  copilot: { plan: "legacy-premium-request", aiuRateUsd: 0.01 },
};

/** The usage records of the fixture carry a fixed request instant in 2026-12, so `--period 2026-12` selects them. */
const INSTANT = "2026-12-01T10:00:00.000Z";

/** Write the pinned primary price list into the usage root of the environment (spec 0209 R1, R25). */
export function pinPrimary(usageRoot: string): void {
  const dir = path.join(usageRoot, "pricelist");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${PINNED_SHA}.json`), JSON.stringify(PRIMARY_ENTRIES));
  fs.writeFileSync(
    path.join(dir, "PINNED.json"),
    JSON.stringify({ sha: PINNED_SHA, etag: null, fetchedAt: "2026-12-01T00:00:00.000Z" }),
  );
}

/** A fresh organization directory of the rig; `text` is written as its price list when given. */
export function orgDirOf(world: RuntimeWorld, name: string, text?: string): string {
  const dir = world.rig.newDir(name);
  if (text !== undefined) fs.writeFileSync(path.join(dir, TABLE_FILE), text);
  return dir;
}

/** The SHA-256 of the bytes of a table, as the price of the table names it (spec 0320 R14). */
export function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The valid table as text, with its identity. */
export function validTableText(): string {
  return `${JSON.stringify(TABLE_ENTRIES, null, 2)}\n`;
}

/** A captured record of 2026-12 for `modelId` in `cli`; `raw` carries the fields a first-party copilot price reads. */
export function recordFor(
  modelId: string,
  options: RecordOptions & { raw?: Record<string, unknown> } = {},
): ReturnType<typeof makeRecord> {
  const { raw, ...rest } = options;
  const record = makeRecord({ requestInstant: INSTANT, ...rest });
  record.modelId = modelId;
  if (raw !== undefined) record.raw = { ...(record.raw as object), ...raw };
  return record;
}

/** Seed the records of the fixture into the usage root of the environment. */
export async function seedRecords(
  world: RuntimeWorld,
  env: Record<string, string | undefined>,
  records: readonly ReturnType<typeof makeRecord>[],
): Promise<void> {
  await seedUsageRecords(world, env, records);
}

/** The JSON lines a price run writes to standard output, parsed; a line that is not JSON fails the caller's assertion. */
export function priceLines(stdout: string): Record<string, unknown>[] {
  return stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
