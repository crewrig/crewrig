// types.ts — shared contracts of the extension and plugin builder modules (spec 0254 R1).
// Types and the one failure class only: no behaviour lives here.
//
// Module map (one concern per file, each under 300 lines; the plan of #1333 names them):
//   json-ordered.ts   `parseJson`: an order-preserving JSON reader (R12)
//   json-write.ts     `writeJsonText`, `jqText`, `obj`: the `jq` pretty writer (R12)
//   descriptors.ts    typed readers of the four `extension-*.json` descriptors
//   manifest.ts       manifest accessors, the twins of the retired `extension-manifest.sh` :39-72, :187-202
//   shape-guard.ts    `assertCurrentShape` (R8)
//   validate-*.ts     the per-CLI key, hook and MCP validators (R9)
//   hooks-*.ts        the hook translator (R10)
//   mcp-delivery.ts   the MCP delivery gate and root-token rewrite (R11)
//   context-*.ts      the context renderer (R16)
//   tree-copy.ts resolve.ts gap-record.ts   shared plumbing (R6, R13, R14)

import type { RenderCommand } from "../render-command.ts";
import type { YamlText } from "../yaml-text.ts";

/** Environment as read from `process.env`: every value is `string | undefined`. */
export type Env = Readonly<Record<string, string | undefined>>;

/** The four CLIs an extension is rendered for. */
export type Target = "gemini" | "claude" | "copilot" | "antigravity";

export const TARGETS: readonly Target[] = ["gemini", "claude", "copilot", "antigravity"];

/**
 * A parsed JSON value. Objects are `Map`s so that every key, integer-like ones
 * included, keeps the position it was written at (a plain object would list
 * `"2"` before `"b"`); arrays and scalars are the plain JavaScript values.
 */
export type JsonValue = null | boolean | number | string | JsonValue[] | Map<string, JsonValue>;

/**
 * One row of `scripts/lib/extension-targets.json`, every column rendered as the
 * shell's `jq -r '.[$t][$c] // empty'` rendered it: the text, or "" when the column is
 * absent, null or false. `mcpDelivery` is the one boolean (`// false | tostring`).
 */
export interface TargetRow {
  readonly shellTool: string;
  readonly rootToken: string;
  readonly hookFile: string;
  readonly matchAll: string;
  readonly mcpDelivery: boolean;
  readonly displayName: string;
  readonly commandRef: string;
  readonly skillRef: string;
  readonly contextOutput: string;
}

/** The descriptor's four target rows (the `_readme` row is never a target). */
export type TargetTable = Readonly<Record<Target, TargetRow>>;

/**
 * Where the scripts write. `out` and `err` append the line feed themselves (the
 * shell's `echo`); `errRaw` writes text as it is. Nothing here exits the process:
 * `main` returns the exit code and the entry sets `process.exitCode`.
 */
export interface Io {
  out(line: string): void;
  err(line: string): void;
  errRaw(text: string): void;
}

/** One observed gap, in the key order of the shell's `jq -c -n` records (R13). */
export interface Gap {
  readonly subject: string;
  readonly target: Target;
  readonly hook?: string;
  readonly event?: string;
  readonly part?: "event" | "matcher";
  readonly reason: string;
}

/**
 * A failure the entry reports as a single `Error: <message>` line and an exit
 * status (default 1). Anything else that escapes a module is a defect.
 */
export class ExtError extends Error {
  readonly status: number;

  constructor(message: string, status = 1) {
    super(message);
    this.name = "ExtError";
    this.status = status;
  }
}

/** The three targets rendered by a delegated plugin builder. */
export type PluginTarget = Exclude<Target, "gemini">;

/**
 * The launched files one installed copy of an organization extension must hold (spec 0334 R1, R2). Absent for
 * every current caller, so no builder changes its output without it.
 */
export interface LaunchedDelivery {
  /** `/`-separated paths, relative to the extension directory, of the launched files and the files they load. */
  readonly files: readonly string[];
  /** The folder the copy is installed into; a language server's `${extensionRoot}` names it. */
  readonly installRoot: string;
}

/**
 * Everything a renderer needs, injected by the entry: nothing here is read from the
 * process, so a plugin builder can run in-process under `build-extension` with its
 * standard output redirected to standard error (spec 0254 R15).
 */
export interface ExtCtx {
  /** Physical parent of the directory that holds the entry file (R5). */
  readonly repoDir: string;
  /** `<repoDir>/scripts/lib`, where the four descriptors live. */
  readonly libDir: string;
  readonly env: Env;
  readonly platform: NodeJS.Platform;
  readonly io: Io;
  /** The descriptor's target rows, read once. */
  readonly table: TargetTable;
  /** The command renderer bound to the `js-yaml` reader (spec 0250). */
  readonly renderCommand: RenderCommand;
  /** The YAML reader the renderer was built on. */
  readonly yaml: YamlText;
  /** Root of the Gemini render's `build/` directory; the repository when absent (spec 0321 R11). */
  readonly buildRoot?: string;
  /** The launched-file delivery of an installed copy (spec 0334 R1); absent for every current caller. */
  readonly delivery?: LaunchedDelivery;
}
