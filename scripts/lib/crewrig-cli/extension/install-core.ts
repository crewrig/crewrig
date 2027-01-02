// install-core.ts — the placement of the `core` and `library` extensions for one assistant (spec 0321 R1 to R7, R11, R12). The installer
// modules of scripts/lib/install/ do the work, as before; their tools now receive a closed standard input (spec 0334 R11), so that no tool can
// read an answer the flow asks. Nothing here is written for an organization extension: those are placed by org/placement.ts.

import type { ExtensionCli } from "../runtime/families.ts";
import { installAntigravityExtension } from "../../install/antigravity-plugin.ts";
import { installClaudePlugin } from "../../install/claude-plugin.ts";
import { installCopilotPlugin } from "../../install/copilot-plugin.ts";
import { installOne } from "../../install/extension.ts";
import type { ExtensionInputs } from "../../install/extension.ts";
import { MARKET_NAME, claudeMarketHome, geminiBuildRootOf, renderRootOf } from "./assistants.ts";
import { entryInputOf, installCtxOf } from "./context.ts";
import type { ExtensionRun } from "./index.ts";
import type { Extension, Trees } from "./trees.ts";

export interface CoreScope {
  readonly run: ExtensionRun;
  readonly trees: Trees;
  readonly home: string;
  readonly yaml: unknown;
}

/** Place every core or library extension for one assistant; the name of the one that failed, or undefined when all were placed. */
export async function placeCoreFor(
  cli: ExtensionCli,
  extensions: readonly Extension[],
  scope: CoreScope,
): Promise<string | undefined> {
  for (const extension of extensions) {
    let status: number;
    try {
      status = await placeOne(cli, extension, scope);
    } catch (error) {
      scope.run.io.err(`Error: ${error instanceof Error ? error.message : String(error)}`);
      status = 1;
    }
    if (status !== 0) return `install ${extension.name}`;
  }
  return undefined;
}

/** One installer module's call for one extension and assistant; its status (0 or 1). */
function placeOne(cli: ExtensionCli, extension: Extension, scope: CoreScope): Promise<number> {
  const { run, trees, home, yaml } = scope;
  const name = extension.name;
  switch (cli) {
    case "gemini": {
      const inputs: ExtensionInputs = {
        treeDir: trees.dist,
        buildRoot: geminiBuildRootOf(home, name),
        yaml,
      };
      return installOne(installCtxOf(run), name, "install", [], inputs).then(normalise);
    }
    case "claude":
      return installClaudePlugin(entryInputOf(run, [name], yaml), {
        treeDir: trees.dist,
        marketHome: claudeMarketHome(home),
        marketName: MARKET_NAME,
        toolStdin: "ignore",
      }).then(normalise);
    case "copilot":
      return installCopilotPlugin(entryInputOf(run, [name], yaml), {
        treeDir: trees.dist,
        renderRoot: renderRootOf("copilot", home),
        toolStdin: "ignore",
      }).then(normalise);
    case "antigravity":
      return installAntigravityExtension(entryInputOf(run, [name], yaml), {
        treeDir: trees.dist,
        renderRoot: renderRootOf("antigravity", home),
        toolStdin: "ignore",
      }).then(normalise);
  }
}

/** The modules return their status; only 0 is success, every other value is the failure of R7. */
function normalise(status: number): number {
  return status === 0 ? 0 : 1;
}
