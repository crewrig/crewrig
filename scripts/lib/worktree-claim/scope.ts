// scope.ts — which tree a directory belongs to, its claim name, the directories a
// command judges and whether a command is the claim tool's `run` form (spec 0248
// R6, R8, R16, R43; #2566). Shared by the guard and the claim tool; standard library only (R11).

import fs from "node:fs";
import path from "node:path";

/** The claim tool of this installation: `scripts/worktree-claim.ts`, two directories above `scripts/lib/`. */
export const CLAIM_TOOL = path.resolve(import.meta.dirname, "..", "..", "worktree-claim.ts");

/** The file a tool-created worktree carries so that the guard enforces it (R6). */
export const MARKER = ".crewrig/core-paths.txt";

const SEGMENT = "/.worktrees/";
const GITDIR = /^gitdir:[ \t]*(.+?)[ \t\r]*$/m;

/** The verdict on a judged directory: outside the guard, a claim on `name` in `tree`, or a plain directory under `.worktrees/`. */
export type Verdict =
  | { readonly kind: "out" }
  | {
      readonly kind: "claim";
      readonly name: string;
      readonly tree: string | undefined;
      readonly display: string;
    }
  | { readonly kind: "plain"; readonly dir: string; readonly tree: string };

/** A leading `cd <target> &&` or `cd <target>;`, the target as written (R6). */
export interface CdForm {
  readonly target: string;
  readonly separator: "&&" | ";";
  readonly rest: string;
}

type Platform = NodeJS.Platform;

/** The id after the last `/.worktrees/` of a forward-slashed path, and the directory that names it. */
type Segment = { readonly id: string; readonly dir: string };

/** The facts of a tree, read from its files only: no git process runs (R8, R11). */
interface TreeFacts {
  readonly linked: boolean; // `.git` is a file whose gitdir sits under `<common>/worktrees/`
  readonly gitName: string; // git's name of a linked worktree: the basename of its gitdir
  readonly main: string; // the main checkout: the parent of the git common directory
  readonly marked: boolean;
}

const pathFor = (platform: Platform): path.PlatformPath =>
  platform === "win32" ? path.win32 : path.posix;

/** The path with forward slashes; a backslash is a separator on win32 only. */
const slashed = (text: string, platform: Platform): string =>
  platform === "win32" ? text.replaceAll("\\", "/") : text;

function segmentOf(forward: string): Segment | undefined {
  const at = forward.lastIndexOf(SEGMENT);
  if (at === -1) return undefined;
  const start = at + SEGMENT.length;
  const rest = forward.slice(start);
  const end = rest.indexOf("/");
  const id = end === -1 ? rest : rest.slice(0, end);
  return { id, dir: forward.slice(0, start + id.length) };
}

const isInside = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(`${parent}/`);

const isMissing = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/** The stat of a path, or `undefined` when it is missing. Any other failure is thrown, never read as absent (R8). */
function statOf(file: string): fs.Stats | undefined {
  try {
    return fs.statSync(file);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/** A `cd` target that is an existing directory; a failure to look means it is not judged. */
function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** The physical form of an absolute path, a missing tail kept as written; a non-absolute path is read as written. */
function physical(target: string, p: path.PlatformPath): string {
  if (!p.isAbsolute(target)) return target;
  let current = target;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(current);
      return tail.length === 0 ? real : p.join(real, ...tail.reverse());
    } catch (error) {
      if (!isMissing(error)) throw error;
      const parent = p.dirname(current);
      if (parent === current) return target;
      tail.push(p.basename(current));
      current = parent;
    }
  }
}

