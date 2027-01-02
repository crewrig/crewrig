// current.ts — what an assistant holds for one organization copy now (spec 0335 R6, R9): whether the folder the assistant loads it from is
// there, the SHA-256 of its files as they are, and whether the assistant lists it, where the assistant can be asked. A plugin list that
// cannot be read is "cannot be asked", never "not listed", so that neither an unchanged copy nor a removal depends on a guess. Gemini CLI
// keeps no list, so its registration is never asked.

import fs from "node:fs";
import path from "node:path";

import type { ExtensionCli } from "../../runtime/families.ts";
import { isRecord, pluginEntriesOf } from "../plugin-list.ts";
import { ORG_MARKET, finalOf } from "./paths.ts";
import { hashTree } from "./record.ts";

/** What one assistant holds for one organization copy. */
export interface CopyState {
  /** The folder the assistant loads the copy from exists (a link counts as present). */
  readonly present: boolean;
  /** The SHA-256 of every file now; undefined when the folder holds a link, which a copy does not hold. */
  readonly files: Readonly<Record<string, string>> | undefined;
  /** Whether the assistant lists the copy; undefined when its list cannot be read or the assistant keeps none. */
  readonly listed: boolean | undefined;
  /** Whether the assistant lists the copy as enabled; undefined wherever `listed` is. */
  readonly registered: boolean | undefined;
}

/** The registration an assistant knows a copy of `name` by (spec 0334 D1): `<name>@crewrig-launcher` in Claude Code and Copilot CLI, the name elsewhere. */
export function registrationOf(cli: ExtensionCli, name: string): string {
  return cli === "claude" || cli === "copilot" ? `${name}@${ORG_MARKET}` : name;
}

/** The state of the copy of `name` for `cli` at `home`, with the assistant asked in `cwd`. */
export function copyStateOf(input: {
  readonly cli: ExtensionCli;
  readonly home: string;
  readonly name: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly cwd: string;
}): CopyState {
  const { cli, home, name, env, platform, cwd } = input;
  const final = finalOf(cli, home, name);
  const present = fs.existsSync(final);
  let files: Record<string, string> | undefined = {};
  if (present) {
    try {
      files = hashTree(final);
    } catch {
      files = undefined;
    }
  }
  const state = { present, files };
  if (cli === "gemini") return { ...state, listed: undefined, registered: undefined };
  const entries = pluginEntriesOf(env, platform, cli, cwd);
  if (entries === undefined) return { ...state, listed: undefined, registered: undefined };
  const held = entries.filter((entry) => isRecord(entry) && matches(cli, name, final, entry));
  return {
    ...state,
    listed: held.length > 0,
    registered: held.some((entry) => isRecord(entry) && entry["enabled"] !== false),
  };
}

/** Whether a listed entry is the copy of `name` (Claude Code and Copilot CLI by id or marketplace, Antigravity CLI by name and path). */
function matches(
  cli: ExtensionCli,
  name: string,
  final: string,
  entry: Record<string, unknown>,
): boolean {
  if (cli === "claude") return entry["id"] === registrationOf(cli, name);
  if (cli === "copilot") return entry["name"] === name && entry["marketplace"] === ORG_MARKET;
  if (cli === "antigravity") {
    return (
      entry["name"] === name &&
      typeof entry["path"] === "string" &&
      path.resolve(entry["path"]) === path.resolve(final)
    );
  }
  return false;
}
