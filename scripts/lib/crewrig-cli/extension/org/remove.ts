// remove.ts — the removal of one organization copy from one assistant (spec 0335 R9). The steps run in this order: the path is checked against
// the one this flow gives for the name, with no link at the copy; the files changed by hand are saved (and the run says where); the
// registration is removed when the assistant lists it; the folder is moved under `~/.crewrig/org-extensions/`, outside what any assistant
// scans, and deleted there; the marketplace entry is dropped; the record entry is dropped last. Each part may already be done, so a rerun
// finishes a removal that stopped. Nothing is deleted at a path this flow did not derive itself: the record is only compared with that path.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { Io } from "../../../extension/types.ts";
import { dropMarketplaceEntry } from "../../../install/marketplace.ts";
import { runTool } from "../../../install/spawn.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { escapeLine } from "../../runtime/writer.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import { finalOf, marketHomeOf, orgRootOf } from "./paths.ts";
import { copyStateOf, registrationOf } from "./current.ts";
import { SAFE_SEGMENT } from "./shapes.ts";
import {
  changedFiles,
  hashTree,
  readRecord,
  saveFiles,
  writeRecord,
  type RecordedCopy,
} from "./record.ts";

/**
 * What removing one copy from one assistant did: whether its folder was there, and whether the assistant still lists it as disabled; or the
 * reason it stopped.
 */
export type RemoveOutcome = Outcome<{ readonly gone: boolean; readonly disabled: boolean }>;

export interface RemoveInput {
  readonly cli: ExtensionCli;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly io: Io;
  /** The directory the assistant starts in (spec 0335 F5). */
  readonly cwd: string;
  readonly name: string;
  /** The record entry of the copy as it was read for the run. */
  readonly copy: RecordedCopy;
  /** Prints each line as it is known. */
  readonly say: (line: string) => void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The command that removes a registration of the copy, with `--keep-data` so that what the plugin stored is not deleted (spec 0335 U4). */
function unregisterArgv(cli: ExtensionCli, name: string): readonly string[] {
  if (cli === "claude") {
    return [
      "claude",
      "plugin",
      "uninstall",
      registrationOf(cli, name),
      "--scope",
      "user",
      "--keep-data",
    ];
  }
  if (cli === "copilot") return ["copilot", "plugin", "uninstall", registrationOf(cli, name)];
  return ["agy", "plugin", "uninstall", name];
}

/** Whether `file` is a link itself (a link above it, which the placement accepted, is not judged). */
function isLinkAt(file: string): boolean {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

/** Remove the copy of `name` from `cli` (spec 0335 R9). A failure names its reason and leaves the record entry in place. */
export function removeCopy(input: RemoveInput): RemoveOutcome {
  const { cli, home, env, platform, io, cwd, name, copy, say } = input;
  // Set once the assistant has dropped the copy or the folder has left its place: it no longer works from then on (spec 0335 R8).
  let broken = false;
  const fail = (message: string): RemoveOutcome => ({
    ok: false,
    message: broken
      ? `${message}; the copy no longer works and its record entry stays: untick it again to finish the removal`
      : `${message}; the copy is not removed further and its record entry stays`,
  });
  if (!SAFE_SEGMENT.test(name)) return fail(`${name} is not one path segment`);

  // The one path this flow gives the copy, and the registration it gives it: the record must name exactly these, or nothing is removed.
  const final = finalOf(cli, home, name);
  const registration = registrationOf(cli, name);
  for (const location of copy.locations) {
    if (
      path.resolve(location.path) !== path.resolve(final) ||
      location.registration !== registration
    ) {
      return fail(
        `the record names ${escapeLine(location.path)} (${escapeLine(location.registration)}), which is not the ${cli} place of ${name} (${final}, ${registration})`,
      );
    }
  }
  if (isLinkAt(final)) return fail(`${final} is a link, which a copy does not hold`);
  const stat = fs.lstatSync(final, { throwIfNoEntry: false });
  if (stat !== undefined && !stat.isDirectory()) return fail(`${final} is not a folder`);

  const state = copyStateOf({ cli, home, name, env, platform, cwd });
  if (cli !== "gemini" && state.listed === undefined) {
    return fail(
      `the ${cli} plugin list cannot be read, so the registration of ${name} is not known`,
    );
  }

  // The changes made by hand are saved before anything is removed (spec 0334 R9; the run says where).
  if (state.present) {
    if (!copy.checkable) {
      say(
        `${name}: changes made by hand to the ${cli} copy cannot be saved, since that copy cannot be checked`,
      );
    } else {
      let changed: readonly string[];
      let saved: Outcome<string> | undefined;
      try {
        // A copy that can be checked but now holds a link or an unreadable file throws here: the save failed, so nothing is removed.
        changed = changedFiles(hashTree(final), copy.files);
        if (changed.length > 0) saved = saveFiles(home, cli, name, final, changed);
      } catch (error) {
        return fail(
          `the changes made by hand could not be saved (${escapeLine(errorText(error))})`,
        );
      }
      if (saved !== undefined) {
        if (!saved.ok) return fail(saved.message);
        say(
          `${name}: ${changed.length} file(s) changed by hand in the ${cli} copy were saved to ${saved.value}`,
        );
      }
    }
  }

  if (state.listed === true) {
    const argv = unregisterArgv(cli, name);
    const status = runTool({ env, platform, io, cwd }, argv, { stdin: "ignore" });
    if (status !== 0) return fail(`${argv.join(" ")} was refused`);
    broken = true;
  }

  // The folder is looked at again: an unregistration may have removed it (Antigravity CLI deletes its own copy, spec 0335 U8).
  if (fs.lstatSync(final, { throwIfNoEntry: false }) !== undefined) {
    // Moved under the flow's own state folder first: an assistant that scans its extension folders never sees the copy being deleted.
    const aside = path.join(
      orgRootOf(home),
      "removing",
      `${name}-${crypto.randomBytes(6).toString("hex")}`,
    );
    try {
      fs.mkdirSync(path.dirname(aside), { recursive: true });
      fs.renameSync(final, aside);
      broken = true;
    } catch (error) {
      return fail(`${final} could not be moved aside (${errorText(error)})`);
    }
    try {
      fs.rmSync(aside, { recursive: true, force: true });
    } catch (error) {
      return fail(
        `${aside} could not be deleted (${errorText(error)}); it is outside the assistant's folders`,
      );
    }
  }

  const market = marketHomeOf(cli, home);
  if (market !== undefined) {
    try {
      dropMarketplaceEntry(market, name);
    } catch (error) {
      return fail(`the marketplace entry of ${name} could not be dropped (${errorText(error)})`);
    }
  }

  // The record is read again, so that the entries of the other extensions are kept as they are now.
  const current = readRecord(home, cli);
  if (!current.ok) return fail(current.message);
  if (current.value !== undefined && Object.hasOwn(current.value.extensions, name)) {
    const extensions: Record<string, RecordedCopy> = { ...current.value.extensions };
    delete extensions[name];
    try {
      writeRecord(home, { assistant: cli, extensions });
    } catch (error) {
      return fail(`the record could not be written (${errorText(error)})`);
    }
  }
  // `copilot plugin uninstall` only disables the entry of a live plugin and keeps it listed (runbook probe U5).
  const disabled = cli === "copilot" && state.listed === true;
  return { ok: true, value: { gone: !state.present, disabled } };
}
