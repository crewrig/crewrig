// placement.ts — the placement of the consented organization copies for one assistant (spec 0334 R8, R10). The copies are placed in the order of
// the prepared run, one by one; after each success the record of the assistant is written with that copy, so that a later failure leaves the
// record true. The first failure stops the placement for this assistant and is returned; the caller stops the run and exits 1.

import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import type { Io } from "../../../extension/types.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { placeOne } from "./place.ts";
import type { Prepared } from "./prepare.ts";
import { writeRecord, type RecordedCopy } from "./record.ts";

export interface PlacementInput {
  readonly prepared: Prepared;
  /** The extensions the consent let through (spec 0334 R11); the others are not placed for any assistant. */
  readonly consented: ReadonlySet<string>;
  readonly cli: ExtensionCli;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly io: Io;
  readonly publication: PublicationPlace;
}

/** Place the consented copies for `cli`, writing its record after each one; the lines to print, or the first failure. */
export function placeFor(input: PlacementInput): Outcome<readonly string[]> {
  const lines: string[] = [];
  const base = input.prepared.records.get(input.cli);
  const extensions: Record<string, RecordedCopy> = { ...(base?.extensions ?? {}) };
  for (const item of input.prepared.extensions) {
    const build = item.builds.find((built) => built.cli === input.cli);
    if (build === undefined || !input.consented.has(item.locked.name)) continue;
    const placed = placeOne({
      built: build,
      home: input.home,
      env: input.env,
      platform: input.platform,
      io: input.io,
      record: { assistant: input.cli, extensions },
      publication: input.publication,
      artifactSha256: item.locked.sha256,
      manifest: item.verified.manifest,
    });
    if (!placed.ok) return placed;
    extensions[item.locked.name] = placed.value.copy;
    writeRecord(input.home, { assistant: input.cli, extensions });
    lines.push(...placed.value.lines);
  }
  return { ok: true, value: lines };
}
