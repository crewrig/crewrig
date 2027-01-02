// place.ts — the placement of one built copy for one assistant (spec 0334 R8, R9, R10). It never builds: it saves what was changed by hand, puts
// the built copy in place through the placement of its assistant, and returns the record entry of the copy once every file is in its final
// state. The record is written by the caller only after the placement succeeded, so that no record claims a copy that did not complete.

import fs from "node:fs";

import type { Manifest } from "../../../extension/manifest.ts";
import type { Io } from "../../../extension/types.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import type { Built } from "./build.ts";
import { marketHomeOf } from "./paths.ts";
import { placeAgy } from "./place-agy.ts";
import { placeMarket } from "./place-market.ts";
import { commitDir, replaceDir } from "./place-swap.ts";
import { declaredServers } from "./declared.ts";
import {
  changedFiles,
  copyIn,
  hashTree,
  saveFiles,
  type AssistantRecord,
  type RecordedCopy,
} from "./record.ts";

/** The placement's result: the record entry of the copy. */
export interface Placed {
  readonly cli: ExtensionCli;
  readonly name: string;
  readonly copy: RecordedCopy;
}

export interface PlaceInput {
  readonly built: Built;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly io: Io;
  /** The record of the assistant as read before any write (undefined when it holds none). */
  readonly record: AssistantRecord | undefined;
  readonly publication: PublicationPlace;
  readonly artifactSha256: string;
  /** The manifest of the artifact, for the marketplace entry of Claude Code and Copilot CLI. */
  readonly manifest: Manifest;
  /** Prints a line as soon as it is known, so that a failure keeps the lines said before it (spec 0334 R9, R10). */
  readonly say: (line: string) => void;
  /** The directory the assistant starts in (spec 0335 F5); the process's directory by default. */
  readonly cwd?: string;
}

/**
 * Save the files of a copy that differ from its record, or every file of a copy that has none (spec 0334 R9), and say where. A save
 * that throws (a link in the copy, a file that cannot be read or copied) is a failure for the caller, not a crash (spec 0335 R9).
 */
export function saveHandEdits(input: PlaceInput): Outcome<void> {
  const { built, home } = input;
  if (!fs.existsSync(built.final)) return { ok: true, value: undefined };
  const previous = copyIn(input.record, built.name);
  const current = hashTree(built.final);
  if (previous !== undefined && !previous.checkable) {
    input.say(
      `${built.name}: changes made by hand to the ${built.cli} copy cannot be saved, since that copy cannot be checked`,
    );
    return { ok: true, value: undefined };
  }
  const rels = changedFiles(current, previous?.files);
  if (rels.length === 0) return { ok: true, value: undefined };
  const saved = saveFiles(home, built.cli, built.name, built.final, rels);
  if (!saved.ok) return saved;
  input.say(
    `${built.name}: ${rels.length} file(s) changed by hand in the ${built.cli} copy were saved to ${saved.value}`,
  );
  return { ok: true, value: undefined };
}

/** The placement of one built copy for its assistant, and the record entry it produces (spec 0334 R8, R10). */
export function placeOne(input: PlaceInput): Outcome<Placed> {
  const { built } = input;
  let saved: Outcome<void>;
  try {
    saved = saveHandEdits(input);
  } catch (error) {
    return { ok: false, message: `${built.name}: ${errorText(error)}; nothing was placed` };
  }
  if (!saved.ok) return { ok: false, message: `${built.name}: ${saved.message}` };

  const tool = {
    env: input.env,
    platform: input.platform,
    io: input.io,
    cwd: input.cwd ?? process.cwd(),
  };
  let registration = built.name;
  let checkable = true;
  if (built.cli === "gemini" || built.cli === "antigravity") {
    if (built.cli === "gemini") {
      try {
        const swap = replaceDir(built.copyDir, built.final);
        commitDir(swap);
      } catch (error) {
        return {
          ok: false,
          message: `${built.name}: ${errorText(error)}; nothing was placed for gemini`,
        };
      }
    } else {
      const placed = placeAgy(built, tool, input.home);
      if (!placed.ok) return placed;
      registration = placed.value.registration;
      checkable = placed.value.checkable;
      for (const note of placed.value.notes) input.say(note);
    }
  } else {
    const marketHome = marketHomeOf(built.cli, input.home);
    if (marketHome === undefined)
      return { ok: false, message: `${built.name}: no marketplace for ${built.cli}` };
    const placed = placeMarket({
      cli: built.cli,
      built,
      marketHome,
      manifest: input.manifest,
      tool,
    });
    if (!placed.ok) return placed;
    registration = placed.value.registration;
    checkable = placed.value.checkable;
    for (const note of placed.value.notes) input.say(note);
  }

  const copy: RecordedCopy = {
    version: built.version,
    artifactSha256: input.artifactSha256,
    publication: {
      forge: input.publication.forge,
      host: input.publication.host,
      repository: input.publication.repository,
    },
    locations: [{ path: built.final, registration }],
    checkable,
    files: hashTree(built.final),
    consent: {
      required: true,
      declared: { hooks: built.hooks, servers: declaredServers(input.manifest) },
    },
  };
  for (const note of built.notes) input.say(note);
  return { ok: true, value: { cli: built.cli, name: built.name, copy } };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
