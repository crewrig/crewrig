// tier-preflight.ts — the preflight of the authored types of the organization tiers (spec 0315 delta-04 R17, R19;
// security pass of PR #2261, findings S1 to S4). `preflightOrganization` adds these problems to its own, so a bad
// entry ends `build` and `setup` with code 1 before any write. The rules are fork mode's, made explicit:
//   - `mcp-servers/` holds `<name>.json` declarations only: a JSON object whose name and members pass
//     `checkOrgMcpServer`, the check of `mcp-servers.org.json` (a name `claude mcp add` can only read as a server name),
//     never a framework-reserved name (spec 0091 R10);
//   - `themes/` holds `<name>.json` JSON objects;
//   - a policy never lands on a rule file the framework deploys for a CLI (`00-soul.md`, `30-profile.md` ...).
// Each problem names the file relative to the organization directory; the caller escapes the line.

import fs from "node:fs";
import path from "node:path";

import { parseJson } from "../extension/json-ordered.ts";
import { ExtError } from "../extension/types.ts";
import type { JsonValue } from "../extension/types.ts";
import { homeEntries } from "../org-hooks/manifest-files.ts";
import { inspectHooks } from "../org-hooks/manifest.ts";
import { MCP_RESERVED_NAMES } from "../org-mcp.ts";
import { antigravityDescriptor } from "./cli-antigravity.ts";
import { claudeDescriptor } from "./cli-claude.ts";
import { copilotDescriptor } from "./cli-copilot.ts";
import { geminiDescriptor } from "./cli-gemini.ts";
import { CLIS } from "./context.ts";
import type { RuleFile, SetupDescriptor } from "./descriptor.ts";
import {
  droppedOrgMcpMembers,
  droppedOrgMcpWarning,
  orgMcpClaudeArgv,
} from "./org-mcp-claude-argv.ts";
import { escapeBidi } from "./org-mcp-members.ts";
import { ORGANIZATION_TIERS } from "./org-roots.ts";
import { CLI_LABELS, authoredRoute } from "./tier-authored-route.ts";

const SETUP_DESCRIPTORS: readonly SetupDescriptor[] = [
  claudeDescriptor,
  geminiDescriptor,
  copilotDescriptor,
  antigravityDescriptor,
];

