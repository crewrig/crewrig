// antigravity-plugin.ts — twin of scripts/install-antigravity-extension.ts (spec 0255 R10): build
// into dist-antigravity-plugin/<name>, `agy plugin install <dir>`, then resolve `${extensionRoot}`.

import type { EntryInput } from "../extension/entry-ctx.ts";
import { resolveTokens } from "./antigravity-tokens.ts";
import { buildPlugin, distDir, prepare } from "./plugin-common.ts";
import type { PluginInputs } from "./plugin-common.ts";
import { createPluginCtx } from "./plugin-ctx.ts";
import { runTool } from "./spawn.ts";

/** Run the installer and return its exit status; never exits the process. */
export async function installAntigravityExtension(
  input: EntryInput,
  inputs: PluginInputs = {},
): Promise<number> {
  const ctx = createPluginCtx(input);
  const prepared = prepare(
    ctx,
    {
      script: "install-antigravity-extension.ts",
      binary: "agy",
      missing: "Error: 'agy' CLI is required. Install Antigravity CLI first.",
    },
    inputs.treeDir,
  );
  if (prepared === null) return 1;
  const out = distDir(ctx, "dist-antigravity-plugin", prepared.name, inputs.renderRoot);
  const built = await buildPlugin(ctx, "antigravity", prepared.extDir, out);
  if (built !== 0) return built;
  // The render path is a path argument: it may hold a space (`C:\Users\John Doe`) through a `.cmd` shim.
  const status = runTool(ctx, ["agy", "plugin", "install", out], {
    allowSpaces: true,
    stdin: inputs.toolStdin,
  });
  if (status !== 0) return status;
  if (!resolveTokens(out, ctx.home, ctx.io)) return 1;
  ctx.io.out("");
  ctx.io.out(`Plugin '${prepared.name}' installed. Restart Antigravity CLI to pick up the plugin.`);
  return 0;
}
