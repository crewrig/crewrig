// org-roots.ts — where a two-root setup reads each file (spec 0315 R6, R12, R16). A setup run started from an
// organization directory reads the framework (rules, catalogs of the CLI, templates, hook scripts) from the
// pinned version root, `ctx.repoDir`, and every organization overlay from `ctx.org.dir`. The overlays are the
// rows of OVERLAY_CLASSES, the one table that `sourceRoot`, `overlayPath` and `overlayTiersOf` derive from. The
// organization components are the overlay tiers `community` and `org`, compiled into `ctx.org.staging` before the
// run (R18). Without
// `org` every path resolves under `ctx.repoDir`, as in a checkout.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { SetupCtx } from "./context.ts";

/**
 * One class of organization overlay (spec 0315 R16). A relative path belongs to the class when it is one of
 * `entries` or lies beneath one, or when `pattern` matches it. `refuseEscapingLinks` says whether a path of the
 * class is refused when it passes through a link that resolves outside the organization directory.
 */
export interface OverlayClass {
  readonly name: string;
  readonly entries?: readonly string[];
  readonly pattern?: RegExp;
  readonly refuseEscapingLinks: boolean;
}

/**
 * The `config/` entries that belong to the organization: its identity, its tools and its choice catalogs. A link out
 * of one of them is refused like the other classes' (spec 0315 delta-06 R32). The row of OVERLAY_CLASSES holds this
 * list, and the preflight reads it from here, so no second list exists.
 */
export const ORGANIZATION_OWNED_ENTRIES: readonly string[] = [
  "config/ORGANIZATION.md",
  "config/TOOLS.md",
  "config/SOUL.md",
  "config/PROFILE.md",
  "config/teams",
  "config/expertise",
  "config/level",
];

/**
 * The overlay classes of spec 0315 R16, tested in order. A test adds a row to model a new overlay, and no other
 * code changes: every reader takes its root from this table.
 */
export const OVERLAY_CLASSES: OverlayClass[] = [
  {
    name: "organization-owned",
    entries: ORGANIZATION_OWNED_ENTRIES,
    refuseEscapingLinks: true,
  },
  {
    // `<name>.org.<extension>` at the root or in model-mappings/: AGENTS.org.md, mcp-servers.org.json,
    // model-prices.org.json and model-mappings/<target>.org.yml.
    name: "overlay file",
    pattern: /^(?:model-mappings\/)?[^/]+\.org\.[^/]+$/,
    refuseEscapingLinks: true,
  },
  {
    name: "tier directory",
    entries: ["artifacts/community", "artifacts/org"],
    refuseEscapingLinks: true,
  },
  {
    name: "organization extensions",
    entries: ["extensions/org"],
    refuseEscapingLinks: true,
  },
];

/** The overlay class of a source path, relative to a root; undefined when the path is no overlay. */
export function overlayClassOf(rel: string): OverlayClass | undefined {
  const posix = rel.replaceAll("\\", "/");
  return OVERLAY_CLASSES.find(
    (cls) =>
      (cls.entries ?? []).some((entry) => posix === entry || posix.startsWith(`${entry}/`)) ||
      (cls.pattern?.test(posix) ?? false),
  );
}

/**
 * A path of the organization directory that passes through a link resolving outside it, or a link that loops or cannot
 * be judged (spec 0315 R16). The path is organization-supplied, so the message carries it with control characters
 * escaped.
 */
export class OverlayLinkError extends Error {
  readonly file: string;

  constructor(file: string) {
    super(
      `${escapeControl(file)} is a link that resolves outside the organization directory; nothing is read through it.`,
    );
    this.name = "OverlayLinkError";
    this.file = file;
  }
}

/** The most links one resolution follows before the path is taken for a loop, which is refused. */
const MAX_LINK_HOPS = 40;

/** Raised when a resolution follows more than MAX_LINK_HOPS links. */
class LinkLoopError extends Error {}

/**
 * Raised when a link cannot be judged: an error other than not-found stops its resolution, and the path is refused
 * (fail closed, spec 0315 R16).
 */
class UnjudgeableLinkError extends Error {}

/**
 * The `lstat` of `p`, or undefined when nothing is there: ENOENT, or ENOTDIR below a file. Any other error (a path too
 * long for the platform, an unreadable directory) throws UnjudgeableLinkError, so the entry is never taken for a plain
 * directory.
 */
