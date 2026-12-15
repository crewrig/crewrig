// home-link-guard.ts — placements and configuration writes under a symbolic link (issues #2341, #2347). A CLI home, or
// one of its skills, agents, rules or instructions directories, may be a link to a directory elsewhere (a personal
// configuration repository on a maintainer's machine). A placement written through it lands in that target, and the
// install record cannot remove it later (`guardedPath` refuses a symlinked parent). So a component placement under a
// link is skipped: the link and its resolved target are named once per run on standard error, the manual route is
// printed, and no skill, agent, command, hook, policy, rule, instruction or context file is staged, created or
// recorded there. A JSON configuration write asks `skipLinkedConfig` about the folder of its file before its first
// side effect: when a link stands there, the write is not made, the same warning is named once per run, and the file
// is listed on standard output (`Skipped:`); the caller sets the status (setup skips with exit 0, an explicit manage
// request exits 1). A configuration file that is itself a link is not covered: setup replaces it and manage writes
// through it. A file directly in HOME, and HOME itself, is never covered. HOME itself may be a link and is accepted
// (`guardedPath`, install-record-remove.ts).
// The check is an lstat walk made before the write, not atomic with it: it guards against a link that already stands,
// not against one created or swapped in between, so it is not a race-proof boundary.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { Io } from "./context.ts";

/** A symbolic link on the way from HOME to a directory setup places into, with what it resolves to. */
export interface HomeLink {
  readonly link: string;
  /** The real path of the target, or, for a dangling link, the path the link names. */
  readonly target: string;
}

function targetOf(link: string): string {
  try {
    return fs.realpathSync(link);
  } catch {
    try {
      return path.resolve(path.dirname(link), fs.readlinkSync(link));
    } catch {
      return "an unreadable target";
    }
  }
}

/**
 * The first symbolic link on the way from `home` down to `dir`, or `undefined`. `home` itself is not walked, so a
 * linked HOME is accepted; every segment below it is lstat'ed, so a link in the middle of the path (`.gemini/config`
 * under a `.gemini/config/skills` placement) is found too. A segment that does not exist ends the walk: nothing below
 * it can be a link. `dir` outside `home`, or `home` itself, is never a home placement.
 */
export function homeLinkOf(home: string, dir: string): HomeLink | undefined {
  const rel = path.relative(home, dir);
  if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return undefined;
  }
  let current = home;
  for (const segment of rel.split(path.sep)) {
    current = path.join(current, segment);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch {
      return undefined;
    }
    if (stat.isSymbolicLink()) return { link: current, target: targetOf(current) };
    if (!stat.isDirectory()) return undefined;
  }
  return undefined;
}

/** The keys already reported, per output channel: a link is named once per run, a file listed once per run. */
const named = new WeakMap<LinkIo, Set<string>>();
const listed = new WeakMap<LinkIo, Set<string>>();

/** Whether `key` is new on the channel of `io` for `table`; the first call for a key returns true, later ones false. */
function firstTime(table: WeakMap<LinkIo, Set<string>>, io: LinkIo, key: string): boolean {
  let seen = table.get(io);
  if (seen === undefined) {
    seen = new Set<string>();
    table.set(io, seen);
  }
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

/** The two channels a link and its skipped files are reported on; a context that carries only these is enough. */
type LinkIo = Pick<Io, "out" | "err">;

/** Name `found` on the channel of `io`, once per run: the link, its resolved target and the manual route. */
function nameLink(io: LinkIo, found: HomeLink): void {
  if (!firstTime(named, io, found.link)) return;
  io.err(
    `  WARNING: ${escapeControl(found.link)} is a symbolic link to ${escapeControl(found.target)}; ` +
      "no component is placed and no configuration file (settings, MCP, hooks, statusline, backups)" +
      " is written under it in this run.",
  );
  io.err(
    "           To install there, replace the link with a real directory and run again," +
      " or place the files by hand.",
  );
}

/**
 * Whether the component placements into `dir` are skipped because a link stands on the way from HOME (issue #2341).
 * When one does, the link and its resolved target are named once per run, with the manual route, and the caller
 * places nothing under `dir`. Every component placement site asks this before it stages, creates, removes or records
 * anything there. The check is advisory: an lstat walk, not atomic with the later write, so a link created or swapped
 * in between is not seen.
 */
export function skipLinkedDir(
  ctx: { readonly home: string; readonly io: LinkIo },
  dir: string,
): boolean {
  const found = homeLinkOf(ctx.home, dir);
  if (found === undefined) return false;
  nameLink(ctx.io, found);
  return true;
}

/**
 * Whether a configuration write of `files` is skipped because a link stands on the way from HOME to the folder of one
 * of them (issue #2347). Only each file's folder is walked: a file that is itself a link is not covered, and a file
 * directly in HOME is never covered. Every link found is named once per run, as `skipLinkedDir` names it, and each
 * skipped file is listed once per run on standard output (`Skipped:`). The caller makes none of the writes when this
 * returns true, and does so before its first side effect.
 */
export function skipLinkedConfig(
  ctx: { readonly home: string; readonly io: LinkIo },
  ...files: string[]
): boolean {
  let skipped = false;
  for (const file of files) {
    const found = homeLinkOf(ctx.home, path.dirname(file));
    if (found === undefined) continue;
    nameLink(ctx.io, found);
    if (firstTime(listed, ctx.io, file))
      ctx.io.out(`  Skipped: ${escapeControl(file)} (symbolic link on its path)`);
    skipped = true;
  }
  return skipped;
}
