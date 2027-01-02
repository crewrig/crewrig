// preflight.ts — the checks that come before the first write of an organization install (spec 0334 R8, R9, R10). For each assistant that the
// run would write to, the record must read, no name it holds may come from another publication place, and Claude Code or Copilot CLI must
// not list a plugin of the same name that another route installed, nor give an unreadable plugin list. Each refusal names the assistant, the
// copy and the command that removes it, and nothing is written for any assistant when one fails.

import path from "node:path";

import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { pluginEntriesOf } from "../plugin-list.ts";
import { ORG_MARKET, copilotMarketHomeOf } from "./paths.ts";
import { copyIn, readRecord, type AssistantRecord } from "./record.ts";

/** Whether `child` is `parent` or lies beneath it (a path comparison, with no link followed). */
function within(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** The record of `cli`, read for the run; a record that cannot be read is a refusal (spec 0334 R8). */
export function recordFor(home: string, cli: ExtensionCli): Outcome<AssistantRecord | undefined> {
  return readRecord(home, cli);
}

/** A record's name that comes from another publication place than the declarations' (spec 0334 R9). */
export function foreignPlace(
  record: AssistantRecord | undefined,
  name: string,
  place: PublicationPlace,
): string | undefined {
  const copy = copyIn(record, name);
  if (copy === undefined) return undefined;
  const same =
    copy.publication.forge === place.forge &&
    copy.publication.host === place.host &&
    copy.publication.repository === place.repository;
  if (same) return undefined;
  return `${name} is recorded for ${cliPlaceText(copy.publication)}, not for ${cliPlaceText(place)}; remove that copy first`;
}

function cliPlaceText(place: {
  readonly forge: string;
  readonly host: string;
  readonly repository: string;
}): string {
  return `${place.forge} ${place.host}/${place.repository}`;
}

/**
 * The plugin of the same name that Claude Code or Copilot CLI lists from another route than this flow's (spec 0334 R9), or a refusal
 * when the list gives no readable result. Returns undefined when the name is free or held by this flow's own route.
 */
export function sameNameElsewhere(
  cli: "claude" | "copilot",
  name: string,
  home: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  cwd?: string,
): Outcome<undefined> {
  const entries = pluginEntriesOf(env, platform, cli, cwd);
  if (entries === undefined) {
    return {
      ok: false,
      message: `${cli === "claude" ? "Claude Code" : "Copilot CLI"} gives no readable plugin list, so ${name} cannot be checked against it`,
    };
  }
  if (cli === "claude") {
    const id = `${name}@${ORG_MARKET}`;
    for (const entry of entries) {
      const listed =
        typeof entry === "object" && entry !== null
          ? (entry as Record<string, unknown>)["id"]
          : undefined;
      if (typeof listed === "string" && listed.startsWith(`${name}@`) && listed !== id) {
        return {
          ok: false,
          message: `Claude Code already lists ${listed}, installed by another route; remove it with: claude plugin uninstall ${listed} --scope user`,
        };
      }
    }
    return { ok: true, value: undefined };
  }
  const own = path.join(copilotMarketHomeOf(home), name);
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const listed = entry as Record<string, unknown>;
    if (listed["name"] !== name || listed["source"] === "builtin") continue;
    const from = typeof listed["installedFrom"] === "string" ? listed["installedFrom"] : "";
    if (from !== "" && within(from, own)) continue;
    return {
      ok: false,
      message: `Copilot CLI already lists ${name}, installed by another route${from === "" ? "" : ` from ${from}`}; remove it with: copilot plugin uninstall ${name}`,
    };
  }
  return { ok: true, value: undefined };
}
