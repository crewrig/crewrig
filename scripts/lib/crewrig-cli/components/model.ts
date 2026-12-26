// model.ts — the components that `setup` installs for each CLI, read from the same sources the installers read (spec 0331
// R2 to R7). Each category reads what its installer reads: the descriptors' rule and home lists, the compiled trees of the
// library tier and of the organization tiers, the authored routes of tier-authored-route.ts, the distribution targets, the
// MCP files, the session-check exclusion and the organization hooks' verdict table. Nothing here runs a CLI, writes a file or
// reads the user's home: the text is the same on every machine that holds the same pinned version and organization.

import fs from "node:fs";
import path from "node:path";

import { readTextLf } from "../../line-endings.ts";
import { MCP_RESERVED_NAMES } from "../../org-mcp.ts";
import { inspectHooks } from "../../org-hooks/manifest.ts";
import { VERDICTS } from "../../org-hooks/verdict.ts";
import { exclusion, hookFilePath } from "../../session-check-config.ts";
import { frontmatterOfText } from "../../render-command.ts";
import { claudeDescriptor } from "../../setup/cli-claude.ts";
import { antigravityDescriptor } from "../../setup/cli-antigravity.ts";
import { copilotDescriptor } from "../../setup/cli-copilot.ts";
import { geminiDescriptor } from "../../setup/cli-gemini.ts";
import { CLIS, type Cli } from "../../setup/context.ts";
import type { SetupDescriptor } from "../../setup/descriptor.ts";
import { ORGANIZATION_TIERS } from "../../setup/org-roots.ts";
import { distributionTargets } from "../../setup/steps-distribution.ts";
import { stagingRoot } from "../../setup/tier-build.ts";
import { CLI_LABELS, authoredRoute, type AuthoredRoute } from "../../setup/tier-authored-route.ts";
import { tierComponents } from "../../setup/tier-components.ts";
import { compiledAgents, compiledSkills, globNames, isFile } from "../../setup/tier-placements.ts";
import { createYamlText, toYamlLib, type YamlText } from "../../yaml-text.ts";
import type { ComponentIndex, IndexedSource } from "./index-file.ts";

/** The sections of the file, in the order they are written. */
export type Section =
  | "rules"
  | "system-context"
  | "profiles"
  | "skills"
  | "commands"
  | "agents"
  | "policies"
  | "themes"
  | "mcp-servers"
  | "hooks";

/** The installation mode of R4: by default, conditional (with its condition in `note`), or on request. */
export type Mode = "default" | "conditional" | "request";

/** What one CLI receives: the form when installed, or the reason setup does not install it there. */
export interface Placement {
  readonly cli: Cli;
  readonly installed: boolean;
  readonly text: string;
}

export interface ListEntry {
  readonly section: Section;
  readonly name: string;
  readonly origin: "crewrig" | "organization";
  /** The organization tier, when the component belongs to one. */
  readonly tier?: string;
  /** The declared version, or undefined for the empty marker. */
  readonly version?: string;
  /** The declared description, or undefined for the empty marker. */
  readonly description?: string;
  /** The file that declares the component, relative to its repository, forward slashes. */
  readonly source: string;
  readonly mode: Mode;
  /** The condition of a conditional component, or the answer that puts an on-request component in place. */
  readonly note?: string;
  /** Operating systems on which setup never installs the component (R4), named for the reader. */
  readonly excludedOn: readonly string[];
  /** One placement per CLI, in the order of CLIS. */
  readonly placements: readonly Placement[];
}

export interface NotShipped {
  readonly type: IndexedSource["type"];
  readonly name: string;
  readonly source: string;
}

export interface ComponentModel {
  readonly version: string;
  readonly entries: readonly ListEntry[];
  readonly notShipped: readonly NotShipped[];
  /** Whether the organization holds a component of its own (R8). */
  readonly organizationHasComponent: boolean;
}

export interface ModelInput {
  readonly versionRoot: string;
  readonly orgDir: string;
  readonly index: ComponentIndex;
  /** The js-yaml namespace of the version root. */
  readonly yaml: unknown;
  /** The version root of each CLI's library tier: the root itself, or the temporary recompile of the mapping (R22). */
  readonly libraryRoot: (cli: Cli) => string;
  /** The temporary directory whose `dist/` holds the compiled organization tiers. */
  readonly organizationRoot: string;
}

