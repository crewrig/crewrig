// promote.ts — `node crewrig author promote <skill|agent|command> <name> [--dry-run] [--org-dir <path>]` (spec 0320 R1, R2,
// R15, R26): one component moves from `artifacts/community/` to `artifacts/org/` of the organization directory, as a whole,
// in one rename. Nothing is written before the move. The refusals come in the order of R26, each exit 1 naming the path:
// (1) a usage error, exit 2, before any I/O (the arguments and the name rule); (2) the organization-directory check; (3) a
// source that does not exist; (4) a symbolic link or junction on the source path or inside the component, or a realpath
// that is not the expected path inside the realpath of the organization directory, then an entry of the component that is
// neither a regular file nor a directory (a pipe, a device, a socket), or a regular file with several names (a hard link),
// each judged by lstat alone and never opened; (5) the destination exists, or a link is on its path; (6) a name collision,
// by folded name (NFC and NFD, lower case), with the destination type directory and, for the pair a skill and a command
// share (FORMAT.md, rule 6), with the other type in both tiers; (7) the six checks of R12 on that component, selected by
// its type, its tier and its name, with an error among their findings. The mapping files and the compiled outputs of other
// components are not its checks, so a promotion does not read them. After the rename, the destination is checked once more
// (see `landedAt`). Exit 0 on a move or a dry run, 1 on a refusal or a failure, 2 on a usage error. The versions check of
// (7) runs read-only git plumbing, as `author check` does; no git command changes state. Every string that comes from
// outside is escaped when it is printed.

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../../build-components/types.ts";
import { checkOrgDir } from "../org-dir.ts";
import { checkComponents, printReport } from "./check.ts";
import { linkOn, type Component, type ComponentType } from "./components.ts";
import { escapeOutput } from "./output.ts";

export interface AuthorPromoteRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: Io;
}

const USAGE =
  "usage: node crewrig author promote <skill|agent|command> <name> [--dry-run] [--org-dir <path>]";
const SOURCE_TIER = "community";
const DESTINATION_TIER = "org";
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** The names that Windows reserves for devices, with or without an extension; refused on every platform. */
const DEVICE_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
const TYPE_DIRECTORY: Readonly<Record<ComponentType, string>> = {
  skill: "skills",
  agent: "agents",
  command: "commands",
};
/** The type whose landing zone a type shares: a command and a skill of one name collide (FORMAT.md, rule 6). */
const PAIRED_TYPE: Readonly<Partial<Record<ComponentType, ComponentType>>> = {
  skill: "command",
  command: "skill",
};
const NEXT_STEPS = [
  "Next steps:",
  "  1. Run `node crewrig build`, then `node crewrig components`, which writes or refreshes CREWRIG-COMPONENTS.md.",
  "  2. Commit the move for review.",
  "  3. Run `node crewrig setup --cli <cli>` again, with <cli> one of claude, gemini, copilot or antigravity: its install record removes the sandbox placement and installs the organization one.",
];

interface PromoteArguments {
  readonly type: ComponentType;
  readonly name: string;
  readonly dryRun: boolean;
  readonly orgDir: string | undefined;
}

type PromoteParse =
  | ({ readonly ok: true } & PromoteArguments)
  | { readonly ok: false; readonly message: string };

function usageError(reason: string): PromoteParse {
  return { ok: false, message: `crewrig author promote: ${reason} ${USAGE}` };
}

/** The reason a component name is not allowed, or undefined when it is (spec 0320 R15). Checked before any path is built. */
function nameDefect(name: string): string | undefined {
  if (name.length === 0) return "it is empty.";
  if (!NAME_PATTERN.test(name)) {
    return "use A-Z, a-z, 0-9, '.', '_' and '-' only, starting with a letter or a digit.";
  }
  if (name.endsWith(".")) return "it ends with a dot.";
  if (DEVICE_NAME.test(name)) return "it is a reserved device name.";
  return undefined;
}

function isComponentType(value: string): value is ComponentType {
  return value === "skill" || value === "agent" || value === "command";
}

/** Parse the arguments that follow `author promote`; a refusal writes nothing (code 2). */
export function parsePromoteArguments(argv: readonly string[]): PromoteParse {
  const positionals: string[] = [];
  let dryRun = false;
  let orgDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--dry-run") {
      if (dryRun) return usageError("--dry-run is given twice.");
      dryRun = true;
    } else if (arg === "--org-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-")) {
        return usageError(`${arg} needs a value.`);
      }
      if (orgDir !== undefined) return usageError(`${arg} is given twice.`);
      orgDir = value;
      index += 1;
    } else if (arg.startsWith("-")) {
      return usageError("unknown option.");
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length < 2) return usageError("a type and a name are required.");
  if (positionals.length > 2) return usageError("give exactly one type and one name.");
  const type = positionals[0] ?? "";
  const name = positionals[1] ?? "";
  if (!isComponentType(type)) return usageError("the type is skill, agent or command.");
  const defect = nameDefect(name);
  if (defect !== undefined)
    return usageError(`the name ${escapeOutput(name)} is refused: ${defect}`);
  return { ok: true, type, name, dryRun, orgDir };
}

