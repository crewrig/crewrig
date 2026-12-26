// org-preflight.ts — the preflight of `build` and `setup` over the organization overlays (spec 0315 R17, R20 to R23,
// and R30 of spec 0315). It runs before any write and gives every overlay one of three results: present and
// valid (used by the commands that follow), absent (one line on standard output names it and says nothing was deployed
// for it), or malformed (each reason goes to standard error and the preflight returns 1, so the command ends with code 1
// and writes nothing). A mapping file is malformed when the checker of spec 0199 refuses it on its own, as
// `checkFile(file, target, true, fail)` runs it, or when the build could not use it safely (org-mapping-safety.ts: a
// duplicate key, a frontmatter key the framework's mapping does not use, a value that is no one-line YAML scalar); a
// link out of the organization directory is malformed too (R16), and for `setup` a link out of an organization-owned
// entry as well (spec 0315 R32: `build` reads none of them).

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../build-components/types.ts";
import { escapeControl } from "../escape-control.ts";
import { parseJson } from "../extension/json-ordered.ts";
import type { JsonValue } from "../extension/types.ts";
import { checkFile } from "../model-mappings/check-file.ts";
import { MCP_RESERVED_NAMES, orgMcpToNative } from "../org-mcp.ts";
import { linkProblems } from "./org-link-walk.ts";
import { mappingSafetyProblems } from "./org-mapping-safety.ts";
import { checkOrgMcpServer, orgMcpClaudeArgv, orgMcpManifestWarnings } from "./org-mcp-fold.ts";
import { escapeBidi } from "./org-mcp-members.ts";
import {
  inspect,
  inspectPrices,
  type Overlay,
  type OverlayResult as Result,
  reasonOf,
} from "./org-overlay-read.ts";
import { ORGANIZATION_OWNED_ENTRIES } from "./org-roots.ts";
import { frameworkNameProblems } from "./tier-components.ts";
import { absentHomeResults, tierAuthoredProblems, tierAuthoredWarnings } from "./tier-preflight.ts";

/** The four targets of a mapping overlay (spec 0315 R22). */
export const MAPPING_TARGETS: readonly string[] = ["claude", "gemini", "copilot", "antigravity"];

/** The tier directories of the organization whose links the preflight walks (spec 0315 R18). */
const TIER_DIRS: readonly string[] = ["artifacts/community", "artifacts/org"];

export interface PreflightRequest {
  readonly orgDir: string;
  readonly command: "build" | "setup";
  readonly io: Io;
  /** The version root: its `model-mappings/<target>.yml` is the framework mapping an organization mapping is held to. */
  readonly versionRoot: string;
  /** The js-yaml namespace the command loaded, read by the mapping checks of org-mapping-safety.ts. */
  readonly yaml: unknown;
}

/** AGENTS.org.md: any text is valid, so only the regular file of `inspect` is required (spec 0315 R20). */
const rulesProblems = (): string[] => [];

/** mcp-servers.org.json: a JSON object whose `mcpServers`, when present, holds servers the translator accepts (R21). */
function mcpProblems(overlay: Overlay): string[] {
  let doc: JsonValue;
  try {
    doc = parseJson(overlay.text, overlay.rel);
  } catch (error) {
    return [`${overlay.rel}: not valid JSON: ${reasonOf(error)}`];
  }
  if (!(doc instanceof Map)) return [`${overlay.rel}: the root is not an object`];
  if (!doc.has("mcpServers")) return [];
  const servers = doc.get("mcpServers");
  if (!(servers instanceof Map)) return [`${overlay.rel}: mcpServers is not an object`];
  const problems: string[] = [];
  for (const [name, entry] of servers) {
    // The setup of Claude Code also turns each server into a `claude mcp add` argv, which refuses more than the
    // translator does (a non-string env value, `args` that is not an array): checking it here keeps what `build`
    // calls valid equal to what `setup` installs on every CLI (R17), so no fold stops a run after its first write.
    try {
      checkOrgMcpServer(name, entry);
      orgMcpToNative("claude", new Map([[name, entry]]));
      if (!MCP_RESERVED_NAMES.includes(name)) orgMcpClaudeArgv(name, entry);
    } catch (error) {
      problems.push(`${overlay.rel}: server ${escapeBidi(name)}: ${reasonOf(error)}`);
    }
  }
  return problems;
}

/**
 * model-mappings/<target>.org.yml: refused by the checker of spec 0199 on this file alone. A failure it reports
 * is printed in the form the checker prints it; an exception it throws is printed as its first line, the file named
 * and the stack trace left out.
 */
