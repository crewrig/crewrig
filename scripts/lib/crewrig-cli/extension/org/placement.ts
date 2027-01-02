// placement.ts — the placement of the consented organization copies for one assistant (spec 0334 R8, R10). The copies are placed in the order of
// the prepared run, one by one; after each success the record of the assistant is written with that copy, so that a later failure leaves the
// record true. The first failure stops the placement for this assistant and is returned; the caller stops the run and exits 1.

import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import type { Io } from "../../../extension/types.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { placeOne } from "./place.ts";
import type { Prepared } from "./prepare.ts";
import { readRecord, writeRecord, type RecordedCopy } from "./record.ts";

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
  /** Prints each line as it is known (spec 0334 R9, R10). */
  readonly say: (line: string) => void;
  /** The directory the assistant starts in (spec 0335 F5). */
  readonly cwd?: string;
}

/** The names of the copies placed for `cli`, and for a failure the message of the first one that failed (spec 0334 R10). */
export type PlacementOutcome =
  | { readonly ok: true; readonly placed: readonly string[] }
  | { readonly ok: false; readonly message: string; readonly placed: readonly string[] };

/**
 * Place the consented copies for `cli`, writing its record after each one; the first failure stops it, with the names placed before. The
 * record is read again before each copy (spec 0335 F1): a copy placed earlier in the run, by this call or another, keeps its entry.
 */
export function placeFor(input: PlacementInput): PlacementOutcome {
  const placed: string[] = [];
  for (const item of input.prepared.extensions) {
    const build = item.builds.find((built) => built.cli === input.cli);
    if (build === undefined || !input.consented.has(item.locked.name)) continue;
    const current = readRecord(input.home, input.cli);
    if (!current.ok) return { ok: false, message: current.message, placed };
    const extensions: Record<string, RecordedCopy> = { ...(current.value?.extensions ?? {}) };
    const result = placeOne({
      built: build,
      home: input.home,
      env: input.env,
      platform: input.platform,
      io: input.io,
      record: current.value,
      publication: input.publication,
      artifactSha256: item.locked.sha256,
      manifest: item.verified.manifest,
      say: input.say,
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    });
    if (!result.ok) return { ok: false, message: result.message, placed };
    extensions[item.locked.name] = result.value.copy;
    writeRecord(input.home, { assistant: input.cli, extensions });
    placed.push(item.locked.name);
  }
  return { ok: true, placed };
}