const DESCRIPTORS: Readonly<Record<Cli, SetupDescriptor>> = {
  claude: claudeDescriptor,
  gemini: geminiDescriptor,
  copilot: copilotDescriptor,
  antigravity: antigravityDescriptor,
};

const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
};

const EXTENSIONS = [".md", ".json", ".toml"];

/** The text of a declared field, read from a file: front matter, a provenance block, or a TOML provenance line. */
interface Declared {
  readonly version?: string;
  readonly description?: string;
}

/** `~/<rel>` with forward slashes, the form the setup lines show a home path in. */
function tilde(rel: string): string {
  return `~/${rel.replaceAll("\\", "/")}`;
}

/** Strip one known extension, for the name a reader sees. */
function bareName(file: string): string {
  const ext = EXTENSIONS.find((candidate) => file.endsWith(candidate));
  return ext === undefined ? file : file.slice(0, -ext.length);
}

/** Read the declared version and description of `file` (LF-folded); both absent when the file or the field is. */
function declaredOf(file: string, yaml: YamlText): Declared {
  let text: string;
  try {
    text = readTextLf(file);
  } catch {
    return {};
  }
  if (file.endsWith(".toml")) {
    const version = /crewrig-provenance:[^\n]*\bversion="([^"]+)"/.exec(text)?.[1];
    const description = /^description\s*=\s*"((?:[^"\\\n]|\\.)*)"/m.exec(text)?.[1];
    return { version, description };
  }
  const front = frontmatterOfText(text);
  if (front !== "") {
    const doc = yaml.parse(front);
    // `alt`, not `plain`: an absent key reads as empty there, and as the text `null` with `plain` (R3).
    const version = yaml.alt(doc, ["metadata", "provenance", "version"]);
    const description = yaml.alt(doc, "description");
    return {
      version: version === "" ? undefined : version,
      description: description === "" ? undefined : description,
    };
  }
  // A leading provenance block in a comment, as the rules, system-context and hook sources carry it.
  const block = /provenance:\s*\n\s*version:\s*"?([^"\n]+?)"?\s*(?:\n|$)/.exec(text.slice(0, 600));
  return { version: block?.[1] };
}

/** Mutable accumulation of the entries of one (section, origin, name) key. */
interface Row {
  readonly section: Section;
  readonly name: string;
  readonly origin: ListEntry["origin"];
  readonly tier?: string;
  readonly version?: string;
  readonly description?: string;
  readonly source: string;
  readonly mode: Mode;
  readonly note?: string;
  /** Set on the session check alone: its exclusion depends on the operating system (R4). */
  readonly checksExclusion?: boolean;
  readonly placements: Placement[];
}

class Rows {
  private readonly rows = new Map<string, Row>();

  add(key: string, base: Omit<Row, "placements">, placement: Placement): void {
    const found = this.rows.get(key);
    if (found !== undefined) found.placements.push(placement);
    else this.rows.set(key, { ...base, placements: [placement] });
  }

  values(): Row[] {
    return [...this.rows.values()];
  }
}

/** The index entry of `name` among the given types; the index is the only source of a CrewRig source path. */
function indexEntry(index: ComponentIndex, name: string, types: readonly string[]): IndexedSource {
  const found = index.components.find((c) => c.name === name && types.includes(c.type));
  if (found === undefined)
    throw new Error(`the component index names no ${types.join(" or ")} source for '${name}'`);
  return found;
}

/** The declaring file of the library component `name`, from the index. */
function sourceOf(index: ComponentIndex, name: string, types: readonly string[]): string {
  return indexEntry(index, name, types).source;
}

/** The component of each organization tier that compiles under `name`, with its declaring file. */
interface OrgSource {
  readonly tier: string;
  readonly source: string;
  readonly type: "skill" | "agent" | "command";
}

/** The key of an organization component: its tier, its kind and its name, since a skill and an agent may share a name (i1-F3). */
const orgKey = (tier: string, type: string, name: string): string => `${tier}\0${type}\0${name}`;

function organizationSources(orgDir: string, yaml: unknown): Map<string, OrgSource> {
  const found = new Map<string, OrgSource>();
  for (const tier of ORGANIZATION_TIERS)
    for (const c of tierComponents(orgDir, tier, yaml)) {
      const type =
        c.kind === "agent" ? "agent" : c.source.includes("/commands/") ? "command" : "skill";
      const declaring =
        type === "command" ? c.source : `${c.source}/${type === "agent" ? "AGENT.md" : "SKILL.md"}`;
      const key = orgKey(tier, type, c.name);
      if (!found.has(key)) found.set(key, { tier, source: declaring, type });
    }
  return found;
}