function lstatOrUndefined(p: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw new UnjudgeableLinkError(p);
  }
}

/**
 * The place `raw` names when it is read from the physical directory `base`. Each link on the way is followed by hand,
 * a link whose target does not exist yet included. A segment that does not exist is appended as it is: nothing can
 * exist below it, so its place is known. An absolute `raw` starts at its root and ignores `base`. An error other than
 * not-found on the way (a segment that cannot be statted, a link that cannot be read) throws UnjudgeableLinkError.
 */
function locate(base: string, raw: string, hops: { left: number }): string {
  const root = path.parse(raw).root;
  let out = root === "" ? base : root;
  // A backslash is a file-name byte on POSIX, as the kernel reads it, and a separator only on win32.
  const separators = path.sep === "\\" ? /[\\/]+/ : /\/+/;
  for (const segment of raw.slice(root.length).split(separators)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      out = path.dirname(out);
      continue;
    }
    const next = path.join(out, segment);
    if (lstatOrUndefined(next)?.isSymbolicLink() !== true) {
      out = next;
      continue;
    }
    hops.left -= 1;
    if (hops.left < 0) throw new LinkLoopError(next);
    let linked: string;
    try {
      linked = fs.readlinkSync(next);
    } catch {
      throw new UnjudgeableLinkError(next);
    }
    out = locate(out, linked, hops);
  }
  return out;
}

/**
 * The physical place the absolute path `link` names: its realpath when the whole chain resolves, else the place that
 * `locate` finds from the physical directory of `link`, following a dangling link through its existing directories.
 * That fallback runs only for not-found (ENOENT, ENOTDIR). Throws LinkLoopError on ELOOP and UnjudgeableLinkError on
 * any other error. The directory is resolved strictly: through a link, a spelled directory's `..` can name another
 * place than the kernel's, so a fallback to the spelled path could accept an escape.
 */
function linkTarget(link: string): string {
  try {
    return fs.realpathSync.native(link);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ELOOP") throw new LinkLoopError(link);
    if (code !== "ENOENT" && code !== "ENOTDIR") throw new UnjudgeableLinkError(link);
  }
  let dir: string;
  try {
    dir = fs.realpathSync.native(path.dirname(link));
  } catch {
    throw new UnjudgeableLinkError(link);
  }
  return locate(dir, path.basename(link), { left: MAX_LINK_HOPS });
}

/**
 * Refuse `rel` (a path of the organization directory `orgDir`) when it is, or passes through, a symbolic link or a
 * Windows junction that resolves outside `orgDir`, or a link that loops (spec 0315 R16). Every segment is `lstat`ed,
 * so a link in the middle counts as much as the last segment; each link is judged by the physical place it names,
 * dangling or not, and on win32 without case. A path that does not exist is not refused: it is the absent case of R17.
 * Fail closed: an error other than not-found while a segment or a link is judged refuses the path, as a loop does.
 * The segments are those of the path the reader opens (`overlayPath` joins it the same way), so a backslash is a
 * separator only where `path.sep` is one: a POSIX file name may hold one. A `rel` that leaves `orgDir` is refused.
 */
export function refuseEscapingLink(
  orgDir: string,
  rel: string,
  caseInsensitive: boolean = process.platform === "win32",
): void {
  const fold = (p: string): string => (caseInsensitive ? p.toLowerCase() : p);
  const org = path.resolve(orgDir);
  const root = fold(fs.existsSync(org) ? fs.realpathSync.native(org) : org);
  // path.join removes every `..` it can, so a leading `..` (or an absolute result) is exactly a path that leaves `org`.
  const lexical = path.relative(org, path.join(org, rel));
  if (path.isAbsolute(lexical) || lexical.split(path.sep)[0] === "..")
    throw new OverlayLinkError(rel);
  let current = org;
  for (const segment of lexical.split(path.sep)) {
    if (segment === "") continue;
    current = path.join(current, segment);
    let target: string;
    try {
      const stat = lstatOrUndefined(current);
      if (stat === undefined) return;
      if (!stat.isSymbolicLink()) continue;
      target = linkTarget(current);
    } catch (error) {
      if (error instanceof LinkLoopError || error instanceof UnjudgeableLinkError)
        throw new OverlayLinkError(rel);
      throw error;
    }
    const relative = path.relative(root, fold(target));
    const inside =
      relative === "" || (relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative));
    if (!inside) throw new OverlayLinkError(rel);
  }
}

