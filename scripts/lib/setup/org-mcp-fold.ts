// org-mcp-fold.ts — the organisation MCP declaration of a setup (spec 0256 requirement 28): the
// shell's `read_org_mcp_manifest`, `org_mcp_to_native` + `apply_org_mcp_servers` and
// `org_mcp_to_claude_argv` of retired scripts/lib/common.sh. The translation itself is `orgMcpToNative` of
// scripts/lib/org-mcp.ts; this module reads the manifest, folds the translation over a CLI's
// `mcpServers` with the precedence framework-reserved > org > operator pre-existing, and names the
// `claude mcp add` argv of each server. Messages are the shell's, on standard output.
//
// The manifest is an organization overlay (spec 0315 R16, R21): its path comes from the overlay table, so a
// two-root run reads it in the organization directory and never the version root's placeholder. A checkout run
// degrades a manifest it cannot use to a warning and an empty fold (spec 0091); a two-root run does not (spec
// 0315 R17): a manifest it cannot read, parse or translate ends the run with code 1, naming the file.

import fs from "node:fs";

import { escapeControl } from "../escape-control.ts";
import { parseJson } from "../extension/json-ordered.ts";
import { ExtError } from "../extension/types.ts";
import type { Io, JsonValue } from "../extension/types.ts";
import { MCP_RESERVED_NAMES, orgMcpToNative, reservedOrgWarning } from "../org-mcp.ts";
import type { OrgRoots } from "./context.ts";
import { noteEntry } from "./install-record.ts";
import type { NoteCtx } from "./install-record.ts";
import { SetupExit } from "./exit.ts";
import { skipLinkedConfig } from "./home-link-guard.ts";
import { writeJsonConfigSecure } from "./json-secure.ts";
import type { JsonSecureCtx } from "./json-secure.ts";
import {
  checkOrgMcpEndpoint,
  checkOrgMcpMembers,
  droppedOrgMcpMembers,
  droppedOrgMcpWarning,
  sortedKeys,
} from "./org-mcp-claude-argv.ts";
import { isAbsentOverlayFile, overlayPath } from "./org-roots.ts";

export {
  checkOrgMcpServer,
  maskedClaudeArgv,
  orgMcpClaudeArgv,
  orgMcpClaudeArgvs,
  type OrgMcpClaudeServer,
} from "./org-mcp-claude-argv.ts";

export { reservedOrgWarning } from "../org-mcp.ts";

export const ORG_MCP_MANIFEST = "mcp-servers.org.json";

type Servers = Map<string, JsonValue>;
/** What the fold prints through, and whether the run is a two-root run (`org` set), which decides the degrade. */
type Out = { readonly io: Pick<Io, "out" | "err">; readonly org?: OrgRoots };

/** What reading the manifest needs: its root, through the overlay table (spec 0315 R16), and the output. */
export interface ManifestCtx extends Out {
  readonly repoDir: string;
}