/** The rule files of the shared list and the system-context store, for each CLI (rules.shared and rules.store). */
function addRules(input: ModelInput, rows: Rows, yaml: YamlText): void {
  for (const cli of CLIS) {
    const descriptor = DESCRIPTORS[cli];
    for (const rule of descriptor.rules.shared) {
      if (!rule.src.startsWith("artifacts/core/rules/")) continue;
      const name = path.posix.basename(rule.src);
      const file = path.join(input.versionRoot, ...rule.src.split("/"));
      rows.add(
        `rules\0${name}`,
        {
          section: "rules",
          name,
          origin: "crewrig",
          ...declaredOf(file, yaml),
          source: rule.src,
          mode: "default",
        },
        {
          cli,
          installed: true,
          text: `file ${tilde(`${descriptor.homes.rulesDir}/${rule.dest}`)}`,
        },
      );
    }
    const store = descriptor.rules.store;
    for (const name of globNames(path.join(input.versionRoot, ...store.src.split("/")))) {
      const file = path.join(input.versionRoot, ...store.src.split("/"), name);
      if (!isFile(file)) continue;
      rows.add(
        `system-context\0${name}`,
        {
          section: "system-context",
          name,
          origin: "crewrig",
          ...declaredOf(file, yaml),
          source: `${store.src}/${name}`,
          mode: "default",
        },
        { cli, installed: true, text: `file ${tilde(`${store.dest}/${name}`)}` },
      );
    }
  }
}

/** The Claude Code profiles, the optional home directories of the Claude descriptor (rules.homeDirs). */
function addProfiles(input: ModelInput, rows: Rows, yaml: YamlText): void {
  for (const dir of claudeDescriptor.rules.homeDirs ?? []) {
    for (const name of globNames(path.join(input.versionRoot, ...dir.src.split("/")))) {
      const file = path.join(input.versionRoot, ...dir.src.split("/"), name);
      if (!isFile(file)) continue;
      rows.add(
        `profiles\0${name}`,
        {
          section: "profiles",
          name,
          origin: "crewrig",
          ...declaredOf(file, yaml),
          source: `${dir.src}/${name}`,
          mode: "default",
        },
        { cli: "claude", installed: true, text: `file ${tilde(`${dir.dest}/${name}`)}` },
      );
    }
  }
}

/**
 * The compiled skills, commands and agents of one tier staging, for each CLI. A library component takes its source from the
 * index; an organization component from its tier's sources.
 */
function addCompiled(
  input: ModelInput,
  rows: Rows,
  yaml: YamlText,
  tier: string,
  stagingFor: (cli: Cli) => string,
): void {
  const orgSources = tier === "library" ? undefined : organizationSources(input.orgDir, input.yaml);
  const sourceFor = (name: string, type: "skill" | "command" | "agent"): string => {
    if (orgSources === undefined)
      return sourceOf(input.index, name, type === "agent" ? ["agent"] : ["skill", "command"]);
    const found = orgSources.get(orgKey(tier, type, name));
    if (found === undefined) throw new Error(`the ${tier} tier compiled '${name}' from no source`);
    return found.source;
  };
  const origin = tier === "library" ? "crewrig" : "organization";
  for (const cli of CLIS) {
    const descriptor = DESCRIPTORS[cli];
    const staging = stagingFor(cli);
    const skillsDir = path.join(staging, "skills");
    for (const name of compiledSkills(skillsDir, cli)) {
      // A compiled skill directory is a command when the tier declares a command of that name, else a skill.
      const type = orgSources?.has(orgKey(tier, "command", name)) ? "command" : "skill";
      const declaring = path.join(skillsDir, name, "SKILL.md");
      rows.add(
        `${type === "command" ? "commands" : "skills"}\0${tier}\0${name}`,
        {
          section: type === "command" ? "commands" : "skills",
          name,
          origin,
          ...(origin === "organization" ? { tier } : {}),
          ...declaredOf(declaring, yaml),
          source: sourceFor(name, type),
          mode: tier === "community" ? "request" : "default",
          ...(tier === "community" ? { note: "the answer to overlay.community" } : {}),
        },
        {
          cli,
          installed: true,
          text: `${type === "command" && cli === "gemini" ? "command file" : "skill directory"} ${tilde(`${descriptor.homes.skillsDir}/${name}`)}`,
        },
      );
    }
    if (tier !== "library" && cli === "gemini") {
      for (const file of globNames(path.join(staging, "commands"))) {
        if (!file.endsWith(".toml")) continue;
        const name = bareName(file);
        rows.add(
          `commands\0${tier}\0${name}`,
          {
            section: "commands",
            name,
            origin,
            tier,
            ...declaredOf(path.join(staging, "commands", file), yaml),
            source: sourceFor(name, "command"),
            mode: tier === "community" ? "request" : "default",
            ...(tier === "community" ? { note: "the answer to overlay.community" } : {}),
          },
          {
            cli,
            installed: true,
            text: `command file ${tilde(`${descriptor.homes.skillsDir.replace(/skills$/, "commands")}/${file}`)}`,
          },
        );
      }
    }
    const agentsDir = path.join(staging, "agents");
    const predicate =
      cli === "antigravity"
        ? (candidate: string): boolean => {
            try {
              return fs.lstatSync(candidate).isFile();
            } catch {
              return false;
            }
          }
        : isFile;
    for (const file of compiledAgents(agentsDir, tier, predicate)) {
      const name = bareName(file);
      rows.add(
        `agents\0${tier}\0${name}`,
        {
          section: "agents",
          name,
          origin,
          ...(origin === "organization" ? { tier } : {}),
          ...declaredOf(path.join(agentsDir, file), yaml),
          source: sourceFor(name, "agent"),
          mode: tier === "community" ? "request" : "default",
          ...(tier === "community" ? { note: "the answer to overlay.community" } : {}),
        },
        {
          cli,
          installed: true,
          text: `agent file ${tilde(`${descriptor.homes.agentsDir ?? ""}/${file}`)}`,
        },
      );
    }
  }
}

