// model.ts — the organization extensions that `author check`, `pack` and `lock` judge (spec 0332 R8, R10, R12), read once. An
// organization extension is a directory `extensions/org/<name>/` that holds an extension.json. The three commands take this
// one model, so that they cannot disagree about which extensions exist or what their manifests say. Discovery reads directory
// entries and link tests only; a link is a finding and is never followed (spec 0320 R11); no code of an extension runs (R9).

import fs from "node:fs";
import path from "node:path";

import { readManifest } from "../../../extension/manifest.ts";
import type { Manifest } from "../../../extension/manifest.ts";
import type { JsonValue } from "../../../extension/types.ts";
import type { Json } from "../../../extension/tree-files.ts";
import { linkOn, symlinkFinding } from "../components.ts";
import type { Finding } from "../output.ts";

/** The directory of the organization extensions, relative to the organization directory. */
export const EXTENSIONS_DIR = "extensions/org";
/** The declarations file (spec 0332 R1), relative to the organization directory. */
export const DECLARATIONS_FILE = `${EXTENSIONS_DIR}/crewrig-extensions.json`;
/** The lock file (spec 0332 R5), relative to the organization directory. */
export const LOCK_FILE = `${EXTENSIONS_DIR}/crewrig-extensions.lock.json`;
/** The manifest of an organization extension. */
export const MANIFEST_NAME = "extension.json";

export interface OrgExtension {
  /** The directory name, which the manifest's `name` must equal (R8). */
  readonly name: string;
  /** The directory, relative to the organization directory: `extensions/org/<name>`. */
  readonly rel: string;
  /** The directory on disk. */
  readonly dir: string;
  /** The manifest, read with its member order; undefined when it cannot be read or is not a JSON object. */
  readonly manifest: Manifest | undefined;
  /** Why the manifest could not be read. */
  readonly problem: string | undefined;
  /** The manifest as plain values, the shape the tree listing reads (tree-files.ts). */
  readonly plain: Json | undefined;
}

export interface ExtensionModel {
  /** Every organization extension, in name order. */
  readonly extensions: readonly OrgExtension[];
  /** Link findings of the whole extensions directory: the directory itself is a link, so nothing beneath it is read. */
  readonly findings: readonly Finding[];
  /** A link entry of the extensions directory, by its name: it concerns that name alone (spec 0332 R12). */
  readonly linkedEntries: ReadonlyMap<string, Finding>;
}

/** The plain form of a parsed value: a Map is an object, an array keeps its order. */
function plainOf(value: JsonValue): unknown {
  if (value instanceof Map) {
    return Object.fromEntries([...value].map(([key, item]) => [key, plainOf(item)]));
  }
  if (Array.isArray(value)) return value.map(plainOf);
  return value;
}

/** The text of a member of a manifest, or undefined when the member is absent or not a string. */
export function stringMember(manifest: Manifest, key: string): string | undefined {
  const value = manifest.get(key);
  return typeof value === "string" ? value : undefined;
}

function isDirectory(file: string): boolean {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isFile(file: string): boolean {
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

/** A message of a read with the absolute directory written as the relative one, so that no output names the host path. */
export function relativeMessage(message: string, dir: string, rel: string): string {
  return message.split(dir).join(rel);
}

function readOne(dir: string, name: string): OrgExtension {
  const rel = `${EXTENSIONS_DIR}/${name}`;
  let manifest: Manifest | undefined;
  let problem: string | undefined;
  try {
    manifest = readManifest(path.join(dir, MANIFEST_NAME));
  } catch (error) {
    problem = relativeMessage(error instanceof Error ? error.message : String(error), dir, rel);
  }
  return {
    name,
    rel,
    dir,
    manifest,
    problem,
    plain: manifest === undefined ? undefined : (plainOf(manifest) as Json),
  };
}

/**
 * Every organization extension of `orgDir`: each directory of `extensions/org/` that holds an extension.json. A directory
 * without one is not an extension, and a file there is not read. A link on the way, or a link entry, is a finding.
 */
export function listExtensions(orgDir: string): ExtensionModel {
  const link = linkOn(orgDir, EXTENSIONS_DIR);
  if (link !== undefined) {
    return { extensions: [], findings: [symlinkFinding(link)], linkedEntries: new Map() };
  }
  const root = path.join(orgDir, EXTENSIONS_DIR);
  if (!isDirectory(root)) return { extensions: [], findings: [], linkedEntries: new Map() };
  const extensions: OrgExtension[] = [];
  const linkedEntries = new Map<string, Finding>();
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const rel = `${EXTENSIONS_DIR}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      linkedEntries.set(entry.name, symlinkFinding(rel));
      continue;
    }
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    if (!isFile(path.join(dir, MANIFEST_NAME))) continue;
    extensions.push(readOne(dir, entry.name));
  }
  extensions.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { extensions, findings: [], linkedEntries };
}

/** The file at `rel` under the organization directory, when it is a regular file (no link followed). */
export function regularFileAt(orgDir: string, rel: string): boolean {
  return linkOn(orgDir, rel) === undefined && isFile(path.join(orgDir, rel));
}
