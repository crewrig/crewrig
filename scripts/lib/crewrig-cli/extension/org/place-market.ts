// place-market.ts — the placement of an organization copy in Claude Code or Copilot CLI through the local marketplace of the flow (spec 0334 R2,
// R10; decision D1). The built copy replaces the one in the marketplace folder, the marketplace manifest lists it, the assistant registers
// the marketplace and installs or updates the plugin, and the plugin list confirms it. Any failure after the first write is undone: the
// previous copy and the previous manifest are put back and the registration is repeated when one existed (spec 0334 R10, from the review
// of plan v2, F4). When that cannot be done, the result says so plainly.

import fs from "node:fs";
import path from "node:path";

import type { Manifest } from "../../../extension/manifest.ts";
import { upsertMarketplace } from "../../../install/marketplace.ts";
import { runTool, type ToolEnv } from "../../../install/spawn.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import { pluginEntriesOf } from "../plugin-list.ts";
import { ORG_MARKET } from "./paths.ts";
import { commitDir, replaceDir, restoreDir } from "./place-swap.ts";
import type { Built } from "./build.ts";
import type { Swap } from "./place-swap.ts";

/** What a marketplace placement reports: the registration name and whether the flow can check the copy (spec 0334 R8). */
export interface MarketPlaced {
  readonly registration: string;
  readonly checkable: boolean;
  readonly notes: readonly string[];
}

export interface MarketInput {
  readonly cli: "claude" | "copilot";
  readonly built: Built;
  readonly marketHome: string;
  readonly manifest: Manifest;
  readonly tool: ToolEnv;
}

/** The copy's own plugin listing of the entry of `name`, when the assistant lists one. */
function listedAs(entries: readonly unknown[], name: string): Record<string, unknown> | undefined {
  for (const entry of entries) {
    if (
      typeof entry === "object" &&
      entry !== null &&
      (entry as Record<string, unknown>)["name"] === name
    ) {
      return entry as Record<string, unknown>;
    }
  }
  return undefined;
}

/** Claude Code's id of a plugin in the marketplace: `<name>@<marketplace>`. */
function claudeIdOf(entries: readonly unknown[], id: string): boolean {
  return entries.some(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      (entry as Record<string, unknown>)["id"] === id,
  );
}

/** Place the built copy in the marketplace of `cli` and register it (spec 0334 D1). */
export function placeMarket(input: MarketInput): Outcome<MarketPlaced> {
  const { cli, built, marketHome, tool } = input;
  const name = built.name;
  const id = `${name}@${ORG_MARKET}`;
  const manifestFile = path.join(marketHome, ".claude-plugin", "marketplace.json");
  const previousManifest = fs.existsSync(manifestFile) ? fs.readFileSync(manifestFile) : undefined;
  const failed = (message: string): Outcome<MarketPlaced> => ({
    ok: false,
    message: `${name} ${built.version}: ${message}`,
  });
  let swap: Swap;
  try {
    swap = replaceDir(built.copyDir, built.final);
  } catch (error) {
    return failed(
      `could not put the copy in place: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let registered = false;
  const undo = (message: string): Outcome<MarketPlaced> => {
    const notes: string[] = [];
    if (previousManifest !== undefined) fs.writeFileSync(manifestFile, previousManifest);
    else fs.rmSync(manifestFile, { force: true });
    const restored = restoreDir(swap);
    if (!restored)
      notes.push(`the previous copy of ${name} could not be put back at ${built.final}`);
    if (registered && swap.previous !== undefined && restored) {
      const again =
        cli === "claude"
          ? ["claude", "plugin", "update", id, "--scope", "user"]
          : ["copilot", "plugin", "install", id];
      if (runTool(tool, again, { stdin: "ignore" }) !== 0) {
        notes.push(
          `the previous registration of ${id} could not be repeated; run: ${again.join(" ")}`,
        );
      }
    }
    return failed(`${message}${notes.length > 0 ? `; ${notes.join("; ")}` : ""}`);
  };

  try {
    upsertMarketplace(marketHome, ORG_MARKET, name, input.manifest, tool.io);
  } catch (error) {
    return undo(
      `could not write the marketplace manifest: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (cli === "claude") {
    const added = runTool(
      tool,
      ["claude", "plugin", "marketplace", "add", marketHome, "--scope", "user"],
      {
        allowSpaces: true,
        stdin: "ignore",
      },
    );
    if (added !== 0) return undo("the Claude Code marketplace could not be added");
    registered = true;
    const before = pluginEntriesOf(tool.env, tool.platform, "claude", tool.cwd);
    if (before === undefined) return undo("the Claude Code plugin list gave no readable result");
    const verb = claudeIdOf(before, id) ? "update" : "install";
    const status = runTool(tool, ["claude", "plugin", verb, id, "--scope", "user"], {
      stdin: "ignore",
    });
    if (status !== 0) return undo(`claude plugin ${verb} ${id} was refused`);
    const after = pluginEntriesOf(tool.env, tool.platform, "claude", tool.cwd);
    if (after === undefined || !claudeIdOf(after, id))
      return undo(`Claude Code does not list ${id} after the ${verb}`);
  } else {
    // A second `marketplace add` fails with "already registered" on Copilot CLI (probed, P6): the result is not judged here.
    runTool(tool, ["copilot", "plugin", "marketplace", "add", marketHome], {
      allowSpaces: true,
      stdin: "ignore",
    });
    registered = true;
    const status = runTool(tool, ["copilot", "plugin", "install", id], { stdin: "ignore" });
    if (status !== 0) return undo(`copilot plugin install ${id} was refused`);
  }

  const notes: string[] = [];
  let checkable = true;
  if (cli === "copilot") {
    const entries = pluginEntriesOf(tool.env, tool.platform, "copilot", tool.cwd);
    const entry = entries === undefined ? undefined : listedAs(entries, name);
    const from = typeof entry?.["installedFrom"] === "string" ? entry["installedFrom"] : undefined;
    if (entry === undefined) return undo(`Copilot CLI does not list ${name} after the install`);
    if (from === undefined || path.resolve(from) !== path.resolve(built.final)) {
      checkable = false;
      notes.push(
        `${name}: Copilot CLI does not report a copy loaded from the flow's folder; its copy cannot be checked`,
      );
    }
  }
  commitDir(swap);
  return { ok: true, value: { registration: id, checkable, notes } };
}