/** Every rule file a setup descriptor deploys, as `<home-relative path>` with forward slashes. */
export function frameworkRuleFiles(): ReadonlySet<string> {
  const files = new Set<string>();
  for (const descriptor of SETUP_DESCRIPTORS) {
    const { rules, homes } = descriptor;
    const placed: RuleFile[] = [
      ...rules.shared,
      ...Object.values(rules.selections),
      rules.profile.file,
    ];
    for (const file of placed) files.add(path.posix.join(homes.rulesDir, file.dest));
  }
  return files;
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

function isRegularFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The problems of one `<name>.json` entry of `mcp-servers/` or `themes/`. */
function declarationProblems(orgDir: string, rel: string, type: string): string[] {
  const kind = type === "mcp-servers" ? "MCP declaration" : "theme";
  const file = path.join(orgDir, rel);
  const base = path.posix.basename(rel);
  if (!base.endsWith(".json") || !isRegularFile(file))
    return [`${rel}: not a JSON ${kind}; the directory holds <name>.json files only`];
  const name = base.slice(0, -".json".length);
  let doc: unknown;
  try {
    doc = parseJson(fs.readFileSync(file, "utf8"), rel);
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    return [`${rel}: not valid JSON: ${reason}`];
  }
  if (!(doc instanceof Map)) return [`${rel}: the ${kind} is not a JSON object`];
  if (type !== "mcp-servers") return [];
  const problems: string[] = [];
  try {
    // The same argv the install builds, so a malformed `env` or `args` is refused before any write (spec 0315 R17); a
    // framework-reserved name is never screened, its refusal below is the whole answer.
    if (!MCP_RESERVED_NAMES.includes(name)) orgMcpClaudeArgv(name, doc);
  } catch (error) {
    if (!(error instanceof ExtError)) throw error;
    problems.push(`${escapeBidi(rel)}: ${error.message}`);
  }
  if (MCP_RESERVED_NAMES.includes(name))
    problems.push(
      `${rel}: '${name}' is a framework-managed MCP server; an organization declaration cannot replace it`,
    );
  return problems;
}

/** The problems of one policy: a name that lands on a framework rule file of a CLI. */
function policyProblems(rel: string, rules: ReadonlySet<string>): string[] {
  const name = path.posix.basename(rel);
  const problems: string[] = [];
  for (const cli of CLIS) {
    const route = authoredRoute(cli, "policies");
    if (route.kind !== "place") continue;
    const dest = path.posix.join(route.dest, name);
    if (rules.has(dest))
      problems.push(
        `${rel}: would replace ~/${dest}, a rule file the framework deploys for ${CLI_LABELS[cli]}; rename the policy`,
      );
  }
  return problems;
}

/**
 * The R34 warnings of the `mcp-servers/` declarations of the organization tiers: one line per `<name>.json` that holds a
 * member outside the vocabulary of its transport, community before org, each tier in file-name order. A framework-
 * reserved name is never screened; a file that is not a readable JSON object is `tierAuthoredProblems`' to report.
 */
export function tierAuthoredWarnings(orgDir: string): string[] {
  const warnings: string[] = [];
  for (const tier of ORGANIZATION_TIERS) {
    const dir = `artifacts/${tier}/mcp-servers`;
    for (const base of entriesOf(path.join(orgDir, dir))) {
      const file = path.join(orgDir, dir, base);
      if (!base.endsWith(".json") || !isRegularFile(file)) continue;
      const name = base.slice(0, -".json".length);
      if (MCP_RESERVED_NAMES.includes(name)) continue;
      let doc: JsonValue;
      try {
        doc = parseJson(fs.readFileSync(file, "utf8"), `${dir}/${base}`);
      } catch {
        continue;
      }
      const dropped = droppedOrgMcpMembers(doc);
      if (dropped.length > 0)
        warnings.push(droppedOrgMcpWarning(`${dir}/${base}`, name, dropped, doc));
    }
  }
  return warnings;
}

/**
 * Every problem of the authored types of the organization tiers, and of their hooks (spec 0324 R7); an empty list when
 * they are all valid. The hook check is the one of org-hooks/manifest.ts, which both `build` and `setup` reach through
 * the preflight.
 */
export function tierAuthoredProblems(orgDir: string): string[] {
  const rules = frameworkRuleFiles();
  const problems: string[] = [];
  for (const tier of ORGANIZATION_TIERS) {
    for (const type of ["mcp-servers", "themes", "policies"]) {
      const dir = `artifacts/${tier}/${type}`;
      for (const name of entriesOf(path.join(orgDir, dir))) {
        const rel = `${dir}/${name}`;
        problems.push(
          ...(type === "policies"
            ? policyProblems(rel, rules)
            : declarationProblems(orgDir, rel, type)),
        );
      }
    }
  }
  problems.push(...inspectHooks(orgDir).problems);
  return problems;
}

/**
 * The hooks homes of the organization tiers that are absent, or hold nothing but `.gitkeep` (spec 0324 R1): the absent
 * case of spec 0315 R17, which the absent line names once per home. A home that holds anything else, or that a problem
 * or a refused link reaches, is not absent: its check reports it.
 */
export function absentHomeResults(orgDir: string): { rel: string; absent: true; problems: [] }[] {
  const results: { rel: string; absent: true; problems: [] }[] = [];
  for (const tier of ORGANIZATION_TIERS) {
    const problems: string[] = [];
    const links: string[] = [];
    const entries = homeEntries(orgDir, tier, problems, links);
    const onlyGitkeep = entries.every((entry) => entry.isFile() && entry.name === ".gitkeep");
    if (problems.length === 0 && links.length === 0 && onlyGitkeep)
      results.push({ rel: `artifacts/${tier}/hooks`, absent: true, problems: [] });
  }
  return results;
}
