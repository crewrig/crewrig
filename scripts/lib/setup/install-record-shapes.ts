// install-record-shapes.ts — the placements a two-root `setup` writes, per CLI (spec 0315 delta-04 R25; security
// pass of PR #2275, S2). A record is read back only when every placement it lists has one of these shapes, so a
// crafted or damaged record can never name the operator's settings, a framework rule file or a framework MCP server:
//   - a path: one entry directly under the CLI's skills or agents directory, or under the destination fork mode gives
//     an authored type (R19), never a rule file the framework deploys; or exactly the organization-rules file (R20);
//     or the set-aside name (`.crewrig-removing-<12 hex>`) of such a path, in the same directory: a removal records
//     it before it renames the placement aside (security pass of PR #2280, S3), so the leftover stays a placement;
//   - the copy of an organization hook (spec 0324 R14, R17), `.crewrig/org-hooks/<key>/<this CLI>/<name>`, or the
//     set-aside name of one, whatever the key: a changed `feedback_repo` leaves copies under the old one to remove;
//   - the wiring entry of an organization hook: a native event of spec 0324 R4 in the one file the CLI loads them from;
//   - an entry: one of the `(file, key)` pairs the run merges into (`mcpServers` of the CLI's MCP configuration for
//     R21 and the R19 MCP declarations, the key of each merged type), never a framework-reserved server name.
//     For Antigravity alone, the pair its MCP servers were merged into before spec 0255 delta-06 (`mcpServers` of
//     `.gemini/antigravity-cli/settings.json`) is a legacy shape (spec 0315 delta-10 R47): a record written before
//     the move is read, and its entry carried over or removed; the run never produces a new placement at that pair.
// The tables come from the setup and manage descriptors the install reads, never restated here.

import path from "node:path";

import { HOOKS_KEY, hookCopyPath, parseHookCopyPath } from "../org-hooks/key.ts";
import { HOOK_NAME } from "../org-hooks/manifest.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";
import { antigravityDescriptor } from "./cli-antigravity.ts";
import { claudeDescriptor } from "./cli-claude.ts";
import { copilotDescriptor } from "./cli-copilot.ts";
import { geminiDescriptor } from "./cli-gemini.ts";
import type { Cli } from "./context.ts";
import type { SetupDescriptor } from "./descriptor.ts";
import { ORGANIZATION_TIERS } from "./org-roots.ts";
import { HOOK_TARGETS } from "./org-hook-entries.ts";
import { AUTHORED_TYPES } from "./tier-authored.ts";
import { authoredRoute } from "./tier-authored-route.ts";
import { frameworkRuleFiles } from "./tier-preflight.ts";

const DESCRIPTORS: Readonly<Record<Cli, SetupDescriptor>> = {
  claude: claudeDescriptor,
  gemini: geminiDescriptor,
  copilot: copilotDescriptor,
  antigravity: antigravityDescriptor,
};

/** The file Claude Code keeps its user-scope MCP servers in (`claude mcp add --scope user`). */
const CLAUDE_JSON = ".claude.json";

/**
 * The MCP file Antigravity's servers were merged into before spec 0255 delta-06 moved them to `mcp_config.json`
 * (spec 0315 delta-10 R47). Read and carried over for Antigravity only; no CLI writes a new placement at it.
 */
const LEGACY_MCP_FILE: Readonly<Partial<Record<Cli, string>>> = {
  antigravity: ".gemini/antigravity-cli/settings.json",
};

interface Shapes {
  /** Directories whose direct entries a placement may be. */
  readonly parents: ReadonlySet<string>;
  /** Exact placement paths (the organization-rules file). */
  readonly files: ReadonlySet<string>;
  /** `<file>\0<key>` pairs an entry may be written under. */
  readonly entries: ReadonlySet<string>;
  /** `<file>\0<key>` pairs an entry may be read under, from a record written before a move; never written (R47). */
  readonly legacyEntries: ReadonlySet<string>;
}

/** The JSON file each CLI folds the organization's MCP servers into (R21). */
function mcpManifestFile(cli: Cli, descriptor: SetupDescriptor): string {
  if (cli === "claude") return CLAUDE_JSON;
  if (cli === "gemini") return descriptor.homes.settings ?? ".gemini/settings.json";
  const file = descriptor.homes.mcpConfig;
  if (file === undefined) throw new Error(`install-record-shapes: no MCP configuration for ${cli}`);
  return file;
}

const cache = new Map<Cli, Shapes>();

