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
/** A file name as a case-folding, normalising file system compares it, on every platform (spec 0315 delta-11 R49). */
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
 * against the comparison before the first write. Each file is written whole, by a sibling temporary file renamed over
 * it; the catalog directory and the entry are judged for a link again just before each write.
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
      refuseEscapingLink(orgDir, `config/${entry.catalog}`);
      refuseEscapingLink(orgDir, `config/${entry.catalog}/${entry.file}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // A new entry is written only where nothing exists: this catches a race, or a file system that folds names further
      // than the rule above.
      if (entry.state === "new" && lstatOrUndefined(target) !== undefined) {
        io.out(`Left ${labelOf(entry)} (name collides with an organization entry)`);
        continue;
      }
      writeCatalogFile(target, entry.upstream);
    } catch (error) {
      if (error instanceof OverlayLinkError) {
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
 * Publish the bytes of `upstream` at `target`, whole, by a sibling temporary file renamed over it. The mode is the pinned
 * file's permission bits, as `init` copies them; a catalog file is not a secret, so it is not owner-only. It is set on the
 * descriptor before the rename, so the published file already has it and a failed chmod cannot follow a rename.
 */
function writeCatalogFile(target: string, upstream: string): void {
  const data = fs.readFileSync(upstream);
  const mode = fs.statSync(upstream).mode & 0o777;
  const tmp = createTempNextTo(target);
  try {
    if (process.platform !== "win32") fs.fchmodSync(tmp.fd, mode);
  } catch (error) {
    discardTemp(tmp);
    throw error;
  }
  publishTemp(tmp, data);
}