/** The authored types of an organization tier, each by its route for each CLI (tier-authored-route.ts). */
function addAuthored(input: ModelInput, rows: Rows, yaml: YamlText, tier: string): void {
  const types: readonly string[] = ["policies", "themes", "mcp-servers"];
  for (const type of types) {
    const dir = path.join(input.orgDir, "artifacts", tier, type);
    const names = globNames(dir).filter((file) => isFile(path.join(dir, file)));
    if (names.length === 0) continue;
    for (const file of names) {
      const name = bareName(file);
      if (type === "mcp-servers" && MCP_RESERVED_NAMES.includes(name)) continue;
      const source = `artifacts/${tier}/${type}/${file}`;
      const declared = file.endsWith(".md") ? declaredOf(path.join(dir, file), yaml) : {};
      for (const cli of CLIS) {
        const route: AuthoredRoute = authoredRoute(cli, type);
        const row = {
          section:
            type === "policies"
              ? ("policies" as const)
              : type === "themes"
                ? ("themes" as const)
                : ("mcp-servers" as const),
          name,
          origin: "organization" as const,
          tier,
          ...declared,
          source,
          mode: tier === "community" ? ("request" as const) : ("default" as const),
          ...(tier === "community" ? { note: "the answer to overlay.community" } : {}),
        };
        const placement = placementOfRoute(cli, type, route, file);
        rows.add(`${row.section}\0${tier}\0${name}`, row, placement);
      }
    }
  }
}

/** The placement of an authored entry for one CLI, from its route. */
function placementOfRoute(cli: Cli, type: string, route: AuthoredRoute, file: string): Placement {
  if (route.kind === "gap")
    return {
      cli,
      installed: false,
      text: `not installed: ${CLI_LABELS[cli]} has no destination for organization ${type}`,
    };
  if (route.kind === "place")
    return { cli, installed: true, text: `file ${tilde(`${route.dest}/${file}`)}` };
  if (route.kind === "merge")
    return { cli, installed: true, text: `merged into ${tilde(route.file)} under ${route.key}` };
  if (route.kind === "register")
    return { cli, installed: true, text: "registered with the claude command (user scope)" };
  return { cli, installed: true, text: `installed for ${CLI_LABELS[cli]}` };
}

/** The organization's own MCP servers, from mcp-servers.org.json (R2). */
function addOrganizationMcp(input: ModelInput, rows: Rows): void {
  const file = path.join(input.orgDir, "mcp-servers.org.json");
  if (!isFile(file)) return;
  const doc = JSON.parse(readTextLf(file)) as { mcpServers?: Record<string, unknown> };
  for (const name of Object.keys(doc.mcpServers ?? {})) {
    if (MCP_RESERVED_NAMES.includes(name)) continue;
    for (const cli of CLIS) {
      rows.add(
        `mcp-servers\0organization\0${name}`,
        {
          section: "mcp-servers",
          name,
          origin: "organization",
          source: "mcp-servers.org.json",
          mode: "default",
        },
        { cli, installed: true, text: mcpText(cli) },
      );
    }
  }
}

