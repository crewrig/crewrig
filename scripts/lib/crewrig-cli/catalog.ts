// catalog.ts — `node crewrig catalog status|adopt` (spec 0315 delta-11 R49) and the one line that `setup` prints after
// its summary (R50). The catalogs `config/teams`, `config/expertise` and `config/level` are copied once by `init` and
// owned by the organization, so an upstream addition or correction reaches them only through this command. `status`
// compares each entry of the pinned version with the organization's and prints what is new or changed; `adopt` copies
// the new entries and replaces a changed entry only when `--overwrite` names it. A new entry whose name equals that of an
// organization entry of its catalog after NFC and lower-casing, on every platform, is a collision: a case-folding file
// system would write over the organization's entry, so `adopt` leaves it, and no organization-only entry is ever
// modified (spec 0315 delta-11 R49). Neither runs git, reads the network or an environment variable, and both refuse a
// link that leaves the organization directory (spec 0315 delta-06 R32) before reading or writing anything. Entries are
// compared by bytes, with each CR before an LF read as nothing.
//
// A new entry is published by hard-linking a sibling temporary file to its name: link(2) fails with EEXIST where a name
// exists (a link, a dangling one included) and where the file system folds the new name onto an existing one (APFS and
// NTFS for case), so an organization entry created after the comparison is never overwritten. Where the file system has
// no hard links, the name is created exclusively and written in place instead (see `publishNew`). A changed entry, named
// by `--overwrite`, is replaced by a rename, which replaces a link by itself and never writes through it. Residual window:
// Node has no openat, so a swap of `config/<catalog>` for a link to the outside, between the re-check and the open of the
// temporary file, writes outside; `refuseWrittenOutside` then removes the written file if the swap is still in place and
// the name still holds that file (same device and inode), and if the swap was undone first, the file stays outside.

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../build-components/types.ts";
import { escapeControl } from "../escape-control.ts";
import { isCatalogueFileName } from "../setup/catalogue.ts";
import { lstatOrUndefined } from "../setup/org-link-target.ts";
import { OverlayLinkError, refuseEscapingLink } from "../setup/org-roots.ts";
import { createTempNextTo, discardTemp, publishTemp } from "../tmp-file.ts";
import { CATALOGS, type CatalogName, type CatalogSubcommand } from "./command-args.ts";

interface EntryBase {
  readonly catalog: CatalogName;
  /** The file name, `.md` included. */
  readonly file: string;
}

/** An entry of the catalogs: the pinned version and the organization hold it, or only one of them does. */
export type CatalogEntry =
  | (EntryBase & {
      readonly state: "new";
      readonly upstream: string;
      /** An organization entry of the same catalog has this name after NFC and lower-casing (see the header). */
      readonly collides: boolean;
    })
  | (EntryBase & {
      readonly state: "changed";
      readonly upstream: string;
      readonly organization: string;
    })
  | (EntryBase & {
      readonly state: "same";
      readonly upstream: string;
      readonly organization: string;
    })
  | (EntryBase & { readonly state: "organization-only"; readonly organization: string });

export type CatalogComparison =
  | { readonly ok: true; readonly entries: readonly CatalogEntry[] }
  | { readonly ok: false; readonly message: string };

/** A catalog path that cannot be judged. Its message names the path, and nothing is read through it. */
class CatalogRefusal extends Error {}

const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
const keyOf = (entry: EntryBase): string => `${entry.catalog}/${entry.file}`;
const labelOf = (entry: EntryBase): string => escapeControl(keyOf(entry));
/**
 * A file name as a case-folding, normalising file system compares it, on every platform (spec 0315 delta-11 R49). Some file
 * systems fold further (German sharp s against ss, the fi ligature against fi, final sigma against sigma): `status` does not
 * report such a collision, and adopt's link() with EEXIST is the authority.
 */
const foldedOf = (name: string): string => name.normalize("NFC").toLowerCase();

/** One catalog's organization side: its entries by file name, and the folded form of every name its directory lists. */
interface OrganizationCatalog {
  readonly entries: Map<string, string>;
  readonly folded: Set<string>;
}

/** The pinned entries of `catalog` by file name. The version root is the framework's own, so only regular files count. */
function upstreamEntries(versionRoot: string, catalog: CatalogName): Map<string, string> {
  const dir = path.join(versionRoot, "config", catalog);
  const found = new Map<string, string>();
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dirent.isFile() && isCatalogueFileName(dirent.name))
      found.set(dirent.name, path.join(dir, dirent.name));
  }
  return found;
}

