// components.ts — the components of the organization directory that `author check` reads (spec 0320 R11, R12). A skill is
// `artifacts/<tier>/skills/<name>/SKILL.md`, an agent `artifacts/<tier>/agents/<name>/AGENT.md` and a command
// `artifacts/<tier>/commands/<name>.md`, for the tiers of ORGANIZATION_TIERS. No path is followed through a symbolic
// link or a junction: every segment is `lstat`ed, and a link is a finding, never read. Every entry of a skill is `lstat`ed
// too: an entry that is not a regular file (a pipe, a socket, a device) is a finding and is never opened, as a read would
// block on it; a file over 1 MiB is a finding, never read. More than MAX_COMPONENTS components is a finding. Discovery
// reads directory entries and link tests only; no component file is read here.

import fs from "node:fs";
import path from "node:path";

import { ORGANIZATION_TIERS } from "../../setup/org-roots.ts";
import type { Finding } from "./output.ts";

/** The bound of one file read: a larger file is a `too-large` finding (spec 0320 R11). */
export const MAX_FILE_BYTES = 1024 * 1024;
/** The bound of the components of one run: more is a `too-many` finding (spec 0320 R11). */
export const MAX_COMPONENTS = 5000;

export type ComponentType = "skill" | "agent" | "command";

export interface Component {
  readonly type: ComponentType;
  /** The tier, `org` or `community`. */
  readonly tier: string;
  /** The directory name of a skill or an agent, the file name without `.md` of a command. */
  readonly name: string;
  /** The skill or agent directory, or the command file, relative to the organization directory. */
  readonly root: string;
  /** The file the checks read: `SKILL.md`, `AGENT.md` or the command file, relative to the organization directory. */
  readonly file: string;
}

export interface Listing {
  /** Every candidate of the tiers: a link named like a component is a candidate, so that the check reports it. */
  readonly candidates: Component[];
  /** A link on the way to a directory of a tier; that directory is then not listed. */
  readonly findings: Finding[];
}

const DIRECTORY: Readonly<Record<ComponentType, string>> = {
  skill: "skills",
  agent: "agents",
  command: "commands",
};

function lstatOf(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch {
    return undefined;
  }
}

/** The finding of a link that the check does not follow. */
export function symlinkFinding(file: string): Finding {
  return {
    severity: "error",
    file,
    rule: "symlink",
    message:
      "is a symbolic link or a junction; author check does not follow a link, so nothing beneath it is read",
  };
}

/** The first prefix of `rel`, from the organization directory down, that is a symbolic link or a junction. */
export function linkOn(orgDir: string, rel: string): string | undefined {
  const segments = rel.split("/");
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const prefix = segments.slice(0, depth).join("/");
    if (lstatOf(path.join(orgDir, prefix))?.isSymbolicLink() === true) return prefix;
  }
  return undefined;
}

/** The finding of an entry that is not a regular file (a pipe, a socket, a device, a directory where a file is read). */
function notRegularFinding(file: string): Finding {
  return {
    severity: "error",
    file,
    rule: "not-regular",
    message: "is not a regular file; author check does not open it, so nothing is read from it",
  };
}

/**
 * The findings of one entry from its lstat: none for a regular file of the bound. An entry that is not a regular file is
 * a finding and is never opened; a file over the bound is a finding. An entry that cannot be stat-ed is not read here.
 */
function entryFindings(rel: string, stat: fs.Stats | undefined): Finding[] {
  if (stat === undefined) return [];
  if (!stat.isFile()) return [notRegularFinding(rel)];
  if (stat.size <= MAX_FILE_BYTES) return [];
  return [
    {
      severity: "error",
      file: rel,
      rule: "too-large",
      message: "is larger than 1 MiB; author check does not read a file that large",
    },
  ];
}

/**
 * The findings that keep one file from being read: a link on its path, an entry that is not a regular file, or a size
 * over the bound. The entry is judged by lstat alone; nothing is opened here.
 */
export function fileFindings(orgDir: string, rel: string): Finding[] {
  const link = linkOn(orgDir, rel);
  if (link !== undefined) return [symlinkFinding(link)];
  return entryFindings(rel, lstatOf(path.join(orgDir, rel)));
}

/**
 * The findings that keep a component from being read: a link at its path or on the way to it, a link or an entry that is
 * not a regular file inside a skill, a file over the bound. An empty list means each file of the component may be read.
 * Every entry of a skill is lstat-ed, so that a pipe or a socket is never opened (a read would block on it).
 */
export function componentFindings(orgDir: string, component: Component): Finding[] {
  const link = linkOn(orgDir, component.root);
  if (link !== undefined) return [symlinkFinding(link)];
  if (component.type !== "skill") return fileFindings(orgDir, component.file);
  const out: Finding[] = fileFindings(orgDir, component.file);
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(orgDir, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      const stat = lstatOf(path.join(orgDir, child));
      if (stat?.isSymbolicLink() === true) out.push(symlinkFinding(child));
      else if (stat?.isDirectory() === true) walk(child);
      else out.push(...entryFindings(child, stat));
    }
  };
  walk(component.root);
  return out;
}

/** The candidate that the directory entry `entry` of `dir` is, or undefined when it is not a component. */
function candidateOf(
  orgDir: string,
  tier: string,
  type: ComponentType,
  dir: string,
  entry: fs.Dirent,
): Component | undefined {
  const root = `${dir}/${entry.name}`;
  if (type === "command") {
    if (!entry.name.endsWith(".md") || entry.isDirectory()) return undefined;
    return { type, tier, name: entry.name.slice(0, -".md".length), root, file: root };
  }
  if (!entry.isDirectory() && !entry.isSymbolicLink()) return undefined;
  const file = `${root}/${type === "skill" ? "SKILL.md" : "AGENT.md"}`;
  if (!entry.isSymbolicLink() && lstatOf(path.join(orgDir, file)) === undefined) return undefined;
  return { type, tier, name: entry.name, root, file };
}

/** The entries of `dir` under the organization directory, sorted by name; none when `dir` is not a directory. */
function entriesOf(orgDir: string, dir: string): fs.Dirent[] {
  try {
    return fs
      .readdirSync(path.join(orgDir, dir), { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  } catch {
    return [];
  }
}

/**
 * Whether `rel` lies beneath a component location of a tier (`artifacts/<tier>/skills/`, `.../agents/` or `.../commands/`):
 * a name there may be a component source, so the version check cannot skip it as it skips other names (versions.ts).
 */
export function underComponentLocation(rel: string): boolean {
  const segments = rel.split("/");
  return (
    segments.length >= 4 &&
    segments[0] === "artifacts" &&
    ORGANIZATION_TIERS.includes(segments[1] ?? "") &&
    Object.values(DIRECTORY).includes(segments[2] ?? "")
  );
}

/** Every candidate component of the tiers of the organization directory, from directory entries and link tests. */
export function listComponents(orgDir: string): Listing {
  const candidates: Component[] = [];
  const findings: Finding[] = [];
  for (const tier of ORGANIZATION_TIERS) {
    for (const type of ["skill", "agent", "command"] as const) {
      const dir = `artifacts/${tier}/${DIRECTORY[type]}`;
      const link = linkOn(orgDir, dir);
      if (link !== undefined) {
        findings.push(symlinkFinding(link));
        continue;
      }
      for (const entry of entriesOf(orgDir, dir)) {
        const found = candidateOf(orgDir, tier, type, dir, entry);
        if (found !== undefined) candidates.push(found);
      }
    }
  }
  return { candidates, findings };
}
