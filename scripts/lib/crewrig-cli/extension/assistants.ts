// assistants.ts — the four assistants of the `extension` family, their presence on this machine and the stable places the
// flow renders into and reads from (spec 0321 R1, R3, R12, R13). Presence is the test the fork mode's umbrella makes
// (scripts/lib/install/all.ts), so both modes agree on what is present. Every path is under `<home>`: `<home>/.gemini`
// for Gemini CLI, never GEMINI_HOME, and `<home>/.crewrig` for the renders, which lie outside the version root.

import path from "node:path";

import { binaryAvailable, geminiAvailable } from "../../install/all.ts";
import type { Env } from "../../extension/types.ts";
import type { ExtensionCli } from "../runtime/families.ts";

/** The report order of the flow: the umbrella's order of the task form (scripts/lib/install/all.ts). */
export const ASSISTANTS: readonly ExtensionCli[] = ["gemini", "claude", "copilot", "antigravity"];

/** The Claude Code marketplace name of the flow (spec 0321 R1): fixed, and not of the form `<folder>-local`. */
export const MARKET_NAME = "crewrig-launcher";

/** The executable each assistant is present through; Gemini CLI is also present through its home directory. */
const BINARY: Readonly<Record<Exclude<ExtensionCli, "gemini">, string>> = {
  claude: "claude",
  copilot: "copilot",
  antigravity: "agy",
};

/** `<home>/.gemini`, the Gemini home every placement hangs from (spec 0321 R1). */
export function geminiHomeOf(home: string): string {
  return path.join(home, ".gemini");
}

/** Whether `cli` is present on this machine: its binary on the PATH of `env`, or for Gemini CLI its home too. */
export function presentOn(cli: ExtensionCli, env: Env, home: string): boolean {
  if (cli === "gemini") return geminiAvailable(env, geminiHomeOf(home)) === true;
  return binaryAvailable(BINARY[cli], env) === true;
}

/** The Claude Code marketplace home of the flow: persistent, never removed by the flow (spec 0321 R12). */
export function claudeMarketHome(home: string): string {
  return path.join(home, ".crewrig", "claude-marketplace");
}

/** The render root of Copilot CLI or Antigravity CLI: `<home>/.crewrig/extensions/<cli>`, one stable path (R12). */
export function renderRootOf(cli: "copilot" | "antigravity", home: string): string {
  return path.join(home, ".crewrig", "extensions", cli);
}

/** The build root of one Gemini CLI render: `<home>/.crewrig/extensions/gemini/<name>`, its `build/` beneath (R12). */
export function geminiBuildRootOf(home: string, name: string): string {
  return path.join(home, ".crewrig", "extensions", "gemini", name);
}

/** Where Gemini CLI reads an installed extension: the copy placement of the task form too (spec 0321 R1). */
export function geminiPlacementOf(home: string, name: string): string {
  return path.join(geminiHomeOf(home), "extensions", name);
}

/** Where Antigravity CLI keys an installed plugin: `<gemini home>/config/plugins/<plugin.json name>` (R1). */
export function antigravityPlacementOf(home: string, plugin: string): string {
  return path.join(geminiHomeOf(home), "config", "plugins", plugin);
}
