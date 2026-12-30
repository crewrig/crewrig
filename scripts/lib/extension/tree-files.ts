// tree-files.ts — the listed files of an extension tree (spec 0321 R8): the files that the installers read from an extension
// directory. The release copies them into dist/extensions (scripts/lib/framework-release/extensions.ts), and `author pack`
// archives them (spec 0332 R10), so the selection is one function, read by both. Nothing is opened for its content here.
//
// A listed directory is walked in full. A link, or an entry that is neither a regular file nor a directory, is an error:
// a link is never followed into the tree, and nothing that is not a file is copied or archived.

import fs from "node:fs";
import path from "node:path";

import { linkedPrefix } from "../packaging/tree-walk.ts";

/** A parsed extension.json as plain values, the shape `JSON.parse` gives. */
export type Json = Record<string, unknown>;

/** A listed entry that is not a regular file or directory, or a declared path that is not clean. */
export class TreeFilesError extends Error {}

/** The content directories the installers read, with the location they use when extension.json names none. */
export const LOCATIONS = [
  ["commands", "commands/"],
  ["skills", "skills/"],
  ["agents", "agents/"],
] as const;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A repository-relative POSIX path that stays beneath its root, or undefined. */
export function clean(p: string): string | undefined {
  if (p.includes("\\")) return undefined;
  const posix = path.posix.normalize(p).replace(/\/+$/, "");
  if (posix === "" || posix === ".." || posix.startsWith("../") || posix.startsWith("/")) {
    return undefined;
  }
  return posix;
}

/** The location of a content directory: extension.json's `<subject>.location`, else the installers' default. */
export function locationOf(manifest: Json, subject: string, dflt: string): string | undefined {
  const section = manifest[subject];
  const declared = isObject(section) && typeof section["location"] === "string";
  const value = declared ? (section["location"] as string) : dflt;
  return clean(value);
}

/** The files of `rel` beneath `dir`: `rel` itself when it is a file, every file beneath it when it is a directory. */
function filesAt(dir: string, rel: string, where: string, out: string[]): void {
  // Every segment is judged, not the last alone: a link on the way is never followed (spec 0320 R11).
  const link = linkedPrefix(dir, rel);
  if (link !== undefined) {
    throw new TreeFilesError(
      `${where}: ${link} is a link, which is not followed; nothing beneath it is listed`,
    );
  }
  const abs = path.join(dir, rel);
  const stat = fs.lstatSync(abs, { throwIfNoEntry: false });
  if (stat === undefined) return;
  if (stat.isFile()) {
    out.push(rel);
    return;
  }
  if (!stat.isDirectory()) {
    throw new TreeFilesError(`${where}: ${rel} is a link or not a regular file; it is not listed`);
  }
  for (const name of fs.readdirSync(abs).sort()) filesAt(dir, `${rel}/${name}`, where, out);
}

/**
 * The listed files of the extension tree in `dir`, relative to `dir` with `/` separators, in byte order: extension.json,
 * package.json, the context source, each content directory of LOCATIONS, and `hooks/` when extension.json declares a hook.
 * A listed path that is absent is not in the list. The list is the archive of spec 0321 R8; it holds no launched file.
 * @throws TreeFilesError on a link, a non-regular entry, or a context source that is not clean.
 */
export function listedFiles(dir: string, manifest: Json, where: string): string[] {
  const out: string[] = [];
  filesAt(dir, "extension.json", where, out);
  filesAt(dir, "package.json", where, out);
  const context = isObject(manifest["context"]) ? manifest["context"]["source"] : undefined;
  if (typeof context === "string" && context !== "") {
    const source = clean(context);
    if (source === undefined) throw new TreeFilesError(`${where}: context source is not clean`);
    filesAt(dir, source, where, out);
  }
  for (const [subject, dflt] of LOCATIONS) {
    const location = locationOf(manifest, subject, dflt);
    if (location === undefined)
      throw new TreeFilesError(`${where}: ${subject} location is not clean`);
    filesAt(dir, location, where, out);
  }
  if (Array.isArray(manifest["hooks"]) && manifest["hooks"].length > 0) {
    filesAt(dir, "hooks", where, out);
  }
  return [...new Set(out)].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}