/** The text of an MCP server's placement: the Claude Code command, or the merge into the CLI's configuration file. */
function mcpText(cli: Cli): string {
  if (cli === "claude") return "registered with the claude command in ~/.claude.json";
  const home = DESCRIPTORS[cli].homes;
  return `merged into ${tilde(home.mcpConfig ?? home.settings ?? "")} under mcpServers`;
}

/** The MemPalace MCP server: conditional, installed when MemPalace is found (R4). */
function addMempalace(rows: Rows): void {
  for (const cli of CLIS)
    rows.add(
      "mcp-servers\0crewrig\0mempalace",
      {
        section: "mcp-servers",
        name: "mempalace",
        origin: "crewrig",
        source: "scripts/lib/setup/mempalace-stdio.ts",
        mode: "conditional",
        note: "installed without a question when MemPalace is found on the machine",
      },
      { cli, installed: true, text: mcpText(cli) },
    );
}

/** The CrewRig hook scripts the setup wires, one entry per script a registered command runs (R2). */
function addCrewrigHooks(input: ModelInput, rows: Rows, yaml: YamlText): void {
  const hookRows: readonly {
    readonly name: string;
    readonly source: string;
    readonly clis: readonly Cli[];
    readonly note: string;
  }[] = [
    {
      name: "mempalace-transcript",
      source: "hooks/mempalace-transcript.ts",
      clis: CLIS,
      note: "the transcripts question (answer no by default)",
    },
    {
      name: "worktree-git-guard",
      source: "hooks/worktree-git-guard.ts",
      clis: CLIS,
      note: "the transcripts question (answer no by default)",
    },
    {
      name: "usage-capture",
      source: "hooks/usage-capture.ts",
      clis: ["claude", "gemini", "copilot"],
      note: "the usage-capture question (answer no by default)",
    },
    {
      name: "antigravity-statusline-shim",
      source: "hooks/antigravity-statusline-shim.ts",
      clis: ["antigravity"],
      note: "the usage-capture question (answer no by default)",
    },
  ];
  for (const hook of hookRows) {
    const declared = declaredOf(path.join(input.versionRoot, ...hook.source.split("/")), yaml);
    for (const cli of CLIS) {
      rows.add(
        `hooks\0crewrig\0${hook.name}`,
        {
          section: "hooks",
          name: hook.name,
          origin: "crewrig",
          ...declared,
          source: hook.source,
          mode: "request",
          note: hook.note,
        },
        hook.clis.includes(cli)
          ? { cli, installed: true, text: `hook command of ${CLI_LABELS[cli]}` }
          : {
              cli,
              installed: false,
              text: `not installed: ${CLI_LABELS[cli]} has no usage-capture hook`,
            },
      );
    }
  }
  for (const cli of CLIS) {
    const excluded = exclusion(cli, "darwin");
    const installed = excluded === null;
    rows.add(
      "hooks\0crewrig\0mempalace-session-check",
      {
        section: "hooks",
        name: "mempalace-session-check",
        origin: "crewrig",
        source: "scripts/mempalace-session-check.ts",
        mode: "default",
        checksExclusion: true,
      },
      installed
        ? { cli, installed: true, text: `hook command in ${tilde(hookFilePath(cli, ""))}` }
        : { cli, installed: false, text: `not installed: ${excluded}` },
    );
  }
}

/** The organization hooks (spec 0324), wired on each CLI whose verdict table names the event. */
function addOrganizationHooks(input: ModelInput, rows: Rows): void {
  for (const hook of inspectHooks(input.orgDir).hooks) {
    for (const cli of CLIS) {
      const event = VERDICTS[cli].events[hook.manifest.event];
      rows.add(
        `hooks\0${hook.tier}\0${hook.name}`,
        {
          section: "hooks",
          name: hook.name,
          origin: "organization",
          tier: hook.tier,
          description: hook.manifest.description,
          source: `${hook.rel}/hook.json`,
          mode: "request",
          note: "the answer to overlay.hooks (answer no by default)",
        },
        event === undefined
          ? {
              cli,
              installed: false,
              text: `not wired: ${CLI_LABELS[cli]} has no native ${hook.manifest.event} event`,
            }
          : { cli, installed: true, text: `hook command of ${CLI_LABELS[cli]}` },
      );
    }
  }
}

