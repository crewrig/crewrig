// home-link-guard.ts — placements under a symbolic link (issue #2341). A CLI home, or one of its skills, agents or
// rules directories, may be a link to a directory elsewhere (a personal configuration repository on a maintainer's
// machine). A placement written through it lands in that target, and the install record cannot remove it later
// (`guardedPath` refuses a symlinked parent). So a placement under a link is skipped: the link and its resolved target
// are named once per run on standard error, the manual route is printed, and nothing is staged, created or recorded
// there. HOME itself may be a link and is accepted (`guardedPath`, install-record-remove.ts).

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

/** The links already named, per output channel: one warning per link and run, whatever the number of placements. */
const named = new WeakMap<Io, Set<string>>();

/**
 * Whether the placements into `dir` are skipped because a link stands on the way from HOME (issue #2341). When one
 * does, the link and its resolved target are named once per run, with the manual route, and the caller places nothing
 * under `dir`. Every placement site asks this before it stages, creates, removes or records anything there.
 */
export function skipLinkedDir(
  ctx: { readonly home: string; readonly io: Io },
  dir: string,
): boolean {
  const found = homeLinkOf(ctx.home, dir);
  if (found === undefined) return false;
  let seen = named.get(ctx.io);
  if (seen === undefined) {
    seen = new Set<string>();
    named.set(ctx.io, seen);
  }
  if (!seen.has(found.link)) {
    seen.add(found.link);
    ctx.io.err(
      `  WARNING: ${escapeControl(found.link)} is a symbolic link to ${escapeControl(found.target)}; ` +
        "nothing is placed under it in this run.",
    );
    ctx.io.err(
      "           To install there, replace the link with a real directory and run again," +
        " or copy the built files into it by hand.",
    );
  }
  return true;
}
