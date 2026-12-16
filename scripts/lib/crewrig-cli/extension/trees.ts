// trees.ts — the extensions of the pinned archive, read from `<versionRoot>/dist/extensions/<tier>/<name>` (spec 0321
// R1, R2, R4, R6). Names come only from the enumerated directories: a name the user types is matched against them and is
// never joined into a path. The entry points an extension launches are checked here, before any write, by the flow.

import fs from "node:fs";
import path from "node:path";

import { readManifest, textOr, valueAt } from "../../extension/manifest.ts";
import type { Manifest } from "../../extension/manifest.ts";
import type { JsonValue } from "../../extension/types.ts";

/** The tiers the flow reads, in the order of the listing (spec 0321 R1, R2); `org` is tier 1.1 and not read here. */
export const TIERS = ["core", "library"] as const;
export type Tier = (typeof TIERS)[number];

const TOKEN = "${extensionRoot}";

export interface Extension {
  readonly name: string;
  readonly tier: Tier;
  /** `<dist>/<tier>/<name>`: the tree the installers read (spec 0321 R12). */
  readonly dir: string;
  readonly version: string;
  /** The name the rendered `plugin.json` carries, which the Antigravity CLI keys its placement by (spec 0321 R1). */
  readonly pluginName: string;
  /** Problems that stop an install of this extension before any write: a missing entry point, an unreadable manifest. */
  readonly problems: readonly string[];
}

export interface Trees {
  /** `<versionRoot>/dist/extensions`, the directory the tiers sit in. */
  readonly dist: string;
  /** Every extension of the read tiers, core first, names in code-unit order. */
  readonly extensions: readonly Extension[];
  /** One line per tier that holds no extension (spec 0321 R2). */
  readonly notices: readonly string[];
}

export type TreesResult =
  | { readonly ok: true; readonly trees: Trees }
  | { readonly ok: false; readonly message: string };

export type PickResult =
  | { readonly ok: true; readonly picked: readonly Extension[] }
  | { readonly ok: false; readonly message: string };

/** Read the tiers of the archive; the only failure is an archive without `dist/extensions` (spec 0321 R4). */
export function readTrees(versionRoot: string): TreesResult {
  const dist = path.join(versionRoot, "dist", "extensions");
  if (!isDirectory(dist)) {
    return {
      ok: false,
      message:
        "Error: this framework version holds no dist/extensions tree, so its extensions cannot be read.",
    };
  }
  const found: Extension[] = [];
  const notices: string[] = [];
  for (const tier of TIERS) {
    const names = listDirectories(path.join(dist, tier));
    if (names.length === 0)
      notices.push(`${tier} tier holds no extension; nothing is installed from it.`);
    for (const name of names) found.push(readExtension(dist, tier, name));
  }
  return { ok: true, trees: { dist, extensions: withDuplicateNames(found), notices } };
}

/** The extensions a request names: every one for `all`, else each name matched exactly (spec 0321 R1, R6). */
export function pickExtensions(trees: Trees, names: readonly string[]): PickResult {
  if (names.includes("all")) return { ok: true, picked: trees.extensions };
  const picked: Extension[] = [];
  const unknown: string[] = [];
  for (const name of new Set(names)) {
    const matches = trees.extensions.filter((extension) => extension.name === name);
    if (matches.length === 0) unknown.push(name);
    else picked.push(...matches);
  }
  if (unknown.length > 0) {
    const available = [...new Set(trees.extensions.map((extension) => extension.name))];
    const quoted = unknown.map((name) => `'${name}'`).join(", ");
    return {
      ok: false,
      message: `Error: no extension named ${quoted}; available extensions: ${available.length > 0 ? available.join(", ") : "none"}.`,
    };
  }
  return { ok: true, picked };
}

function isDirectory(file: string): boolean {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The directories directly under `dir`, hidden names skipped, in code-unit order; a missing directory is empty. */
function listDirectories(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith("."))
    .sort()
    .filter((name) => isDirectory(path.join(dir, name)));
}

function readExtension(dist: string, tier: Tier, name: string): Extension {
  const dir = path.join(dist, tier, name);
  const problems: string[] = [];
  let manifest: Manifest | undefined;
  try {
    manifest = readManifest(path.join(dir, "extension.json"));
  } catch {
    problems.push(
      `Error: extension '${name}' holds no readable extension.json; nothing was installed for it.`,
    );
  }
  if (manifest !== undefined) {
    for (const rel of declaredFiles(manifest)) {
      const abs = path.resolve(dir, rel);
      const inside = path.relative(dir, abs);
      if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) {
        problems.push(
          `Error: extension '${name}' declares the entry point ${TOKEN}${rel}, which lies outside its tree.`,
        );
      } else if (!isFile(abs)) {
        problems.push(
          `Error: extension '${name}' is missing its entry point ${inside} (declared in extension.json); nothing was installed for it.`,
        );
      }
    }
  }
  return {
    name,
    tier,
    dir,
    version: textOr(manifest === undefined ? undefined : valueAt(manifest, "version"), "unknown"),
    pluginName: textOr(manifest === undefined ? undefined : valueAt(manifest, "name"), name),
    problems,
  };
}

/** The paths after the token of every `command` and `args` string of `mcpServers` that begins with the token (R6). */
function declaredFiles(manifest: Manifest): string[] {
  const servers = manifest.get("mcpServers");
  if (!(servers instanceof Map)) return [];
  const files: string[] = [];
  for (const server of servers.values()) {
    if (!(server instanceof Map)) continue;
    const args = server.get("args");
    const values: JsonValue[] = [
      server.get("command") ?? null,
      ...(Array.isArray(args) ? args : []),
    ];
    for (const value of values) {
      if (typeof value === "string" && value.startsWith(TOKEN)) {
        files.push(value.slice(TOKEN.length).replace(/^\/+/, ""));
      }
    }
  }
  return [...new Set(files)];
}

/** A name held by more than one tier is a problem of each of its holders: the install refuses it (spec 0321 R6). */
function withDuplicateNames(found: readonly Extension[]): Extension[] {
  const count = new Map<string, number>();
  for (const extension of found) count.set(extension.name, (count.get(extension.name) ?? 0) + 1);
  return found.map((extension) =>
    (count.get(extension.name) ?? 0) > 1
      ? {
          ...extension,
          problems: [
            ...extension.problems,
            `Error: extension '${extension.name}' exists in more than one tier; names must be unique.`,
          ],
        }
      : extension,
  );
}
