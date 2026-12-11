// tier-authored.ts — the authored types of an organization tier in a two-root setup (spec 0315 delta-04 R19, R26).
//
// Next to the skills and agents of a tier, `setup` installs the `commands`, `policies`, `mcp-servers` and `themes` that
// the organization directory holds under `artifacts/<tier>/<type>/`, to the destination fork mode gives each pair of
// type and CLI. The destinations are read from the manage descriptors (scripts/lib/manage/descriptors.ts), never
// restated here, so a destination fork mode moves moves here too. A command compiles as a skill for Claude Code,
// Copilot CLI and Antigravity, so the skill install of the tier places it; Gemini CLI reads its compiled `.toml`. A
// pair with no destination prints one line naming the type, the CLI and the reason, and the exit code is unaffected
// (R26): the same pairs are recorded as gaps in the CLI matrix (row 12). Two-root runs only: a checkout keeps fork
// mode's own commands. Every placement is a copy, since the compile of the run is a temporary directory.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import { ExtError } from "../extension/types.ts";
import { placeCopy } from "../link-or-copy.ts";
import type { LinkOrCopyOptions } from "../link-or-copy.ts";
import { MANAGE_DESCRIPTORS } from "../manage/descriptors.ts";
import { mergeJsonEntry } from "../manage/mcp-json.ts";
import { defaultSpawn, registerClaudeMcp } from "../manage/mcp-claude.ts";
import type { ClaudeMcpCtx } from "../manage/mcp-claude.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";
import type { Cli } from "./context.ts";
import { SetupExit } from "./exit.ts";
import {
  authoredSource,
  isCrewrigEntry,
  noteAuthoredPath,
  noteClaudeServer,
  noteEntry,
} from "./install-record.ts";
import { checkOrgMcpServer } from "./org-mcp-claude-argv.ts";
import { overrideBackupLine, overrideOrgWarning, reservedOrgWarning } from "./org-mcp-fold.ts";
import { escapeBidi } from "./org-mcp-members.ts";
import { overlayPath, tierRoot } from "./org-roots.ts";
import { stagingRoot } from "./tier-build.ts";
import type { TierCtx } from "./tier-install.ts";

/** The component types of an organization tier (R18, R19). `hooks` is reserved and unread (R5, R6). */
export const TIER_COMPONENT_TYPES: readonly string[] = [
  "skills",
  "agents",
  "commands",
  "policies",
  "mcp-servers",
  "themes",
];

/** The authored types of R19, in the order they are installed. */
export const AUTHORED_TYPES: readonly string[] = ["commands", "policies", "mcp-servers", "themes"];

/** A directory that holds no component: absent, unreadable, or at most a `.gitkeep`. */
export function holdsNothingButKeep(dir: string): boolean {
  try {
    return fs.readdirSync(dir).every((name) => name === ".gitkeep");
  } catch {
    return true;
  }
}

/** Whether the tier `tier` of the organization directory defines at least one component of any type. */
export function tierDefinesComponent(orgDir: string, tier: string): boolean {
  return TIER_COMPONENT_TYPES.some(
    (type) => !holdsNothingButKeep(path.join(orgDir, "artifacts", tier, type)),
  );
}

/** What a two-root setup does with one type of a tier for one CLI. */
export type AuthoredRoute =
  /** Compiled with the tier (a skill, an agent, or a command compiled as a skill): the tier install places it. */
  | { readonly kind: "skill" }
  /** Copy each source entry into `dest` (relative to HOME), from the tier's sources or its compiled `staged` tree. */
  | { readonly kind: "place"; readonly dest: string; readonly staged?: string }
  /** Merge each `*.json` declaration under `key` of the JSON file `file` (relative to HOME). */
  | {
      readonly kind: "merge";
      readonly file: string;
      readonly key: string;
      readonly initial: string;
    }
  /** Register each `*.json` declaration with `claude mcp add --scope user`. */
  | { readonly kind: "register" }
  /** Fork mode has no destination for the pair (R26). */
  | { readonly kind: "gap"; readonly reason: string };

/** The display name of each CLI in the lines this module prints. */
export const CLI_LABELS: Readonly<Record<Cli, string>> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
  copilot: "Copilot CLI",
  antigravity: "Antigravity CLI",
};