/**
 * The organization's file behind `rel`: a regular file, or a link to one that resolves inside the organization directory.
 * A dangling link, or a file of any other kind, stops the comparison by name, since it cannot be compared or replaced.
 */
function organizationFile(orgDir: string, rel: string): string {
  const file = path.join(orgDir, rel);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat === undefined) throw new CatalogRefusal(`${escapeControl(rel)} cannot be read.`);
  if (!stat.isFile()) throw new CatalogRefusal(`${escapeControl(rel)} is not a regular file.`);
  return file;
}

/**
 * The organization's side of `catalog`. The catalog directory and each candidate name are checked for a link that leaves
 * the organization directory before anything in them is read (spec 0315 delta-06 R32). Every name the directory lists is
 * folded, the names the picker rule filters out included: a collision is judged against all of them.
 */
function organizationEntries(orgDir: string, catalog: CatalogName): OrganizationCatalog {
  const rel = `config/${catalog}`;
  const dir = path.join(orgDir, rel);
  const entries = new Map<string, string>();
  const folded = new Set<string>();
  refuseEscapingLink(orgDir, rel);
  if (lstatOrUndefined(dir) === undefined) return { entries, folded };
  if (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true)
    throw new CatalogRefusal(`${rel} is not a directory.`);
  for (const name of fs.readdirSync(dir)) {
    folded.add(foldedOf(name));
    if (!isCatalogueFileName(name)) continue;
    refuseEscapingLink(orgDir, `${rel}/${name}`);
    entries.set(name, organizationFile(orgDir, `${rel}/${name}`));
  }
  return { entries, folded };
}

/** The bytes of `file` as latin-1 text, so every byte survives, with each CR before an LF removed (spec 0315 delta-11 R49). */
function comparable(file: string): string {
  return fs.readFileSync(file).toString("latin1").replace(/\r\n/g, "\n");
}

/**
 * Compare the three catalogs of the organization directory with those of the pinned version, in the order teams,
 * expertise, level. Writes nothing. Never throws: a catalog that cannot be compared is a refusal with its message.
 */
export function compareCatalogs(orgDir: string, versionRoot: string): CatalogComparison {
  try {
    for (const catalog of CATALOGS) {
      const dir = path.join(versionRoot, "config", catalog);
      if (fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) {
        return {
          ok: false,
          message: `crewrig catalog: the pinned version lacks config/${catalog}; run node crewrig setup --cli <name> to fetch the pinned version. Nothing was read or written.`,
        };
      }
    }
    // Every catalog is listed, and every link judged, before any entry is read (spec 0315 delta-11 R49).
    const listed = CATALOGS.map((catalog) => ({
      catalog,
      upstream: upstreamEntries(versionRoot, catalog),
      organization: organizationEntries(orgDir, catalog),
    }));
    const entries: CatalogEntry[] = [];
    for (const { catalog, upstream, organization } of listed) {
      const names = [...new Set([...upstream.keys(), ...organization.entries.keys()])].sort(
        byteOrder,
      );
      for (const file of names) {
        const pinned = upstream.get(file);
        const held = organization.entries.get(file);
        if (pinned !== undefined && held !== undefined) {
          const same = comparable(pinned) === comparable(held);
          entries.push({
            catalog,
            file,
            state: same ? "same" : "changed",
            upstream: pinned,
            organization: held,
          });
        } else if (pinned !== undefined) {
          const collides = organization.folded.has(foldedOf(file));
          entries.push({ catalog, file, state: "new", upstream: pinned, collides });
        } else if (held !== undefined) {
          entries.push({ catalog, file, state: "organization-only", organization: held });
        }
      }
    }
    return { ok: true, entries };
  } catch (error) {
    if (error instanceof OverlayLinkError || error instanceof CatalogRefusal)
      return { ok: false, message: `crewrig catalog: ${error.message}` };
    return {
      ok: false,
      message: "crewrig catalog: the catalogs cannot be read; nothing was written.",
    };
  }
}