/** End a two-root run on a manifest it cannot use (spec 0315 R17, R21): the file and the reason, code 1. */
function refuse(ctx: Out, reason: string): never {
  ctx.io.err(escapeControl(`Error: ${ORG_MCP_MANIFEST}: ${reason}`));
  throw new SetupExit(1);
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The manifest's path for a run: the organization directory in a two-root run, the repository otherwise
 * (spec 0315 R16). A two-root path that passes through a link out of the organization directory ends the run.
 */
export function orgMcpManifestPath(ctx: ManifestCtx): string {
  try {
    return overlayPath(ctx, ORG_MCP_MANIFEST);
  } catch (error) {
    if (ctx.org === undefined) throw error;
    return refuse(ctx, reasonOf(error));
  }
}

/**
 * Whether the run has a manifest to fold: `[ -f mcp-servers.org.json ]` in a checkout; in a two-root run, a file
 * that is not absent under spec 0315 R17 (an empty or whitespace-only file is absent there).
 */
export function hasOrgMcpManifest(ctx: ManifestCtx): boolean {
  const file = orgMcpManifestPath(ctx);
  if (ctx.org !== undefined) return !isAbsentOverlayFile(file);
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The manifest's `.mcpServers` object. A checkout run reads an empty one when the file is absent, empty,
 * unparseable, or `.mcpServers` is missing or not an object (degrade, never abort), and prints nothing. A two-root
 * run reads an empty one only when the file is absent under spec 0315 R17 or declares no `mcpServers`; any other
 * failure ends the run with code 1 (spec 0315 R17, R21). A sibling `_example` or `_note` key is inert.
 */
export function readOrgMcpManifest(ctx: ManifestCtx): Servers {
  if (ctx.org === undefined) {
    try {
      const text = fs.readFileSync(orgMcpManifestPath(ctx), "utf8");
      const doc = parseJson(text, ORG_MCP_MANIFEST);
      const servers = doc instanceof Map ? doc.get("mcpServers") : undefined;
      return servers instanceof Map ? servers : new Map();
    } catch {
      return new Map();
    }
  }
  const file = orgMcpManifestPath(ctx);
  let doc: JsonValue;
  try {
    if (isAbsentOverlayFile(file)) return new Map();
    doc = parseJson(fs.readFileSync(file, "utf8"), ORG_MCP_MANIFEST);
  } catch (error) {
    return refuse(ctx, reasonOf(error));
  }
  if (!(doc instanceof Map)) return refuse(ctx, "the root is not an object");
  if (!doc.has("mcpServers")) return new Map();
  const servers = doc.get("mcpServers");
  if (!(servers instanceof Map)) return refuse(ctx, "mcpServers is not an object");
  return servers;
}

/**
 * The R34 warnings of a manifest's text (spec 0315 R34), as the two-root preflight prints them: one line per server, in
 * code-point order, that holds a member outside the vocabulary of its transport. A framework-reserved name is never
 * screened, and a text that does not parse has no warning (the preflight reports it).
 */
export function orgMcpManifestWarnings(text: string, rel: string): string[] {
  let doc: JsonValue;
  try {
    doc = parseJson(text, rel);
  } catch {
    return [];
  }
  const servers = doc instanceof Map ? doc.get("mcpServers") : undefined;
  if (!(servers instanceof Map)) return [];
  return sortedKeys(servers).flatMap((name) => {
    const entry = servers.get(name) ?? null;
    const dropped = MCP_RESERVED_NAMES.includes(name) ? [] : droppedOrgMcpMembers(entry);
    return dropped.length > 0 ? [droppedOrgMcpWarning(rel, name, dropped, entry)] : [];
  });
}

/**
 * `readOrgMcpManifest` screened as spec 0315 R34 and R35 state, every server but the framework-reserved names being
 * screened: a server with no endpoint, or a member a CLI would misread (spec 0315 R39 to R41), refuses the manifest, as a
 * manifest the translator refuses (`refusedOrgMcpManifest`).
 * A checkout run also names, once per server on standard output, each member outside the vocabulary; a two-root run
 * prints those lines in its preflight (`preflightOrganization`), so the translation step prints nothing there.
 */
export function readScreenedOrgMcpManifest(ctx: ManifestCtx): Servers {
  const servers = readOrgMcpManifest(ctx);
  const names = sortedKeys(servers).filter((name) => !MCP_RESERVED_NAMES.includes(name));
  try {
    for (const name of names) {
      checkOrgMcpEndpoint(name, servers.get(name) ?? null);
      checkOrgMcpMembers(name, servers.get(name) ?? null);
    }
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    refusedOrgMcpManifest(ctx, error);
    return new Map();
  }
  if (ctx.org === undefined) {
    for (const name of names) {
      const entry = servers.get(name) ?? null;
      const dropped = droppedOrgMcpMembers(entry);
      if (dropped.length > 0)
        ctx.io.out(droppedOrgMcpWarning(ORG_MCP_MANIFEST, name, dropped, entry));
    }
  }
  return servers;
}

/**
 * A manifest the translator refuses: in a checkout run it folds nothing, with one warning on stderr (spec 0091);
 * in a two-root run it is malformed and ends the run with code 1 (spec 0315 R17, R21).
 */
export function refusedOrgMcpManifest(ctx: Out, error: ExtError): void {
  if (ctx.org !== undefined) refuse(ctx, error.message);
  ctx.io.err(escapeControl(`  WARNING: the org MCP manifest is ignored: ${error.message}`));
}

/** R11: an org declaration replaces the operator's entry of the same name; the org-supplied name is escaped. */
export function overrideOrgWarning(name: string): string {
  const shown = escapeControl(name);
  return `  WARNING: org-declared MCP server '${shown}' overrides your pre-existing '${shown}' entry (org declaration wins).`;
}

/** The line after `overrideOrgWarning`: where the prior entry is kept (R11). */
export function overrideBackupLine(backupRef: string): string {
  return `           The prior entry is preserved in the timestamped backup: ${backupRef || "(none)"}`;
}

/** The native org object of `cli`; a manifest the translator refuses is `refusedOrgMcpManifest`. */
function nativeOf(ctx: Out, cli: string, manifest: Servers): Servers {
  try {
    return orgMcpToNative(cli, manifest);
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    refusedOrgMcpManifest(ctx, error);
    return new Map();
  }
}

/**
 * `org_mcp_to_native` then `apply_org_mcp_servers` on an object: returns `current` (the config's
 * `.mcpServers` after the operator merge) with the org servers folded in. A reserved name is
 * refused with its warning; a name that collides with the operator's `preexisting` entry warns and
 * the org wins; org entries not yet present come after the existing ones, a replaced one keeps its
 * place. Returns `current` unchanged when nothing is declared. `backupRef` is named in the R11 warning.
 */
export function foldOrgMcpNative(
  ctx: Out,
  cli: string,
  manifest: Servers,
  current: ReadonlyMap<string, JsonValue>,
  preexisting: ReadonlyMap<string, JsonValue> = new Map(),
  backupRef = "",
): Servers {
  const native = nativeOf(ctx, cli, manifest);
  const result: Servers = new Map(current);
  if (native.size === 0) return result;
  for (const name of MCP_RESERVED_NAMES) if (native.has(name)) ctx.io.out(reservedOrgWarning(name));
  for (const name of sortedKeys(native)) {
    if (!preexisting.has(name) || MCP_RESERVED_NAMES.includes(name)) continue;
    ctx.io.out(overrideOrgWarning(name));
    ctx.io.out(overrideBackupLine(backupRef));
  }
  for (const [name, entry] of native)
    if (!MCP_RESERVED_NAMES.includes(name)) result.set(name, entry);
  return result;
}

/**
 * Note each organization server folded into the `mcpServers` of `file` for the install record (spec 0315 R25): its
 * source is the manifest's entry of the same name. A framework-reserved name is never the organization's.
 */
export function noteOrgMcpServers(
  ctx: NoteCtx,
  native: ReadonlyMap<string, JsonValue>,
  file: string,
): void {
  for (const name of native.keys())
    if (!MCP_RESERVED_NAMES.includes(name))
      noteEntry(ctx, file, "mcpServers", name, ORG_MCP_MANIFEST, name);
}

/**
 * `apply_org_mcp_servers` on a file: folds the org servers over `file`'s `.mcpServers` (created when
 * absent) through `writeJsonConfigSecure`, without a backup of its own (the caller made it: pass its
 * path as `backupRef`). Nothing declared means no write at all. Returns whether the file was rewritten.
 */
export function applyOrgMcpServers(
  ctx: JsonSecureCtx & Partial<Pick<NoteCtx, "home" | "placements">>,
  cli: string,
  manifest: Servers,
  file: string,
  preexisting: ReadonlyMap<string, JsonValue>,
  backupRef: string,
): boolean {
  const native = nativeOf(ctx, cli, manifest);
  if (native.size === 0) return false;
  // Not folded under a link (home-link-guard.ts, issue #2347): the file is left as it is and nothing is recorded.
  if (ctx.home !== undefined && skipLinkedConfig({ home: ctx.home, io: ctx.io }, file))
    return false;
  writeJsonConfigSecure({
    ctx,
    file,
    backup: false,
    patch: (doc) => {
      if (!(doc instanceof Map)) throw new ExtError(`${file} is not a JSON object`);
      const held = doc.get("mcpServers");
      if (held !== undefined && held !== null && held !== false && !(held instanceof Map)) {
        throw new ExtError(`${file}: mcpServers is not an object`);
      }
      const current = held instanceof Map ? held : new Map<string, JsonValue>();
      const next: Servers = new Map(doc);
      next.set("mcpServers", foldOrgMcpNative(ctx, cli, manifest, current, preexisting, backupRef));
      return next;
    },
  });
  if (ctx.home !== undefined) noteOrgMcpServers({ ...ctx, home: ctx.home }, native, file);
  return true;
}