/** The manage descriptor of `cli`. */
function manageDescriptor(cli: Cli) {
  const descriptor = MANAGE_DESCRIPTORS.find((d) => d.cli === cli);
  if (descriptor === undefined) throw new Error(`tier-authored: no manage descriptor for ${cli}`);
  return descriptor;
}

/** The route of `type` for `cli`, from the fork-mode descriptor of that CLI (R19, R26). */
export function authoredRoute(cli: Cli, type: string): AuthoredRoute {
  const descriptor = manageDescriptor(cli);
  if (descriptor.refused.includes(type))
    return {
      kind: "gap",
      reason: `${CLI_LABELS[cli]} installs no ${type} outside the core tier, as in fork mode`,
    };
  // An agent is installed from the compiled tier with the skills, wherever fork mode does not refuse it.
  if (type === "agents") return { kind: "skill" };
  if (type === "commands") {
    // Gemini CLI reads a command as `<name>.toml`, which the compile writes; the three others compile it as a skill.
    if (cli !== "gemini") return { kind: "skill" };
    const declared = descriptor.types.find((t) => t.name === type);
    if (declared?.dest === null || declared === undefined)
      throw new Error("tier-authored: the Gemini descriptor lost its commands type");
    return { kind: "place", dest: declared.dest, staged: "commands" };
  }
  const declared = descriptor.types.find((t) => t.name === type);
  if (declared === undefined)
    return {
      kind: "gap",
      reason: `${CLI_LABELS[cli]} has no destination for organization ${type} in fork mode`,
    };
  if (declared.action === "place" && declared.dest !== null)
    return { kind: "place", dest: declared.dest };
  if (descriptor.mcp.kind === "spawn") return { kind: "register" };
  return {
    kind: "merge",
    file: descriptor.mcp.file,
    key: declared.mcpKey ?? "mcpServers",
    initial: descriptor.mcp.initial,
  };
}

/** The entries of `dir` a shell `*` glob matches (no hidden names), in code-unit order. */
function entriesOf(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => !name.startsWith("."))
      .sort();
  } catch {
    return [];
  }
}

/** `~/<rel>` with forward slashes, the form the setup lines show a home path in. */
function tilde(rel: string): string {
  return `~/${rel.replaceAll("\\", "/")}`;
}

/** The word of one component of a type, in the `Installed <word>:` line. */
const SINGULAR: Readonly<Record<string, string>> = {
  commands: "command",
  policies: "policy",
  "mcp-servers": "MCP server",
  themes: "theme",
};

export interface AuthoredOptions {
  readonly ctx: TierCtx;
  readonly cli: Cli;
  readonly tier: string;
  /** Claude Code only: the `claude mcp` lookup and spawn; defaults to the run's environment and a real spawn. */
  readonly claude?: ClaudeMcpCtx;
  /** The JSON configs already backed up in this run, shared by the tiers of one run (one `.bak` per config). */
  readonly backedUp?: Set<string>;
}

/**
 * The R11 warning of a tier MCP declaration that replaces an entry the operator added (spec 0315 R33, spec 0091 R11).
 * An entry crewrig wrote, on this run or an earlier one, is replaced without a warning. The backup named is the `.bak`
 * that `mergeJsonEntry` keeps beside the config: a copy of what the config held before the run.
 */
function warnOperatorEntry(
  ctx: TierCtx,
  cli: Cli,
  configFile: string,
  key: string,
  name: string,
): void {
  if (isCrewrigEntry(ctx, cli, configFile, key, name)) return;
  ctx.io.out(overrideOrgWarning(name));
  ctx.io.out(overrideBackupLine(`${configFile}.bak`));
}

/**
 * Register or merge one entry of `mcp-servers/` or `themes/`; returns 1 when it failed. The preflight has already
 * refused a non-JSON entry, an unsafe or reserved name and a non-object declaration (tier-preflight.ts); the same
 * checks run again here before anything is spawned or written, so this path never depends on its caller. Every
 * organization-supplied name or path is printed escaped (security pass of PR #2261, S1, S2, S4, S6).
 */
