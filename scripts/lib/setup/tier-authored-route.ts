// tier-authored-route.ts — the destination of each authored type of an organization tier for each CLI (spec 0315
// delta-04 R19, R26), read from the fork-mode manage descriptors. The installer (tier-authored.ts) and the install
// record shapes (install-record-shapes.ts) both read it; it places nothing itself.

import type { Cli } from "./context.ts";
import { MANAGE_DESCRIPTORS } from "../manage/descriptors.ts";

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