/** One component of a tier: its directory entry, the path of the component and the file the checks read. */
interface Target {
  readonly type: ComponentType;
  /** `artifacts/<tier>/<type>s`, the directory that holds the component. */
  readonly dir: string;
  /** The directory entry: the name, or `<name>.md` for a command. */
  readonly entry: string;
  /** The skill or agent directory, or the command file, relative to the organization directory. */
  readonly root: string;
  /** The file the checks read: `root` for a command, `root/SKILL.md` or `root/AGENT.md` otherwise. */
  readonly file: string;
}

function targetOf(tier: string, type: ComponentType, name: string): Target {
  const dir = `artifacts/${tier}/${TYPE_DIRECTORY[type]}`;
  const entry = type === "command" ? `${name}.md` : name;
  const root = `${dir}/${entry}`;
  const file = type === "command" ? root : `${root}/${type === "skill" ? "SKILL.md" : "AGENT.md"}`;
  return { type, dir, entry, root, file };
}

function lstatOf(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch {
    return undefined;
  }
}

function realOf(file: string): string | undefined {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return undefined;
  }
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : "unknown";
}

/**
 * Why one entry cannot be moved, from its lstat alone (spec 0320 R15 (b)): an entry that is neither a regular file nor a
 * directory (a pipe, a device, a socket) is never opened, and a regular file with several names is a hard link, which can
 * reach a file outside the organization directory. A symbolic link is left to `sourceRefusal`. `nlink` is 1 or unavailable
 * on some Windows file systems; there this finds nothing, and it never fails for that reason.
 */
function fileRefusal(rel: string, stat: fs.Stats): string | undefined {
  if (stat.isDirectory() || stat.isSymbolicLink()) return undefined;
  if (!stat.isFile()) {
    return `${rel} is neither a regular file nor a directory (a pipe, a device or a socket); it is never opened, so the component is not moved.`;
  }
  if (stat.nlink > 1) {
    return `${rel} is a regular file with ${stat.nlink} names (a hard link), which may reach a file outside the organization directory; a component is not moved with one.`;
  }
  return undefined;
}