function installDeclaration(
  options: AuthoredOptions,
  type: string,
  route: Extract<AuthoredRoute, { kind: "merge" | "register" }>,
  sourceDir: string,
  name: string,
): number {
  const { ctx, cli } = options;
  const file = path.join(sourceDir, name);
  const server = name.slice(0, -".json".length);
  if (!name.endsWith(".json")) {
    // Fork mode's refusal, word for word: only a `*.json` declaration is registered.
    ctx.io.err(
      `Error: '${escapeControl(file)}' is not a JSON ${cli === "gemini" ? type : "MCP"} declaration.`,
    );
    return 1;
  }
  if (type === "mcp-servers") {
    try {
      checkOrgMcpServer(server, null);
    } catch (error) {
      if (!(error instanceof ExtError)) throw error;
      ctx.io.err(`Error: '${escapeBidi(file)}': ${error.message}; nothing was installed for it.`);
      return 1;
    }
  }
  if (type === "mcp-servers" && MCP_RESERVED_NAMES.includes(server)) {
    ctx.io.out(reservedOrgWarning(server));
    return 0;
  }
  try {
    if (route.kind === "register") {
      const claude = options.claude ?? {
        env: ctx.env,
        platform: ctx.platform,
        spawn: defaultSpawn,
      };
      if (registerClaudeMcp(file, claude, ctx.io).status !== 0) return 1;
      noteClaudeServer(ctx, server, authoredSource(options.tier, type, name));
      return 0;
    }
    const configFile = path.join(ctx.home, route.file);
    const backedUp = options.backedUp ?? new Set<string>(); // one .bak per config and run (AuthoredOptions)
    mergeJsonEntry(
      {
        declFile: file,
        configFile,
        key: route.key,
        initial: route.initial,
        backup: !backedUp.has(configFile),
        neutral: type === "mcp-servers" ? { cli } : undefined,
        onReplace:
          type === "mcp-servers"
            ? (entry) => warnOperatorEntry(ctx, cli, configFile, route.key, entry)
            : undefined,
      },
      ctx.io,
    );
    backedUp.add(configFile);
    noteEntry(ctx, configFile, route.key, server, authoredSource(options.tier, type, name));
    return 0;
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    ctx.io.err(`Error: ${escapeControl(error.message)}`);
    return 1;
  }
}

/** Install one type of the tier by its route; returns the number of entries that failed. */
function installType(options: AuthoredOptions, type: string, route: AuthoredRoute): number {
  const { ctx, cli, tier } = options;
  const sourceDir =
    route.kind === "place" && route.staged !== undefined
      ? path.join(stagingRoot(tierRoot(ctx, tier), cli, tier), route.staged)
      : overlayPath(ctx, `artifacts/${tier}/${type}`);
  const entries = entriesOf(sourceDir);
  if (entries.length === 0) return 0;
  const singular = SINGULAR[type] ?? type;
  let failed = 0;
  switch (route.kind) {
    case "skill":
      return 0;
    case "gap":
      ctx.io.out(
        `  Not installed for ${CLI_LABELS[cli]}: ${tier}/${type} (${entries.length}) — ${route.reason}.`,
      );
      return 0;
    case "place": {
      const dest = path.join(ctx.home, route.dest);
      fs.mkdirSync(dest, { recursive: true });
      const options: LinkOrCopyOptions = {
        env: ctx.env,
        platform: ctx.platform,
        ...ctx.linkOptions,
      };
      for (const name of entries) {
        // The copy runs first: an optional call would skip it, argument included, when the run collects no outcome.
        const outcome = placeCopy(path.join(sourceDir, name), path.join(dest, name), options);
        ctx.outcomes?.push(outcome);
        noteAuthoredPath(ctx, tier, type, dest, name, route.staged);
        const shown = escapeControl(name);
        ctx.io.out(
          `  Installed ${singular}: ${tier}/${shown} -> ${tilde(path.join(route.dest, shown))}`,
        );
      }
      return 0;
    }
    case "merge":
    case "register":
      for (const name of entries)
        failed += installDeclaration(options, type, route, sourceDir, name);
      return failed;
  }
}

/**
 * Install the authored types of `tier` for `cli`, then print the gap line of `agents` where fork mode refuses it
 * (R26). Every type runs; when any entry failed, the run ends with `SetupExit(1)` after the last type.
 */
export function installAuthoredTypes(options: AuthoredOptions): void {
  if (options.ctx.org === undefined) return;
  let failed = 0;
  // `agents` is installed with the skills; only its gap (R26) is this module's.
  for (const type of ["agents", ...AUTHORED_TYPES])
    failed += installType(options, type, authoredRoute(options.cli, type));
  if (failed > 0) {
    options.ctx.io.err(
      `Error: ${failed} organization component(s) of tier '${options.tier}' could not be installed.`,
    );
    throw new SetupExit(1);
  }
}
