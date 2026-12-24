// tier-authored.ts — the authored types of an organization tier in a two-root setup (spec 0315 delta-04 R19, R26).
//
// Next to the skills and agents of a tier, `setup` installs the `commands`, `policies`, `mcp-servers` and `themes` that
// the organization directory holds under `artifacts/<tier>/<type>/`, to the destination fork mode gives each pair of
// type and CLI. The destinations are read from the manage descriptors (scripts/lib/manage/descriptors.ts), never
// restated here. A pair with no destination prints one line naming the type, the CLI and the reason, and the exit code
// is unaffected (R26): the same pairs are recorded as gaps in the CLI matrix (row 12). Two-root runs only: a checkout
// keeps fork mode's own commands. Every placement is a copy, since the compile of the run is a temporary directory.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import { ExtError } from "../extension/types.ts";
import { placeCopy, type LinkOrCopyOptions } from "../link-or-copy.ts";
import { mergeJsonEntry } from "../manage/mcp-json.ts";
import { defaultSpawn, registerClaudeMcp, type ClaudeMcpCtx } from "../manage/mcp-claude.ts";
import { isIgnoredHomeEntry } from "../org-hooks/manifest-files.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";
import { antigravityDescriptor } from "./cli-antigravity.ts";
import { claudeDescriptor } from "./cli-claude.ts";
import { copilotDescriptor } from "./cli-copilot.ts";
import { geminiDescriptor } from "./cli-gemini.ts";
import type { Cli } from "./context.ts";
import { SetupExit } from "./exit.ts";
import { authoredSource, noteAuthoredPath, noteClaudeServer, noteEntry } from "./install-record.ts";
import { checkOrgMcpServer } from "./org-mcp-claude-argv.ts";
import { reservedOrgWarning } from "./org-mcp-fold.ts";
import { skipLinkedConfig, skipLinkedDir } from "./home-link-guard.ts";
import { protectBeforeWrite } from "./home-backup.ts";
import { noteWritten } from "./rule-digests.ts";
import { escapeBidi } from "./org-mcp-members.ts";
import { overlayPath, tierRoot } from "./org-roots.ts";
import { stagingRoot } from "./tier-build.ts";
import { CLI_LABELS, authoredRoute, type AuthoredRoute } from "./tier-authored-route.ts";
import type { TierCtx } from "./tier-install.ts";
import { operatorWarning } from "./tier-operator-warning.ts";

/**
 * The component types of an organization tier (R18, R19). `hooks` is a type of the tiers (spec 0324 R1, R20): its
 * directories are checked by the preflight of org-hooks/manifest.ts and previewed by `build`.
 */
export const TIER_COMPONENT_TYPES: readonly string[] = [
  "skills",
  "agents",
  "commands",
  "policies",
  "mcp-servers",
  "themes",
  "hooks",
];

/** The authored types of R19, in the order they are installed. */
export const AUTHORED_TYPES: readonly string[] = ["commands", "policies", "mcp-servers", "themes"];

/**
 * Whether the home of `type` holds no component: absent, unreadable, or at most a `.gitkeep`. A hooks home may hold any
 * hidden entry besides (spec 0324 R1).
 */
function holdsNothingButKeep(home: string, type: string): boolean {
  try {
    return fs
      .readdirSync(home)
      .every((name) => name === ".gitkeep" || (type === "hooks" && isIgnoredHomeEntry(name)));
  } catch {
    return true;
  }
}

/** Whether the tier `tier` of the organization directory defines at least one component of any type. */
export function tierDefinesComponent(orgDir: string, tier: string): boolean {
  return TIER_COMPONENT_TYPES.some(
    (type) => !holdsNothingButKeep(path.join(orgDir, "artifacts", tier, type), type),
  );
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

/** The rules directory of each CLI's setup, relative to HOME: an organization policy placed there is an installed rule. */
const SETUP_RULES_DIR: Readonly<Record<Cli, string>> = {
  claude: claudeDescriptor.homes.rulesDir,
  gemini: geminiDescriptor.homes.rulesDir,
  copilot: copilotDescriptor.homes.rulesDir,
  antigravity: antigravityDescriptor.homes.rulesDir,
};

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
    // A config whose folder lies under a link is not written: no backup and no entry record (home-link-guard.ts).
    if (skipLinkedConfig(ctx, configFile)) return 0;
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
          type === "mcp-servers" ? operatorWarning(ctx, cli, configFile, route.key) : undefined,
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
      if (skipLinkedDir(ctx, dest)) return 0;
      fs.mkdirSync(dest, { recursive: true });
      const options: LinkOrCopyOptions = {
        env: ctx.env,
        platform: ctx.platform,
        ...ctx.linkOptions,
      };
      // A policy placed in the rules directory is an installed rule (spec 0256 R46 d): an edited one is backed up first.
      const rule = type === "policies" && dest === path.join(ctx.home, SETUP_RULES_DIR[cli]);
      const backup = { home: ctx.home, cli, io: ctx.io };
      for (const name of entries) {
        const from = path.join(sourceDir, name);
        const to = path.join(dest, name);
        // Only a regular file is an installed rule: a directory (or a dangling link) is placed as before, neither backed up nor recorded.
        const file = rule && fs.statSync(from, { throwIfNoEntry: false })?.isFile() === true;
        if (file) protectBeforeWrite(backup, to, fs.readFileSync(from));
        // The copy runs first: an optional call would skip it, argument included, when the run collects no outcome.
        const outcome = placeCopy(from, to, options);
        ctx.outcomes?.push(outcome);
        if (file) noteWritten(backup, to, { policy: true });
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