/** The first entry beneath a skill or agent directory that `fileRefusal` refuses; directories are walked, links are not. */
function walkRefusal(orgDir: string, rel: string): string | undefined {
  let names: string[];
  try {
    names = fs.readdirSync(path.join(orgDir, rel)).sort();
  } catch (error) {
    return `${rel} cannot be read (${codeOf(error)}).`;
  }
  for (const name of names) {
    const child = `${rel}/${name}`;
    const stat = lstatOf(path.join(orgDir, child));
    if (stat === undefined || stat.isSymbolicLink()) continue;
    const found = stat.isDirectory() ? walkRefusal(orgDir, child) : fileRefusal(child, stat);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The first entry of the component that `fileRefusal` refuses, for a command file, a skill directory or an agent directory.
 * Nothing beneath a link is walked: `sourceRefusal` names a link, and it runs first. It runs after the existence check
 * (R26 (3) before (4)): a source that is not there has nothing to walk.
 */
function entryRefusal(orgDir: string, source: Target): string | undefined {
  if (linkOn(orgDir, source.root) !== undefined) return undefined;
  const root = lstatOf(path.join(orgDir, source.root));
  if (root === undefined) return undefined;
  const own = fileRefusal(source.root, root);
  if (own !== undefined || source.type === "command" || !root.isDirectory()) return own;
  return walkRefusal(orgDir, source.root);
}

/**
 * The source is missing when its entry is not in its directory, or its component is not there (spec 0320 R15 (a)): no entry,
 * a regular file where a directory is expected, a directory where a command file is expected, or no SKILL.md or AGENT.md (a
 * directory there is not one either). A special entry (a pipe, a device, a socket) is not missing: it is refused by its path
 * in `entryRefusal` (R26 (4)), and only its lstat is read here.
 */
function isMissing(orgDir: string, source: Target): boolean {
  let entries: string[];
  try {
    entries = fs.readdirSync(path.join(orgDir, source.dir));
  } catch {
    return true;
  }
  if (!entries.includes(source.entry)) return true;
  const stat = lstatOf(path.join(orgDir, source.root));
  if (stat === undefined) return true;
  if (stat.isSymbolicLink()) return false;
  if (source.type === "command") return stat.isDirectory();
  if (stat.isFile()) return true;
  if (!stat.isDirectory()) return false;
  const file = lstatOf(path.join(orgDir, source.file));
  return file === undefined || file.isDirectory();
}

/**
 * The first link inside a directory, walked with lstat and never followed (spec 0320 R15 (b)). A directory that cannot be
 * read has no link found here; `walkRefusal` refuses it by name.
 */
function firstLinkBelow(dir: string, rel: string): string | undefined {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const child = `${rel}/${entry.name}`;
    if (entry.isSymbolicLink()) return child;
    if (entry.isDirectory()) {
      const found = firstLinkBelow(path.join(dir, entry.name), child);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Why the source cannot be moved (spec 0320 R15 (b)): a link on its path or inside it, or a realpath that is not the
 * expected path. `orgDir` is the realpath of the organization directory.
 */
function sourceRefusal(orgDir: string, source: Target): string | undefined {
  const link = linkOn(orgDir, source.root);
  if (link !== undefined)
    return `${link} is a symbolic link or a junction; a component is not moved through a link.`;
  if (
    source.type !== "command" &&
    lstatOf(path.join(orgDir, source.root))?.isDirectory() === true
  ) {
    const inner = firstLinkBelow(path.join(orgDir, source.root), source.root);
    if (inner !== undefined)
      return `${inner} is a symbolic link or a junction inside the component.`;
  }
  const real = realOf(path.join(orgDir, source.root));
  if (real === undefined || !samePath(real, path.join(orgDir, source.root))) {
    return `${source.root} does not resolve to that path inside the organization directory.`;
  }
  return undefined;
}

/** Why the destination cannot be created (spec 0320 R15 (c)): it exists, or a link is on its path. */
function destinationRefusal(orgDir: string, destination: Target): string | undefined {
  const link = linkOn(orgDir, destination.root);
  if (link !== undefined)
    return `${link} is a symbolic link or a junction on the destination path.`;
  if (lstatOf(path.join(orgDir, destination.root)) !== undefined) {
    return `${destination.root} already exists; a promotion never overwrites or merges.`;
  }
  return undefined;
}

/** The folded forms of a name, NFC and NFD, each lower-cased; two names collide when they share one. */
function foldedForms(name: string): string[] {
  return [name.normalize("NFC").toLowerCase(), name.normalize("NFD").toLowerCase()];
}

/** Why the name is taken in the destination (spec 0320 R15 (a), FORMAT.md rule 6), or undefined when it is free. */
function nameRefusal(orgDir: string, type: ComponentType, name: string): string | undefined {
  const dirs: { readonly dir: string; readonly holdsCommands: boolean }[] = [
    {
      dir: `artifacts/${DESTINATION_TIER}/${TYPE_DIRECTORY[type]}`,
      holdsCommands: type === "command",
    },
  ];
  const paired = PAIRED_TYPE[type];
  if (paired !== undefined) {
    const holdsCommands = paired === "command";
    dirs.push({ dir: `artifacts/${DESTINATION_TIER}/${TYPE_DIRECTORY[paired]}`, holdsCommands });
    dirs.push({ dir: `artifacts/${SOURCE_TIER}/${TYPE_DIRECTORY[paired]}`, holdsCommands });
  }
  const wanted = foldedForms(name);
  for (const { dir, holdsCommands } of dirs) {
    const link = linkOn(orgDir, dir);
    if (link !== undefined)
      return `${link} is a symbolic link or a junction; its names cannot be compared.`;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(orgDir, dir), { withFileTypes: true });
    } catch (error) {
      if (codeOf(error) === "ENOENT") continue;
      return `${dir} cannot be read (${codeOf(error)}).`;
    }
    for (const entry of entries) {
      const stem =
        holdsCommands && entry.name.endsWith(".md")
          ? entry.name.slice(0, -".md".length)
          : entry.name;
      if (foldedForms(stem).some((form) => wanted.includes(form))) {
        return `${dir}/${entry.name} collides with the name ${name} (compared case-folded and normalized).`;
      }
    }
  }
  return undefined;
}

/**
 * Checks the source chain, its realpath, the entries and the absent destination again, in the order of R26, just before the
 * move. This narrows the window between the checks and the rename; it does not close it, since nothing locks the
 * organization directory.
 */
function relisted(
  orgDir: string,
  source: Target,
  destination: Target,
  realBefore: string,
): string | undefined {
  const sourceProblem = sourceRefusal(orgDir, source);
  if (sourceProblem !== undefined) return sourceProblem;
  const entryProblem = entryRefusal(orgDir, source);
  if (entryProblem !== undefined) return entryProblem;
  const realNow = realOf(path.join(orgDir, source.root));
  if (realNow !== realBefore) return `${source.root} changed before the move.`;
  return destinationRefusal(orgDir, destination);
}

/**
 * Whether the moved component is at its expected path: a real entry (not a link) whose realpath is that path inside the
 * realpath of the organization directory (`orgDir` is that realpath).
 */
function landedAt(orgDir: string, destination: Target): boolean {
  const at = path.join(orgDir, destination.root);
  const stat = lstatOf(at);
  if (stat === undefined || stat.isSymbolicLink()) return false;
  const real = realOf(at);
  return real !== undefined && samePath(real, at);
}

async function promote(
  request: AuthorPromoteRequest,
  args: PromoteArguments,
  orgDir: string,
): Promise<0 | 1> {
  const io = request.io;
  const refuse = (reason: string): 1 => {
    io.err(escapeOutput(`crewrig author promote: ${reason}`));
    return 1;
  };
  const source = targetOf(SOURCE_TIER, args.type, args.name);
  const destination = targetOf(DESTINATION_TIER, args.type, args.name);
  const move = `${source.root} to ${destination.root}`;

  if (isMissing(orgDir, source))
    return refuse(`${source.root} does not exist. Nothing was written.`);
  const sourceProblem = sourceRefusal(orgDir, source);
  if (sourceProblem !== undefined) return refuse(`${sourceProblem} Nothing was written.`);
  const entryProblem = entryRefusal(orgDir, source);
  if (entryProblem !== undefined) return refuse(`${entryProblem} Nothing was written.`);
  const realBefore = realOf(path.join(orgDir, source.root)) ?? "";
  const destinationProblem = destinationRefusal(orgDir, destination);
  if (destinationProblem !== undefined) return refuse(`${destinationProblem} Nothing was written.`);
  const clash = nameRefusal(orgDir, args.type, args.name);
  if (clash !== undefined) return refuse(`${clash} Nothing was written.`);

  const component: Component = {
    type: args.type,
    tier: SOURCE_TIER,
    name: args.name,
    root: source.root,
    file: source.file,
  };
  const report = await checkComponents(
    request,
    orgDir,
    {
      components: [component],
      outputs: {
        tiers: [SOURCE_TIER],
        wants: (type, name) => type === args.type && name === args.name,
      },
      mappings: false,
    },
    { strict: false, base: undefined },
  );
  const status = printReport(io, false, false, report);
  if (status !== 0) {
    return refuse(
      `${source.root} is not promoted: the checks of author check report errors. Nothing was written.`,
    );
  }

  if (args.dryRun) {
    io.out(escapeOutput(`Dry run: would move ${move}; nothing was written.`));
    for (const line of NEXT_STEPS) io.out(line);
    return 0;
  }

  const late = relisted(orgDir, source, destination, realBefore);
  if (late !== undefined) return refuse(`${late} Nothing was written.`);
  const created: string[] = [];
  try {
    for (const dir of [`artifacts/${DESTINATION_TIER}`, destination.dir]) {
      if (lstatOf(path.join(orgDir, dir)) === undefined) {
        fs.mkdirSync(path.join(orgDir, dir));
        created.push(dir);
      }
    }
    fs.renameSync(path.join(orgDir, source.root), path.join(orgDir, destination.root));
  } catch (error) {
    for (const dir of created.reverse()) {
      try {
        fs.rmdirSync(path.join(orgDir, dir));
      } catch {
        // Not empty or already gone: this run keeps it.
      }
    }
    return refuse(`the move of ${move} failed (${codeOf(error)}); nothing was moved.`);
  }
  // The rename is the last write. A path swapped for a link after the second look and before the rename is not prevented:
  // nothing locks the organization directory, and that window is accepted (spec 0320 R15 (c)). This check reports the result
  // of such a swap; it does not undo the move.
  if (!landedAt(orgDir, destination)) {
    return refuse(
      `${source.root} was moved to ${destination.root}, but its new location resolves elsewhere; the move is not undone.`,
    );
  }

  io.out(escapeOutput(`Promoted ${args.type} ${args.name}: ${source.root} -> ${destination.root}`));
  for (const line of NEXT_STEPS) io.out(line);
  return 0;
}

/**
 * `node crewrig author promote` (spec 0320 R15): the arguments are parsed first (code 2, nothing written), then the
 * organization directory is checked (0315 R4, code 1), then the refusals run in their order and the move is made. An
 * unexpected failure is one escaped line and code 1, never a launcher code.
 */
export async function runAuthorPromote(request: AuthorPromoteRequest): Promise<0 | 1 | 2> {
  const parsed = parsePromoteArguments(request.argv);
  if (!parsed.ok) {
    request.io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "author promote", parsed.orgDir);
  if (!org.ok) {
    request.io.err(escapeOutput(org.message));
    return 1;
  }
  try {
    return await promote(request, parsed, fs.realpathSync.native(org.dir));
  } catch (error) {
    request.io.err(
      `crewrig author promote: ${escapeOutput(error instanceof Error ? error.message : String(error))}`,
    );
    return 1;
  }
}