function mappingProblems(overlay: Overlay, target: string, request: PreflightRequest): string[] {
  const problems: string[] = [];
  const fail = (id: string, message: string): void => {
    problems.push(`${overlay.rel}: ${id} ${message}`);
  };
  try {
    checkFile(overlay.file, target, true, fail);
  } catch (error) {
    const message =
      (error instanceof Error ? error.message : String(error))
        .split(overlay.file)
        .join(overlay.rel)
        .split("\n")[0] ?? "";
    problems.push(message.startsWith(overlay.rel) ? message : `${overlay.rel}: ${message}`);
  }
  if (problems.length > 0) return problems;
  return mappingSafetyProblems({
    yaml: request.yaml,
    file: overlay.file,
    rel: overlay.rel,
    target,
    versionRoot: request.versionRoot,
  });
}

/** Each `model-mappings/<name>.org.yml` whose name is none of the four targets (spec 0315 R22); other entries are not mapping overlays. */
function unknownMappingNames(orgDir: string): Result[] {
  const dir = path.join(orgDir, "model-mappings");
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  const known = new Set(MAPPING_TARGETS.map((target) => `${target}.org.yml`));
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".org.yml") && !known.has(name))
    .map((name) => {
      const rel = `model-mappings/${name}`;
      const problem = `${rel}: names no mapping target; the file is model-mappings/<target>.org.yml with <target> one of ${MAPPING_TARGETS.join(", ")}`;
      return { rel, absent: false, problems: [problem] };
    });
}

/** Every overlay's result, the tier problems (R19), the owned links (spec 0315 R32), the MCP warnings (R34). */
function inspectAll(request: PreflightRequest) {
  const { orgDir } = request;
  const warnings = tierAuthoredWarnings(orgDir);
  const results: Result[] = [
    inspect(orgDir, "AGENTS.org.md", rulesProblems),
    inspect(orgDir, "mcp-servers.org.json", (overlay) => {
      warnings.push(...orgMcpManifestWarnings(overlay.text, overlay.rel));
      return mcpProblems(overlay);
    }),
    inspectPrices(orgDir),
    ...unknownMappingNames(orgDir).concat(absentHomeResults(orgDir)),
    ...MAPPING_TARGETS.map((target) =>
      inspect(orgDir, `model-mappings/${target}.org.yml`, (overlay) =>
        mappingProblems(overlay, target, request),
      ),
    ),
  ];
  const names = frameworkNameProblems(orgDir, request.versionRoot, request.yaml);
  // `build` reads no organization-owned entry, so only `setup` refuses their links (spec 0315 R32).
  const owned = request.command === "setup" ? linkProblems(orgDir, ORGANIZATION_OWNED_ENTRIES) : [];
  return {
    results,
    links: [
      ...linkProblems(orgDir, TIER_DIRS),
      ...owned,
      ...tierAuthoredProblems(orgDir),
      ...names,
    ],
    warnings,
  };
}

/** What the preflight found, before anything is printed (spec 0331 R12: the component list reads it and prints nothing). */
export interface PreflightFindings {
  /** The `rel` of each absent overlay, in the order the preflight checks them. */
  readonly absent: readonly string[];
  /** The warnings, each one line of standard output, already escaped where they are built. */
  readonly warnings: readonly string[];
  /** The malformed reasons, one line each, before the command prefix and escaping that the printed line gets. */
  readonly problems: readonly string[];
}

/**
 * The findings of the preflight of `request`, without printing. An unexpected read failure is raised to the caller.
 */
export function preflightFindings(request: PreflightRequest): PreflightFindings {
  const inspected = inspectAll(request);
  return {
    absent: inspected.results.filter((result) => result.absent).map((result) => result.rel),
    warnings: inspected.warnings,
    problems: [...inspected.links, ...inspected.results.flatMap((result) => result.problems)],
  };
}

/**
 * Check every organization overlay before a command writes anything (spec 0315 R17). Prints the absent line on
 * standard output, the malformed reasons on standard error, and returns 0 when nothing is malformed, else 1.
 * It never throws: an unexpected failure is reported as a malformed overlay.
 */
export function preflightOrganization(request: PreflightRequest): number {
  const { command, io } = request;
  let found: PreflightFindings;
  try {
    found = preflightFindings(request);
  } catch (error) {
    io.err(
      escapeControl(
        `crewrig ${command}: cannot read the organization overlays: ${reasonOf(error)}`,
      ),
    );
    return 1;
  }
  if (found.absent.length > 0)
    io.out(
      escapeControl(
        `crewrig ${command}: absent organization overlays, nothing is deployed for them: ${found.absent.join(", ")}.`,
      ),
    );
  // Each warning is escaped where it is built (droppedOrgMcpWarning): it names a member, never its value (spec 0315 R34).
  for (const warning of found.warnings) io.out(warning);
  // Every line carries organization-supplied text (a key, a file name, a checker message), so each is escaped (spec 0250 R35).
  for (const problem of found.problems) io.err(escapeControl(`crewrig ${command}: ${problem}`));
  if (found.problems.length > 0) {
    io.err(`crewrig ${command}: the organization overlays are malformed; nothing was written.`);
    return 1;
  }
  return 0;
}