/** The one line of spec 0315 R50 that `setup` prints when a catalog holds new or changed entries; undefined otherwise. */
export function upstreamCatalogLine(orgDir: string, versionRoot: string): string | undefined {
  const comparison = compareCatalogs(orgDir, versionRoot);
  if (!comparison.ok) return undefined;
  const news = comparison.entries.filter((entry) => entry.state === "new").length;
  const changed = comparison.entries.filter((entry) => entry.state === "changed").length;
  if (news + changed === 0) return undefined;
  return `Catalogs: ${news} new and ${changed} changed upstream; run node crewrig catalog status.`;
}

export interface CatalogRequest {
  readonly orgDir: string;
  readonly versionRoot: string;
  readonly subcommand: CatalogSubcommand;
  /** The `<catalog>/<file>` values of `--overwrite`, already checked for their syntax. */
  readonly overwrite: readonly string[];
  readonly io: Io;
}

/** `catalog status` or `catalog adopt` (spec 0315 delta-11 R49). Returns 0, 1 or 2 (R3). */
export function runCatalog(request: CatalogRequest): 0 | 1 | 2 {
  const comparison = compareCatalogs(request.orgDir, request.versionRoot);
  if (!comparison.ok) {
    request.io.err(comparison.message);
    return 1;
  }
  if (request.subcommand === "status") {
    printStatus(comparison.entries, request.io);
    return 0;
  }
  return adopt(request, comparison.entries);
}

function printStatus(entries: readonly CatalogEntry[], io: Io): void {
  const counts = { new: 0, changed: 0, same: 0, "organization-only": 0 };
  for (const entry of entries) {
    counts[entry.state] += 1;
    if (entry.state === "new" && entry.collides)
      io.out(`new ${labelOf(entry)} (name collides with an organization entry; adopt leaves it)`);
    else if (entry.state === "new" || entry.state === "changed")
      io.out(`${entry.state} ${labelOf(entry)}`);
  }
  io.out(
    `Catalogs: ${counts.new} new, ${counts.changed} changed, ${counts.same} same, ${counts["organization-only"]} organization-only.`,
  );
}

/**
 * `catalog adopt`: a new entry is copied; a changed entry is replaced only when `--overwrite` names it and the organization
 * holds a regular file there, so a link is never written through or replaced. A new entry that collides with an
 * organization entry is left, and so is any new entry where something exists. Every `--overwrite` value is checked
 * against the comparison before the first write. Each file is written whole, by a sibling temporary file (a new entry is
 * hard-linked to its name, or created exclusively where there are no hard links; a changed one is renamed over it, see the
 * header); the catalog directory and the entry are judged for a link again just before each write, and the directory of
 * the written file is judged once more after it, which removes the file only while the name still holds it.
 */