/**
 * The init-* skills and commands of the distribution, from the shipped sources (distributionTargets). One entry per name:
 * its section is the type its source declares (a command on Gemini CLI is a TOML file; the other CLIs install it as a skill).
 */
function addDistribution(input: ModelInput, rows: Rows, yaml: YamlText): void {
  const home = "/__HOME__";
  for (const cli of CLIS) {
    for (const target of distributionTargets(cli, input.versionRoot, home)) {
      const isFile = target.kind === "file";
      const name = bareName(path.posix.basename(target.src.replaceAll("\\", "/")));
      // distributionTargets has joined `src` to the version root already: it is read as it is (i1-F2).
      const declaredFile = isFile ? target.src : path.join(target.src, "SKILL.md");
      const destRel = path.relative(home, target.dest).replaceAll("\\", "/");
      const entry = indexEntry(input.index, name, ["skill", "command"]);
      const section: Section = entry.type === "command" ? "commands" : "skills";
      rows.add(
        `${section}\0crewrig\0${name}`,
        {
          section,
          name,
          origin: "crewrig",
          ...declaredOf(declaredFile, yaml),
          source: entry.source,
          mode: "default",
        },
        {
          cli,
          installed: true,
          text: `${isFile ? "command file" : "skill directory"} ${tilde(destRel)}`,
        },
      );
    }
  }
}

/** Compare by code unit, so the same entries give the same order on every platform. */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The OS names on which an entry's installed CLIs are all excluded (R4). */
function excludedPlatforms(placements: readonly Placement[]): string[] {
  const installed = placements.filter((p) => p.installed).map((p) => p.cli);
  if (installed.length === 0) return [];
  return Object.keys(PLATFORM_NAMES)
    .filter((os) => installed.every((cli) => exclusion(cli, os) !== null))
    .map((os) => PLATFORM_NAMES[os] ?? os);
}

/** Build the component model of `input`. */
export function buildModel(input: ModelInput): ComponentModel {
  const yaml = createYamlText(toYamlLib(input.yaml));
  const rows = new Rows();
  addRules(input, rows, yaml);
  addProfiles(input, rows, yaml);
  addCompiled(input, rows, yaml, "library", (cli) =>
    stagingRoot(input.libraryRoot(cli), cli, "library"),
  );
  addDistribution(input, rows, yaml);
  for (const tier of ORGANIZATION_TIERS) {
    addCompiled(input, rows, yaml, tier, (cli) => stagingRoot(input.organizationRoot, cli, tier));
    addAuthored(input, rows, yaml, tier);
  }
  addOrganizationMcp(input, rows);
  addMempalace(rows);
  addCrewrigHooks(input, rows, yaml);
  addOrganizationHooks(input, rows);
  const entries = rows.values().map((row): ListEntry => {
    const placements = [...row.placements].sort(
      (a, b) => CLIS.indexOf(a.cli) - CLIS.indexOf(b.cli),
    );
    return {
      section: row.section,
      name: row.name,
      origin: row.origin,
      ...(row.tier === undefined ? {} : { tier: row.tier }),
      ...(row.version === undefined ? {} : { version: row.version }),
      ...(row.description === undefined ? {} : { description: row.description }),
      source: row.source,
      mode: row.mode,
      ...(row.note === undefined ? {} : { note: row.note }),
      excludedOn: row.checksExclusion === true ? excludedPlatforms(placements) : [],
      placements,
    };
  });
  entries.sort(
    (a, b) =>
      SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section) ||
      byCodeUnit(a.origin, b.origin) ||
      byCodeUnit(a.name, b.name) ||
      byCodeUnit(a.source, b.source),
  );
  const notShipped = input.index.components
    .filter((c) => !c.shipped)
    .map((c) => ({ type: c.type, name: c.name, source: c.source }))
    .sort((a, b) => byCodeUnit(a.source, b.source));
  return {
    version: input.index.version,
    entries,
    notShipped,
    organizationHasComponent: entries.some((entry) => entry.origin === "organization"),
  };
}

/** The order of the sections in the file (R3). */
export const SECTION_ORDER: readonly Section[] = [
  "rules",
  "system-context",
  "profiles",
  "skills",
  "commands",
  "agents",
  "policies",
  "themes",
  "mcp-servers",
  "hooks",
];
