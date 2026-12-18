// install.ts — the install of the `extension` family (spec 0321 R1 to R7, R12, R13). The checks of trees.ts run first and
// nothing is written when one fails. Then each assistant present is driven through the installer modules of
// scripts/lib/install/ (R11), with the inputs of the flow: the archive's tree, the stable renders (R12), the Claude Code
// marketplace of the flow (R1) and the vendored YAML library. A failure while placing names the assistant and the step
// and stops the run; nothing is rolled back (R6, R7).

import type { ExtensionCli } from "../runtime/families.ts";
import type { ExtensionRequest, ExtensionRun } from "./index.ts";
import {
  ASSISTANTS,
  MARKET_NAME,
  claudeMarketHome,
  geminiBuildRootOf,
  presentOn,
  renderRootOf,
} from "./assistants.ts";
import { entryInputOf, installCtxOf } from "./context.ts";
import { loadVendoredYaml } from "../compile.ts";
import { installAntigravityExtension } from "../../install/antigravity-plugin.ts";
import { installClaudePlugin } from "../../install/claude-plugin.ts";
import { installCopilotPlugin } from "../../install/copilot-plugin.ts";
import { installOne } from "../../install/extension.ts";
import type { ExtensionInputs } from "../../install/extension.ts";
import { homeOf } from "../../install/ctx.ts";
import { pickExtensions } from "./trees.ts";
import type { Extension, Trees } from "./trees.ts";

type InstallRequest = Extract<ExtensionRequest, { readonly subcommand: "install" }>;

interface Scope {
  readonly run: ExtensionRun;
  readonly trees: Trees;
  readonly home: string;
  readonly yaml: unknown;
}

/** Install the requested extensions for the assistants present; 0 on success, 1 on a failed check or placement. */
export async function installFlow(
  request: InstallRequest,
  trees: Trees,
  run: ExtensionRun,
): Promise<0 | 1> {
  const picked = pickExtensions(trees, request.names);
  if (!picked.ok) {
    run.io.err(picked.message);
    return 1;
  }
  const problems = picked.picked.flatMap((extension) => extension.problems);
  if (problems.length > 0) {
    for (const line of problems) run.io.err(line);
    return 1;
  }
  if (picked.picked.length === 0) {
    run.io.out("No extension to install: the core and library tiers hold none.");
    return 0;
  }

  const home = homeOf(run.env, process.platform);
  const requested = ASSISTANTS.filter(
    (cli) => request.clis.length === 0 || request.clis.includes(cli),
  );
  const present = requested.filter((cli) => presentOn(cli, run.env, home));
  if (present.length === 0) {
    for (const cli of requested) run.io.out(`[SKIPPED] ${cli}: not present on this machine`);
    run.io.out("No assistant is present on this machine: nothing was installed.");
    return 0;
  }

  let yaml: unknown;
  try {
    yaml = await loadVendoredYaml(run.versionRoot);
  } catch {
    run.io.err(
      "Error: the YAML library of this framework version is missing (dist/vendor/js-yaml).",
    );
    return 1;
  }
  const scope: Scope = { run, trees, home, yaml };
  const names = picked.picked.map((extension) => extension.name).join(", ");
  for (const cli of requested) {
    if (!present.includes(cli)) {
      run.io.out(`[SKIPPED] ${cli}: not present on this machine`);
      continue;
    }
    const failed = await placeAll(cli, picked.picked, scope);
    if (failed !== undefined) {
      run.io.err(`[FAILED] ${cli}: ${failed}`);
      return 1;
    }
    run.io.out(`[INSTALLED] ${cli}: ${names}`);
  }
  return 0;
}

/** Place every extension for one assistant; the step that failed, or undefined when all were placed. */
async function placeAll(
  cli: ExtensionCli,
  extensions: readonly Extension[],
  scope: Scope,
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
function placeOne(cli: ExtensionCli, extension: Extension, scope: Scope): Promise<number> {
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
      }).then(normalise);
    case "copilot":
      return installCopilotPlugin(entryInputOf(run, [name], yaml), {
        treeDir: trees.dist,
        renderRoot: renderRootOf("copilot", home),
        allowSpaces: true,
      }).then(normalise);
    case "antigravity":
      return installAntigravityExtension(entryInputOf(run, [name], yaml), {
        treeDir: trees.dist,
        renderRoot: renderRootOf("antigravity", home),
        allowSpaces: true,
      }).then(normalise);
  }
}

/** The modules return their status; only 0 is success, every other value is the failure of R7. */
function normalise(status: number): number {
  return status === 0 ? 0 : 1;
}
