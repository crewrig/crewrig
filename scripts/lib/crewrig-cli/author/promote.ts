// promote.ts — `node crewrig author promote <skill|agent|command> <name> [--dry-run] [--org-dir <path>]` (spec 0320 R1, R2,
// R15): one component moves from `artifacts/community/` to `artifacts/org/` of the organization directory, as a whole, in
// one rename. The refusals come first, in this order, and nothing is written before the move: (1) the source does not
// exist; (2) a symbolic link or junction on the source path or inside the component, or a realpath that is not the
// expected path inside the realpath of the organization directory; (3) the destination exists, or a link on its path;
// (4) a name collision, by folded name (NFC and NFD, lower case), with the destination type directory and, for the pair
// a skill and a command share (FORMAT.md, rule 6), with the other type in both tiers; (5) the checks of `author check`,
// run on the component where it is, with an error among their findings. Exit 0 on a move or a dry run, 1 on a refusal or
// a failure, 2 on a usage error (no I/O). The versions check of (5) runs read-only git plumbing, as `author check` does;
// no git command changes state. Every string that comes from outside is escaped when it is printed (output.ts).

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../../build-components/types.ts";
import { checkOrgDir } from "../org-dir.ts";
import { runAuthorCheck } from "./check.ts";
import { linkOn, type ComponentType } from "./components.ts";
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
const MAX_NAME_LENGTH = 128;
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
  "  1. Run `node crewrig build`.",
  "  2. Commit the move for review.",
  "  3. Run `node crewrig setup` again: its install record removes the sandbox placement and installs the organization one.",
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
  if (name.length > MAX_NAME_LENGTH) return `it is longer than ${MAX_NAME_LENGTH} characters.`;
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

/** The source is missing when its entry is not in its directory, or its component is not there (spec 0320 R15 (a)). */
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
  if (source.type === "command") return !stat.isFile();
  if (!stat.isDirectory()) return true;
  const file = lstatOf(path.join(orgDir, source.file));
  return file === undefined || !(file.isFile() || file.isSymbolicLink());
}

/** The first link inside a directory, walked with lstat and never followed (spec 0320 R15 (b)). */
function firstLinkBelow(dir: string, rel: string): string | undefined {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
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
  if (source.type !== "command") {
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
  const dirs = [`artifacts/${DESTINATION_TIER}/${TYPE_DIRECTORY[type]}`];
  const paired = PAIRED_TYPE[type];
  if (paired !== undefined) {
    dirs.push(`artifacts/${DESTINATION_TIER}/${TYPE_DIRECTORY[paired]}`);
    dirs.push(`artifacts/${SOURCE_TIER}/${TYPE_DIRECTORY[paired]}`);
  }
  const wanted = foldedForms(name);
  for (const dir of dirs) {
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
      const stem = entry.name.endsWith(".md") ? entry.name.slice(0, -".md".length) : entry.name;
      if (foldedForms(stem).some((form) => wanted.includes(form))) {
        return `${dir}/${entry.name} collides with the name ${name} (compared case-folded and normalized).`;
      }
    }
  }
  return undefined;
}

/**
 * Checks the source chain, its realpath and the absent destination again, just before the move. This narrows the window
 * between the checks and the rename; it does not close it, since nothing locks the organization directory.
 */
function relisted(
  orgDir: string,
  source: Target,
  destination: Target,
  realBefore: string,
): string | undefined {
  const sourceProblem = sourceRefusal(orgDir, source);
  if (sourceProblem !== undefined) return sourceProblem;
  const realNow = realOf(path.join(orgDir, source.root));
  if (realNow !== realBefore) return `${source.root} changed before the move.`;
  return destinationRefusal(orgDir, destination);
}

/** A stand-in for the terminal that records what a command writes, so that the text can be replayed in order. */
function recording(): { readonly io: Io; replay(to: Io): void } {
  const calls: Array<readonly [keyof Io, string]> = [];
  return {
    io: {
      out: (line) => {
        calls.push(["out", line]);
      },
      err: (line) => {
        calls.push(["err", line]);
      },
      errRaw: (text) => {
        calls.push(["errRaw", text]);
      },
    },
    replay(to) {
      for (const [method, text] of calls) to[method](text);
    },
  };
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
  const realBefore = realOf(path.join(orgDir, source.root)) ?? "";
  const destinationProblem = destinationRefusal(orgDir, destination);
  if (destinationProblem !== undefined) return refuse(`${destinationProblem} Nothing was written.`);
  const clash = nameRefusal(orgDir, args.type, args.name);
  if (clash !== undefined) return refuse(`${clash} Nothing was written.`);

  const recorded = recording();
  const status = await runAuthorCheck({
    argv: [args.name, "--org-dir", orgDir],
    cwd: request.cwd,
    versionRoot: request.versionRoot,
    io: recorded.io,
  });
  recorded.replay(io);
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
