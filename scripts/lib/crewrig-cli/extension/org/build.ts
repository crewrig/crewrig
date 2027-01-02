// build.ts — the builds of one organization extension for one assistant, into the run's staging directory (spec 0334 R1, R2, R11). The
// builders of scripts/lib/extension render each copy with the launched-file delivery of spec 0334 (the files the artifact holds, and the folder
// the copy is placed in). The hook file that an assistant's plugin loads is written here too, by the same emitter that build-extension uses.
// Nothing is placed: placement (place.ts) copies what this module built. A refusal names the extension, the assistant and the fault.

import path from "node:path";

import { buildMain } from "../../../extension/build-main.ts";
import { createCtx } from "../../../extension/entry-ctx.ts";
import type { EntryInput } from "../../../extension/entry-ctx.ts";
import { emitHooks } from "../../../extension/gemini-render.ts";
import { createGapChannel } from "../../../extension/gap-record.ts";
import { resolvedEntries } from "../../../extension/hooks-resolve.ts";
import { extBuildDir, valueAt } from "../../../extension/manifest.ts";
import { mcpDelivery } from "../../../extension/mcp-delivery.ts";
import type {
  ExtCtx,
  Io,
  JsonValue,
  LaunchedDelivery,
  Target,
  TargetTable,
} from "../../../extension/types.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { finalOf } from "./paths.ts";
import type { RecordedHook } from "./record.ts";
import { commandRoutes } from "./routes.ts";
import type { Verified } from "./verify.ts";

/** One built copy, ready to place: the folder the build holds, the folder it will occupy, its hooks and the lines of what it cannot receive. */
export interface Built {
  readonly cli: ExtensionCli;
  readonly name: string;
  readonly version: string;
  readonly copyDir: string;
  readonly final: string;
  readonly hooks: readonly RecordedHook[];
  /** One line per launched command the assistant cannot receive (spec 0334 R2), never dropped in silence. */
  readonly notes: readonly string[];
}

export interface BuildInput {
  readonly cli: ExtensionCli;
  readonly verified: Verified;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly io: Io;
  readonly yaml: unknown;
  readonly versionRoot: string;
  /** The staging directory of the run; this build writes under `<staging>/<cli>/`. */
  readonly staging: string;
}

type PluginBuild = (
  ctx: ExtCtx,
  extArg: string,
  outArg: string | undefined,
) => number | Promise<number>;

/** The builder of a plugin target, loaded on demand as plugin-main.ts loads it. */
async function pluginBuilder(cli: Exclude<ExtensionCli, "gemini">): Promise<PluginBuild> {
  switch (cli) {
    case "claude":
      return (await import("../../../extension/plugin-claude.ts")).buildClaudePlugin;
    case "copilot":
      return (await import("../../../extension/plugin-copilot.ts")).buildCopilotPlugin;
    case "antigravity":
      return (await import("../../../extension/plugin-antigravity.ts")).buildAntigravityPlugin;
  }
}

/** Whether the manifest declares a non-empty value at `at`. */
function declares(manifest: Map<string, JsonValue>, ...at: string[]): boolean {
  const value = valueAt(manifest, ...at);
  if (value === undefined || value === null || value === false) return false;
  if (value instanceof Map) return value.size > 0;
  if (Array.isArray(value) || typeof value === "string") return value.length > 0;
  return true;
}

/** The progress lines of a builder: the install prints its own, so only the builder's warnings (on standard error) remain. */
const quiet = (): void => undefined;

/** The lines for the launched commands that `cli` cannot receive (spec 0334 R2): a language server outside Claude Code, an MCP server with no delivery. */
function notesOf(cli: ExtensionCli, verified: Verified, table: TargetTable): string[] {
  const notes: string[] = [];
  const { name, manifest } = verified;
  if (cli !== "claude" && declares(manifest, "claude", "lsp")) {
    notes.push(
      `${name}: ${cli} receives no language server, so its launched command is not installed`,
    );
  }
  if (declares(manifest, "mcpServers") && !mcpDelivery(cli as Target, table)) {
    notes.push(`${name}: ${cli} receives no MCP server, so its launched command is not installed`);
  }
  return notes;
}

/** The hooks an assistant would receive from the artifact: the entries that have a counterpart on it (spec 0324), for the consent. */
function hooksOf(cli: ExtensionCli, verified: Verified, table: TargetTable): RecordedHook[] {
  return resolvedEntries(cli as Target, verified.manifest, table).map((entry) => ({
    event: entry.event,
    command: entry.command,
  }));
}

/**
 * Build one organization extension for one assistant into the staging directory. The builder's refusal, or a missing YAML library, is the
 * failure; the notes are returned with the copy, for the caller to print.
 */
export async function buildFor(input: BuildInput): Promise<Outcome<Built>> {
  const { cli, verified, io } = input;
  const final = finalOf(cli, input.home, verified.name);
  const delivery: LaunchedDelivery = { files: verified.launched, installRoot: final };
  const base: EntryInput = {
    argv: [],
    env: input.env,
    platform: input.platform,
    entryFile: path.join(input.versionRoot, "scripts", "crewrig-cli.ts"),
    io,
    yaml: input.yaml,
    delivery,
  };
  const fault = (message: string): Outcome<Built> => ({
    ok: false,
    message: `${verified.name} ${verified.version}: the ${cli} build ${message}; nothing was placed`,
  });
  const ctx = await createCtx(base);
  if (ctx === null) return fault("could not start: the YAML library is missing");
  const notes = notesOf(cli, verified, ctx.table);
  // The command routes are hooks too: each is asked for, covered by --allow-hooks and recorded (spec 0334 R11, owner decision 2027-01-02).
  const routes = commandRoutes(verified, input.yaml, cli);
  if (!routes.ok)
    return {
      ok: false,
      message: `${verified.name} ${verified.version}: ${routes.message}; nothing was placed`,
    };
  const hooks: RecordedHook[] = [...hooksOf(cli, verified, ctx.table), ...routes.value];
  const root = path.join(input.staging, cli);

  if (cli === "gemini") {
    const code = await buildMain({
      ...base,
      argv: ["--target", "gemini", verified.dir],
      io: { out: quiet, err: io.err, errRaw: io.errRaw },
      buildRoot: root,
    });
    if (code !== 0) return fault("refused");
    const value: Built = {
      cli,
      name: verified.name,
      version: verified.version,
      copyDir: extBuildDir(root, verified.name),
      final,
      hooks,
      notes,
    };
    return { ok: true, value };
  }

  // The plugin builders print their lines on standard error, as build-extension does (plugin-delegate.ts).
  const out = path.join(root, verified.name);
  const build = await pluginBuilder(cli);
  const code = await build({ ...ctx, io: { ...io, out: quiet } }, verified.dir, out);
  if (code !== 0) return fault("refused");
  const target = cli as Target;
  emitHooks(ctx, target, verified.manifest, out, createGapChannel());
  const value: Built = {
    cli,
    name: verified.name,
    version: verified.version,
    copyDir: out,
    final,
    hooks,
    notes,
  };
  return { ok: true, value };
}
