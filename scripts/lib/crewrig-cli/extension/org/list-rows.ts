// list-rows.ts — the organization rows of `extension list` (spec 0334 R3): each locked extension with its tier `org`, its locked version and, per
// assistant, the state of spec 0321 R3 with the version that the assistant's record holds. A record of this publication place for an extension
// the lock no longer holds is shown as such; a record from another place that the lock does not name is not shown. A record that cannot be read
// is named on its own line. Nothing is fetched, no forge tool runs and nothing is written.

import fs from "node:fs";

import { antigravityPlacementOf, geminiPlacementOf, presentOn } from "../assistants.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { claudeInstalled, copilotInstalled, pluginEntriesOf } from "../plugin-list.ts";
import { copyIn, readRecord, type AssistantRecord, type RecordedCopy } from "./record.ts";
import { supportedBy, type OrgSource } from "./source.ts";

type State = "installed" | "not installed" | "not present" | "unknown";

/** The state of `name` for `cli`: its placement for Gemini CLI and Antigravity CLI, its own plugin list for the other two (spec 0321 R3). */
function stateOf(
  cli: ExtensionCli,
  name: string,
  home: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  lists: Map<string, readonly unknown[] | undefined>,
): State {
  if (!presentOn(cli, env, home)) return "not present";
  if (cli === "gemini")
    return fs.existsSync(geminiPlacementOf(home, name)) ? "installed" : "not installed";
  if (cli === "antigravity")
    return fs.existsSync(antigravityPlacementOf(home, name)) ? "installed" : "not installed";
  if (!lists.has(cli)) lists.set(cli, pluginEntriesOf(env, platform, cli));
  const entries = lists.get(cli);
  if (entries === undefined) return "unknown";
  const has = cli === "claude" ? claudeInstalled(entries)(name) : copilotInstalled(entries)(name);
  return has ? "installed" : "not installed";
}

/** The record's part of a state: its version, the place it came from when that is not this one, and whether it can be checked. */
function recordText(copy: RecordedCopy, source: OrgSource): string {
  const place = source.place;
  const foreign =
    place !== undefined &&
    (copy.publication.forge !== place.forge ||
      copy.publication.host !== place.host ||
      copy.publication.repository !== place.repository);
  const from = foreign
    ? ` from ${copy.publication.forge} ${copy.publication.host}/${copy.publication.repository}`
    : "";
  const cannot = copy.checkable ? "" : ", cannot be checked";
  return ` (recorded ${copy.version}${from}${cannot})`;
}

/** The organization rows of the listing: the lines, and whether a record could not be read (spec 0334 R3, R8). */
export function orgRows(
  source: OrgSource,
  home: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  clis: readonly ExtensionCli[],
): { readonly lines: string[]; readonly failed: boolean } {
  const lines: string[] = [];
  let failed = false;
  const lists = new Map<string, readonly unknown[] | undefined>();
  const records = new Map<ExtensionCli, AssistantRecord | undefined>();
  for (const cli of clis) {
    const read = readRecord(home, cli);
    if (!read.ok) {
      lines.push(`${read.message}`);
      failed = true;
      continue;
    }
    records.set(cli, read.value);
  }

  const locked = new Set(source.locked.map((entry) => entry.name));
  const unlocked = new Set<string>();
  const place = source.place;
  for (const record of records.values()) {
    if (record === undefined || place === undefined) continue;
    for (const [name, copy] of Object.entries(record.extensions)) {
      const same =
        copy.publication.forge === place.forge &&
        copy.publication.host === place.host &&
        copy.publication.repository === place.repository;
      if (same && !locked.has(name)) unlocked.add(name);
    }
  }

  const rows = [
    ...source.locked.map((entry) => ({
      name: entry.name,
      header: `org ${entry.name} ${entry.version}`,
    })),
    ...[...unlocked].sort().map((name) => ({ name, header: `org ${name} no longer locked` })),
  ];
  for (const row of rows) {
    const local = source.local.find((item) => item.name === row.name);
    const supported = supportedBy(local?.assistants, source.declared);
    lines.push(row.header);
    for (const cli of clis) {
      if (!records.has(cli) && failed) {
        lines.push(`  ${cli}: unknown`);
        continue;
      }
      const copy = copyIn(records.get(cli), row.name);
      if (!supported.includes(cli)) {
        lines.push(`  ${cli}: unsupported`);
        continue;
      }
      const state = stateOf(cli, row.name, home, env, platform, lists);
      lines.push(`  ${cli}: ${state}${copy === undefined ? "" : recordText(copy, source)}`);
    }
  }
  return { lines, failed };
}