function shapesOf(cli: Cli): Shapes {
  const known = cache.get(cli);
  if (known !== undefined) return known;
  const descriptor = DESCRIPTORS[cli];
  const { homes, rules } = descriptor;
  const parents = new Set<string>([homes.skillsDir]);
  if (homes.agentsDir !== undefined) parents.add(homes.agentsDir);
  const entries = new Set<string>([`${mcpManifestFile(cli, descriptor)}\0mcpServers`]);
  for (const type of AUTHORED_TYPES) {
    const route = authoredRoute(cli, type);
    if (route.kind === "place") parents.add(route.dest);
    if (route.kind === "merge") entries.add(`${route.file}\0${route.key}`);
    if (route.kind === "register") entries.add(`${CLAUDE_JSON}\0mcpServers`);
  }
  const legacy = LEGACY_MCP_FILE[cli];
  const legacyEntries = new Set(legacy === undefined ? [] : [`${legacy}\0mcpServers`]);
  const files = new Set(
    rules.shared
      .filter((rule) => rule.overlay !== undefined)
      .map((rule) => path.posix.join(homes.rulesDir, rule.dest)),
  );
  const shapes: Shapes = { parents, files, entries, legacyEntries };
  cache.set(cli, shapes);
  return shapes;
}

/** The name a removal sets a placement aside under: `.crewrig-removing-` and twelve hex digits (remove module). */
export const ASIDE_NAME = /^\.crewrig-removing-[0-9a-f]{12}$/;

/** Whether the last segment of `rel` is a set-aside name: the aside of a placement or a leftover of an earlier removal. */
export function isAsidePath(rel: string): boolean {
  return ASIDE_NAME.test(path.posix.basename(rel));
}

/**
 * Whether a path placement has a shape the run writes for `cli`; `rel` is already a plain relative path. The set-aside
 * name of such a placement lies in the same directory, so it has one too.
 */
export function isWrittenPath(cli: Cli, rel: string): boolean {
  const shapes = shapesOf(cli);
  if (shapes.files.has(rel)) return true;
  const dir = path.posix.dirname(rel);
  if (isAsidePath(rel))
    return (
      shapes.parents.has(dir) || [...shapes.files].some((file) => path.posix.dirname(file) === dir)
    );
  return shapes.parents.has(dir) && !frameworkRuleFiles().has(rel);
}

/** Whether a JSON entry is one the run writes for `cli`: a known `(file, key)`, and never a framework MCP server. */
export function isWrittenEntry(cli: Cli, file: string, key: string, name: string): boolean {
  if (!shapesOf(cli).entries.has(`${file}\0${key}`)) return false;
  return !(key === "mcpServers" && MCP_RESERVED_NAMES.includes(name));
}

/**
 * Whether a JSON entry has the legacy shape `cli` may hold in a record written before a move (R47): read, never written.
 * The same refusal of a framework MCP server applies.
 */
export function isLegacyEntry(cli: Cli, file: string, key: string, name: string): boolean {
  if (!shapesOf(cli).legacyEntries.has(`${file}\0${key}`)) return false;
  return !(key === "mcpServers" && MCP_RESERVED_NAMES.includes(name));
}

/** Whether `source` is the directory of the organization hook `name`, in either tier. */
const isHookSource = (source: string, name: string): boolean =>
  ORGANIZATION_TIERS.some((tier) => source === `artifacts/${tier}/hooks/${name}`);

/**
 * Whether `rel` is the copy of an organization hook that setup makes for `cli` from `source` (spec 0324 R14), under any key,
 * or a set-aside name beside one, which keeps the source of the copy but not its name.
 */
export function isHookCopy(cli: Cli, rel: string, source: string): boolean {
  const aside = isAsidePath(rel);
  const name = path.posix.basename(aside ? source : rel);
  const shown = path.posix.join(path.posix.dirname(rel), name);
  const copy = parseHookCopyPath(shown);
  return copy?.cli === cli && hookCopyPath(copy) === shown && isHookSource(source, copy.name);
}

/** Whether a wiring entry is one setup writes for `cli` from `source`: its hook file, an event of R4, a key and a name. */
export function isHookEntry(
  cli: Cli,
  entry: { readonly [K in "file" | "event" | "key" | "name" | "source"]: unknown },
): boolean {
  const { file, event, key, name, source } = entry;
  const target = HOOK_TARGETS[cli];
  if (file !== target.file || typeof event !== "string" || !target.events.includes(event))
    return false;
  if (typeof key !== "string" || !HOOKS_KEY.test(key) || typeof name !== "string") return false;
  return HOOK_NAME.test(name) && typeof source === "string" && isHookSource(source, name);
}