function adopt(request: CatalogRequest, entries: readonly CatalogEntry[]): 0 | 1 | 2 {
  const { io, orgDir } = request;
  const named = new Set(request.overwrite);
  for (const key of named) {
    const changed = entries.some((entry) => entry.state === "changed" && keyOf(entry) === key);
    if (!changed) {
      io.err(
        `crewrig catalog: --overwrite ${escapeControl(key)} does not name a changed entry of the pinned version; nothing was written.`,
      );
      return 2;
    }
  }
  for (const entry of entries) {
    if (entry.state !== "new" && entry.state !== "changed") continue;
    const target = path.join(orgDir, "config", entry.catalog, entry.file);
    const rel = `config/${entry.catalog}/${entry.file}`;
    if (entry.state === "changed") {
      const plain = lstatOrUndefined(target)?.isFile() === true;
      if (!(named.has(keyOf(entry)) && plain)) {
        io.out(`Left ${labelOf(entry)} (changed upstream; --overwrite names it)`);
        continue;
      }
    } else if (entry.collides) {
      io.out(`Left ${labelOf(entry)} (name collides with an organization entry)`);
      continue;
    }
    try {
      // The re-check before each write. A swap of config/<catalog> after it, and before the temporary file is opened, writes
      // outside: a residual window, since Node has no openat (see refuseWrittenOutside).
      refuseEscapingLink(orgDir, `config/${entry.catalog}`);
      refuseEscapingLink(orgDir, `config/${entry.catalog}/${entry.file}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      let written: FileIdentity | undefined;
      if (entry.state === "changed") {
        written = writeCatalogFile(target, entry.upstream);
      } else {
        written = createCatalogFile(target, entry.upstream);
        if (written === undefined) {
          // Something exists at the name: created after the comparison, or a folded form of it (see createCatalogFile).
          // A folder swapped for a link to the outside is refused before the name is taken for a collision.
          if (leavesOrganization(orgDir, target))
            throw new CatalogRefusal(
              `${escapeControl(rel)} was reached through a link that leaves the organization directory; nothing was published there.`,
            );
          io.out(`Left ${labelOf(entry)} (name collides with an organization entry)`);
          continue;
        }
      }
      refuseWrittenOutside(orgDir, target, rel, written);
    } catch (error) {
      if (error instanceof OverlayLinkError || error instanceof CatalogRefusal) {
        io.err(`crewrig catalog: ${error.message}`);
        return 1;
      }
      const code = (error as NodeJS.ErrnoException).code ?? "error";
      io.err(
        `crewrig catalog: could not write ${labelOf(entry)} (${code}); the files written before it are kept.`,
      );
      return 1;
    }
    io.out(`Wrote ${labelOf(entry)}`);
  }
  return 0;
}

/**
 * Replace the regular file at `target` by the bytes of `upstream`, whole, by a sibling temporary file renamed over it: the
 * changed entry that `--overwrite` names. A rename replaces the directory entry and never writes through a link. The mode is
 * the pinned file's permission bits, as `init` copies them; a catalog file is not a secret, so it is not owner-only. It is
 * set on the descriptor before the rename, so the published file already has it and a failed chmod cannot follow a rename.
 * Returns the identity of the file, taken before the rename, which keeps the inode.
 */
function writeCatalogFile(target: string, upstream: string): FileIdentity {
  const data = fs.readFileSync(upstream);
  const mode = fs.statSync(upstream).mode & 0o777;
  const tmp = createTempNextTo(target);
  let identity: FileIdentity;
  try {
    if (process.platform !== "win32") fs.fchmodSync(tmp.fd, mode);
    identity = fileIdentityOf(fs.fstatSync(tmp.fd, { bigint: true }));
  } catch (error) {
    discardTemp(tmp);
    throw error;
  }
  publishTemp(tmp, data);
  return identity;
}

/**
 * The codes of `link` that mean the file system has no hard links, so a new entry falls back to an exclusive create of its name
 * (see `publishNew`): FAT and exFAT (ENOTSUP observed on a macOS FAT volume; EPERM, which Linux may report for FAT, is not
 * checked here), network file systems that do not link (ENOTSUP or EOPNOTSUPP, not checked here) and a platform without the
 * call (ENOSYS). EPERM also reports other refusals; the fallback then opens the name, and such a refusal is reported there.
 * EEXIST is the collision, not a fallback, and EXDEV cannot occur, since the temporary file is a sibling of the target.
 */
const NO_HARD_LINK: ReadonlySet<string> = new Set(["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM"]);

/**
 * Publish the bytes of `upstream` as a NEW entry at `target`, and only where no name exists there. On a file system with hard
 * links the whole file is written and flushed to a sibling temporary file first, then linked to the name, so the name never
 * shows a partial file; without them the name is created exclusively and written in place (see `publishNew`), so it can show
 * a partial file while the bytes are written. Returns the identity of the file published, or undefined when the name is
 * taken, which leaves it as it is. The temporary file is removed on every path.
 */
function createCatalogFile(target: string, upstream: string): FileIdentity | undefined {
  const data = fs.readFileSync(upstream);
  const mode = fs.statSync(upstream).mode & 0o777;
  const tmp = createTempNextTo(target);
  let published: FileIdentity | undefined;
  try {
    // The mode is set on the descriptor before the file gets a name, as in writeCatalogFile.
    if (process.platform !== "win32") fs.fchmodSync(tmp.fd, mode);
    fs.writeFileSync(tmp.fd, data);
    fs.fsyncSync(tmp.fd);
    // Taken before the file gets its name: a hard link keeps the inode.
    const identity = fileIdentityOf(fs.fstatSync(tmp.fd, { bigint: true }));
    fs.closeSync(tmp.fd);
    published = publishNew(tmp.path, target, identity, data, mode);
  } catch (error) {
    discardTemp(tmp);
    throw error;
  }
  try {
    fs.rmSync(tmp.path, { force: true });
  } catch {
    // The target already holds the whole file, and a leftover temporary file is not an entry: its name starts with a dot.
  }
  return published;
}

/**
 * Give `tmpPath` the name `target`, and only where no name exists. The hard link fails with EEXIST where anything exists, a
 * link included, which gives `undefined`. On success the name has the inode of the temporary file, whose identity `tmpIdentity`
 * was taken before the name. Only the codes of NO_HARD_LINK reach the fallback, which creates the name exclusively and writes
 * the bytes into it (`createExclusive`); the temporary file is not needed there and the caller removes it.
 */
function publishNew(
  tmpPath: string,
  target: string,
  tmpIdentity: FileIdentity,
  data: Buffer,
  mode: number,
): FileIdentity | undefined {
  try {
    fs.linkSync(tmpPath, target);
    return tmpIdentity;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") return undefined;
    if (code === undefined || !NO_HARD_LINK.has(code)) throw error;
  }
  return createExclusive(target, data, mode);
}

/**
 * The fallback of `publishNew`: `target` is created exclusively (`wx`), so the open is the collision check and the name in one
 * atomic step: a name that exists at that moment, a link included, gives EEXIST, which gives `undefined`. The mode is set,
 * then the bytes are written, through that descriptor, which is closed after the flush. The identity is that of the
 * descriptor, taken right after the open. A failure after the open closes the descriptor, removes the file when the name
 * still holds it (`removeIfSame`) and rethrows.
 */
function createExclusive(target: string, data: Buffer, mode: number): FileIdentity | undefined {
  let fd: number;
  try {
    fd = fs.openSync(target, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return undefined;
    throw error;
  }
  let identity: FileIdentity | undefined;
  let closed = false;
  try {
    identity = fileIdentityOf(fs.fstatSync(fd, { bigint: true }));
    if (process.platform !== "win32") fs.fchmodSync(fd, mode);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    closed = true;
    fs.closeSync(fd);
    return identity;
  } catch (error) {
    if (!closed) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
    removeIfSame(target, identity);
    throw error;
  }
}

/**
 * The identity of a file: its device and inode numbers, as bigints so that no 64-bit inode loses digits. Node reads the inode
 * as 0 where a file system reports none (Windows can), and 0 identifies nothing (see sameFile).
 */
interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
}

function fileIdentityOf(stat: fs.BigIntStats): FileIdentity {
  return { dev: stat.dev, ino: stat.ino };
}

/** Whether `a` and `b` are the same file. An inode of 0 on either side is never the same file, so it is never deleted. */
function sameFile(a: FileIdentity, b: FileIdentity): boolean {
  return a.ino !== 0n && b.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
}

/** Whether the directory of `target` lies outside the organization directory now (spec 0315 delta-06 R32). */
function leavesOrganization(orgDir: string, target: string): boolean {
  const root = fs.realpathSync.native(orgDir);
  const relative = path.relative(root, fs.realpathSync.native(path.dirname(target)));
  return !(relative === "" || (relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative)));
}

/**
 * Remove `target` only when a fresh lstat of it shows the file that was published: a regular file with the same device and
 * inode. Through a link the name may reach a file that was already outside, which is then kept, and so is a name that holds
 * a link or any other kind of file. Returns whether it removed the file. The lstat and the removal are two calls, so a swap
 * between them is not closed: Node has no unlinkat.
 */
function removeIfSame(target: string, identity: FileIdentity | undefined): boolean {
  if (identity === undefined) return false;
  let stat: fs.BigIntStats;
  try {
    stat = fs.lstatSync(target, { bigint: true });
  } catch {
    return false;
  }
  if (!stat.isFile() || !sameFile(fileIdentityOf(stat), identity)) return false;
  fs.rmSync(target, { force: true });
  return true;
}

/**
 * After a write, the directory of `target` must still lie inside the organization directory (spec 0315 delta-06 R32): it was
 * judged before the write, and may have been swapped for a link to the outside since. If so, adopt stops with exit 1, naming
 * the entry, and the file just written is removed only when the name still holds it (`removeIfSame`); otherwise nothing is
 * removed. This check does not close the window between the re-check before the write and the open of the temporary file:
 * Node has no openat, so a swap inside that window writes outside. When the swap is undone before this check, the file written
 * outside stays there, and nothing is removed.
 */
function refuseWrittenOutside(
  orgDir: string,
  target: string,
  rel: string,
  written: FileIdentity,
): void {
  if (!leavesOrganization(orgDir, target)) return;
  const outcome = removeIfSame(target, written)
    ? "the written file was removed."
    : "nothing was removed.";
  throw new CatalogRefusal(
    `${escapeControl(rel)} was written through a link that leaves the organization directory; ${outcome}`,
  );
}