/** The personal identity and profile files, which a two-root run may find absent (spec 0315 R6). */
export function isPersonalFile(rel: string): boolean {
  const posix = rel.replaceAll("\\", "/");
  return posix === "config/SOUL.md" || posix === "config/PROFILE.md";
}

/** The physical spelling of an existing path: a Windows 8.3 short name and a letter case resolve to one form. */
export function physicalPath(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/** The path functions the classification needs; the platform's `path` by default. */
export type PathLib = Pick<
  typeof path,
  "isAbsolute" | "join" | "dirname" | "basename" | "relative" | "sep"
>;

/**
 * Whether `p` is a file of another version of the framework in the cache (spec 0315 R6): under
 * `<home>/.crewrig/versions/` but outside `repoDir`, the running version root. Such a file may still exist after
 * an update moved the pin, so a hook registered at it is not this run's hook. Both sides are compared in their
 * physical form (a Windows short name and a long name of one directory are the same version) and, on win32, case
 * does not count; `lib` and `physical` are injectable so the win32 forms are testable on any platform.
 */
export function isOtherCachedVersionPath(
  p: string,
  home: string,
  repoDir: string,
  lib: PathLib = path,
  physical: (dir: string) => string = physicalPath,
): boolean {
  const file = lib.join(physical(lib.dirname(p)), lib.basename(p));
  const inside = (dir: string): boolean => {
    const rel = lib.relative(physical(dir), file);
    return rel !== "" && rel.split(lib.sep)[0] !== ".." && !lib.isAbsolute(rel);
  };
  return inside(lib.join(home, ".crewrig", "versions")) && !inside(repoDir);
}

/** The root that a source path of a setup step is read from: the organization directory for an overlay class. */
export function sourceRoot(ctx: Pick<SetupCtx, "repoDir" | "org">, rel: string): string {
  if (ctx.org !== undefined && overlayClassOf(rel) !== undefined) return ctx.org.dir;
  return ctx.repoDir;
}

/**
 * The path of a source file of a run. An overlay of a refusing class (spec 0315 R16) is checked for an escaping link
 * first, and the check throws `OverlayLinkError` naming the file.
 */
export function overlayPath(ctx: Pick<SetupCtx, "repoDir" | "org">, rel: string): string {
  const root = sourceRoot(ctx, rel);
  if (
    ctx.org !== undefined &&
    root === ctx.org.dir &&
    overlayClassOf(rel)?.refuseEscapingLinks === true
  )
    refuseEscapingLink(root, rel);
  return path.join(root, rel);
}

/**
 * Whether an overlay file is absent under spec 0315 R17: it does not exist, or it is a regular file that holds
 * nothing but whitespace. A path that exists and is not a regular file is not absent: the preflight calls it
 * malformed.
 */
export function isAbsentOverlayFile(file: string): boolean {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat === undefined) return true;
  return stat.isFile() && fs.readFileSync(file, "utf8").trim() === "";
}

/**
 * The tiers of the organization directory (spec 0315 R18): each is a row of OVERLAY_CLASSES (`artifacts/<tier>`), and
 * a two-root run compiles, offers and installs each one from the organization directory alone.
 */
export const ORGANIZATION_TIERS: readonly string[] = OVERLAY_CLASSES.flatMap((cls) =>
  (cls.entries ?? [])
    .filter((entry) => entry.startsWith("artifacts/"))
    .map((entry) => entry.slice("artifacts/".length)),
);

/**
 * The root whose `dist/<tier>/<cli>` holds a built tier: the organization's compile for an organization tier in a
 * two-root run, and for `library` when the run recompiled it with the organization mapping (spec 0315 R22); the
 * pinned version for every other framework tier. The version root's own `dist/community` is never read.
 */
export function tierRoot(ctx: Pick<SetupCtx, "repoDir" | "org">, tier: string): string {
  if (ctx.org === undefined) return ctx.repoDir;
  if (ORGANIZATION_TIERS.includes(tier)) return ctx.org.staging;
  if (tier === "library" && ctx.org.library === true) return ctx.org.staging;
  return ctx.repoDir;
}

/** The overlay tiers a run offers: every one in a checkout; the organization tiers (R18) in a two-root run. */
export function overlayTiersOf(
  ctx: Pick<SetupCtx, "org">,
  all: readonly string[],
): readonly string[] {
  return ctx.org === undefined ? all : all.filter((tier) => ORGANIZATION_TIERS.includes(tier));
}