/** The nearest directory from `start` upwards that holds `.git`, a file or a directory: the tree (R6). */
function treeOf(start: string, p: path.PlatformPath): string | undefined {
  let dir = start;
  for (;;) {
    if (statOf(p.join(dir, ".git")) !== undefined) return dir;
    const parent = p.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readTree(dir: string, p: path.PlatformPath): TreeFacts {
  const none = { linked: false, gitName: "", main: "" };
  const marked = statOf(p.join(dir, MARKER))?.isFile() === true;
  const gitFile = p.join(dir, ".git");
  const target =
    statOf(gitFile)?.isFile() === true
      ? fs.readFileSync(gitFile, "utf8").match(GITDIR)?.[1]
      : undefined;
  if (target === undefined) return { ...none, marked };
  const gitdir = p.resolve(dir, target);
  if (p.basename(p.dirname(gitdir)) !== "worktrees") return { ...none, marked };
  const commondir = p.join(gitdir, "commondir");
  const common =
    statOf(commondir)?.isFile() === true
      ? p.resolve(gitdir, fs.readFileSync(commondir, "utf8").trim())
      : p.dirname(p.dirname(gitdir));
  return {
    linked: true,
    gitName: p.basename(gitdir),
    main: p.dirname(physical(common, p)),
    marked,
  };
}

/**
 * The verdict on one directory (R6, R8). The claim name comes from the physical
 * form; the literal form decides only the `.worktrees/` test and the ids that are
 * not tickets. A failure to read `.git` or the marker throws.
 */
export function judgeDirectory(dir: string, platform: Platform): Verdict {
  const p = pathFor(platform);
  const lit = segmentOf(slashed(dir, platform));
  // An empty id allows (R6); `.` and `..` are no ticket, so they are named and refused as undetermined (R8).
  if (lit !== undefined && lit.id === "") return { kind: "out" };
  if (lit !== undefined && (lit.id === "." || lit.id === "..")) {
    return { kind: "claim", name: lit.id, tree: undefined, display: `.worktrees/${lit.id}` };
  }
  const resolved = physical(dir, p);
  const seg = segmentOf(slashed(resolved, platform));
  const inside = seg !== undefined || lit !== undefined;
  const tree = p.isAbsolute(resolved) ? treeOf(resolved, p) : undefined;
  if (tree === undefined) {
    const named = seg ?? lit;
    if (named === undefined || named.id === "") return { kind: "out" };
    return { kind: "claim", name: named.id, tree: undefined, display: `.worktrees/${named.id}` };
  }
  const facts = readTree(tree, p);
  if (facts.linked) {
    if (!inside && !facts.marked) return { kind: "out" };
    const parent = p.dirname(tree);
    if (p.basename(parent) === ".worktrees" && p.dirname(parent) === facts.main) {
      const id = p.basename(tree);
      return { kind: "claim", name: id, tree, display: `.worktrees/${id}` };
    }
    const name = `@${facts.gitName}`;
    return { kind: "claim", name, tree, display: `${tree} (claim ${name})` };
  }
  if (!inside) return { kind: "out" };
  if (seg !== undefined) {
    if (seg.id === "") return { kind: "out" };
    if (isInside(slashed(tree, platform), seg.dir)) {
      return { kind: "claim", name: seg.id, tree, display: `.worktrees/${seg.id}` };
    }
  }
  return { kind: "plain", dir: resolved, tree };
}

const CD_POSIX =
  /^\s*cd[ \t]+(?:"([^"$~`\\\r\n]*)"|'([^'$~`\\\r\n]*)'|([^\s"'$~`\\;&|<>()\r\n]+))[ \t]*(&&|;)/;
const CD_WIN32 =
  /^\s*cd[ \t]+(?:"([^"$~`\r\n]*)"|'([^'$~`\r\n]*)'|([^\s"'$~`;&|<>()\r\n]+))[ \t]*(&&|;)/;

/** The literal target of a leading `cd <target> &&` or `cd <target>;` (R6): no `$`, no `~`. */
export function parseLeadingCd(command: string, platform: Platform): CdForm | undefined {
  const match = command.match(platform === "win32" ? CD_WIN32 : CD_POSIX);
  if (match === null) return undefined;
  return {
    target: match[1] ?? match[2] ?? match[3] ?? "",
    separator: match[4] === "&&" ? "&&" : ";",
    rest: command.slice(match[0].length),
  };
}

/**
 * A cd target as a path: `/c/…` reads as `C:/…` on win32, and a relative target is
 * appended to `base` as written, so a `.` or `..` stays in the literal form (R8).
 */
export function resolveCdTarget(target: string, base: string, platform: Platform): string {
  let text = target;
  if (platform === "win32") {
    const drive = text.match(/^\/([a-zA-Z])(\/.*)?$/);
    if (drive !== null) text = `${(drive[1] ?? "C").toUpperCase()}:${drive[2] ?? "/"}`;
  }
  const sep = platform === "win32" ? "\\" : "/";
  if (pathFor(platform).isAbsolute(text))
    return platform === "win32" ? text.replaceAll("/", sep) : text;
  return `${base.replace(/[\\/]+$/, "")}${sep}${text}`;
}

/** The text after a leading `cd … &&` holds no `;`, `&`, `|`, `<`, `>`, backquote, `$(` or line break (R6). */
const isSimpleChain = (text: string): boolean => !/[;&|<>`\r\n]/.test(text) && !text.includes("$(");

/**
 * The directories a command is judged in (R6): the working directory and, when it is an existing
 * directory, the literal target of a leading `cd`; outside Windows, for `cd <target> && <simple command>`,
 * the target alone.
 */
export function judgedDirectories(command: string, cwd: string, platform: Platform): string[] {
  const form = parseLeadingCd(command, platform);
  if (form === undefined) return [cwd];
  const target = resolveCdTarget(form.target, cwd, platform);
  const reachable = isDirectory(target);
  // The target replaces the working directory only when it is an existing directory (R6).
  if (reachable && platform !== "win32" && form.separator === "&&" && isSimpleChain(form.rest)) {
    return [target];
  }
  return reachable ? [cwd, target] : [cwd];
}

/** Split a command into words as a shell does for spaces and quotes (no escapes). Undefined when a quote is open. */
function tokenize(text: string): string[] | undefined {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  let quote = "";
  for (const ch of text) {
    if (quote !== "") {
      if (ch === quote) quote = "";
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
    } else if (ch === " " || ch === "\t") {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
    } else {
      word += ch;
      inWord = true;
    }
  }
  if (quote !== "") return undefined;
  if (inWord) words.push(word);
  return words;
}

/**
 * True when the command is exactly the claim tool's `run` form (R43):
 * `[cd <path> &&] node <this installation's tool | scripts/worktree-claim.ts> run
 * --agent <name> [--operation <text>] -- <argv>`, with no `--ticket`, no environment
 * prefix, and no `;`, `&`, `|`, `<`, `>`, `$`, backquote or line break outside the
 * `cd` prefix. The tool then claims and gates the tree itself.
 */
export function isClaimRun(
  command: string,
  platform: Platform,
  claimTool: string = CLAIM_TOOL,
): boolean {
  const form = parseLeadingCd(command, platform);
  const rest = form !== undefined && form.separator === "&&" ? form.rest : command;
  if (/[;&|<>$`\r\n]/.test(rest) || rest.includes("--ticket")) return false;
  if (platform !== "win32" && rest.includes("\\")) return false;
  const words = tokenize(rest);
  if (words === undefined) return false;
  const [node, tool, sub, flag, agent, ...tail] = words;
  if (node !== "node" || sub !== "run" || flag !== "--agent") return false;
  if (agent === undefined || agent === "" || agent.startsWith("-")) return false;
  const named =
    tool === "scripts/worktree-claim.ts" ||
    (tool !== undefined && slashed(tool, platform) === slashed(claimTool, platform));
  if (!named) return false;
  if (tail[0] === "--operation") return tail.length > 2 && tail[2] === "--" && tail.length > 3;
  return tail[0] === "--" && tail.length > 1;
}
