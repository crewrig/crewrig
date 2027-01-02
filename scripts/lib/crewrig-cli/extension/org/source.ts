// source.ts — the organization directory as the install and the listing read it (spec 0334 R3, R4, R5). Only the files of spec 0334 R3
// are read: `crewrig.config.toml`, the declarations, the lock and the `extension.json` of each organization extension, none through a
// link that leaves the directory (the checks of spec 0332 that `author` runs are reused). The result is either a reading with faults, which
// the caller names and refuses (R5), or the locked extensions and the directories' own facts. Nothing is written and no network is used.

import fs from "node:fs";
import path from "node:path";

import type { JsonValue } from "../../../extension/types.ts";
import {
  declarationFindings,
  readDeclaredAssistants,
  readForcedNames,
  readPublicationPlace,
} from "../../author/extensions/declarations.ts";
import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import { readLock } from "../../author/extensions/lock-file.ts";
import { LOCK_FILE, listExtensions, stringMember } from "../../author/extensions/model.ts";
import type { Finding } from "../../author/output.ts";
import { checkOrgDir, CONFIG_FILE } from "../../org-dir.ts";
import { EXTENSION_CLIS, type ExtensionCli } from "../../runtime/families.ts";
import { lockedShapeFaults, SAFE_SEGMENT } from "./shapes.ts";

/** A locked extension: the version, tag, asset and digest the lock names (spec 0332 R5). */
export interface LockedExtension {
  readonly name: string;
  readonly version: string;
  readonly tag: string;
  readonly asset: string;
  readonly sha256: string;
}

/** An organization extension directory: its version and the assistants its own `extension.json` names, when it names some. */
export interface LocalExtension {
  readonly name: string;
  readonly version: string | undefined;
  readonly assistants: readonly string[] | undefined;
}

/** The organization directory, once it has passed every check of R5. */
export interface OrgSource {
  readonly dir: string;
  /** The publication place of the declarations (spec 0332 R1); undefined only when no declarations are needed. */
  readonly place: PublicationPlace | undefined;
  /** The assistants of the declarations (spec 0332 R2), or undefined when they name none (all four). */
  readonly declared: readonly string[] | undefined;
  /** The names the declarations force on colleagues (spec 0332 R3); empty when none (spec 0335 R4). */
  readonly forced: readonly string[];
  readonly locked: readonly LockedExtension[];
  readonly local: readonly LocalExtension[];
  /** Whether the lock file exists; an absent lock means that nothing is published (spec 0332 R5). */
  readonly lockPresent: boolean;
}

/** The reading of an organization directory: not one (no `crewrig.config.toml`), one with faults (R5), or one the flow can use. */
export type OrgReading =
  | { readonly configured: false }
  | { readonly configured: true; readonly faults: readonly string[]; readonly source?: OrgSource };

function lineOf(finding: Finding): string {
  return `${finding.file}: ${finding.message}`;
}

function textMember(entry: JsonValue | undefined, key: string): string | undefined {
  if (!(entry instanceof Map)) return undefined;
  const value = entry.get(key);
  return typeof value === "string" ? value : undefined;
}

/** The assistants that an extension's own list names, the text ones only (the findings of `author check` judge the rest). */
function ownAssistants(
  manifest: Map<string, JsonValue> | undefined,
): readonly string[] | undefined {
  const list = manifest?.get("assistants");
  if (!Array.isArray(list)) return undefined;
  return list.filter((item): item is string => typeof item === "string");
}

/**
 * The assistants an extension supports (spec 0332 R2, spec 0334 R3, R4): its own list when it names one, else the declarations' list,
 * else all four. `own` is the list of the artifact (install) or of the directory (list).
 */
export function supportedBy(
  own: readonly string[] | undefined,
  declared: readonly string[] | undefined,
): readonly ExtensionCli[] {
  const list = own ?? declared ?? EXTENSION_CLIS;
  return EXTENSION_CLIS.filter((cli) => list.includes(cli));
}

/** Read the organization directory `orgDir` for `command` (spec 0334 R3, R5). `configured` is false without `crewrig.config.toml`. */
export function readOrg(orgDir: string, command: string): OrgReading {
  if (!fs.existsSync(path.join(orgDir, CONFIG_FILE))) return { configured: false };
  const dirCheck = checkOrgDir(orgDir, command, undefined);
  if (!dirCheck.ok) return { configured: true, faults: [dirCheck.message] };

  const faults: string[] = [];
  const model = listExtensions(orgDir);
  for (const finding of model.findings) faults.push(lineOf(finding));
  for (const finding of model.linkedEntries.values()) faults.push(lineOf(finding));
  const names = model.extensions.map((extension) => extension.name);
  const lockPresent = fs.existsSync(path.join(orgDir, LOCK_FILE));
  const decl = declarationFindings(orgDir, new Set(names), names.length > 0 || lockPresent, {
    forcedUnheld: "ignore",
  });
  for (const finding of decl.findings) faults.push(lineOf(finding));

  // The lock is read twice: first for its own names, then with each of them held at its own version, so that the lock's stale and
  // version findings do not refuse an entry whose directory is absent or older (spec 0334 R4, R5). Its shape and digests still do.
  const names0 = readLock(orgDir, new Map());
  // A lock name becomes a folder of the install (spec 0334 R7, R8): only one path segment may be one.
  for (const name of names0.entries.keys()) {
    if (!SAFE_SEGMENT.test(name)) {
      faults.push(
        `${LOCK_FILE}: the name ${JSON.stringify(name)} is not one path segment of letters, digits, dots, dashes and underscores`,
      );
    }
  }
  const held = new Map<string, string | undefined>();
  for (const [name, entry] of names0.entries) held.set(name, textMember(entry, "version"));
  const lock = readLock(orgDir, held);
  for (const finding of lock.shape) if (finding.severity === "error") faults.push(lineOf(finding));
  for (const list of lock.entryFindings.values()) {
    for (const finding of list) if (finding.severity === "error") faults.push(lineOf(finding));
  }
  // The version, tag and asset of each entry reach a path and a tool argument, so their shapes are judged here, whatever the lock says (R6, R7).
  for (const [name, entry] of lock.entries) faults.push(...lockedShapeFaults(name, entry));
  if (faults.length > 0) return { configured: true, faults };

  const locked: LockedExtension[] = [];
  for (const [name, entry] of lock.entries) {
    locked.push({
      name,
      version: textMember(entry, "version") ?? "",
      tag: textMember(entry, "tag") ?? "",
      asset: textMember(entry, "asset") ?? "",
      sha256: textMember(entry, "sha256") ?? "",
    });
  }
  locked.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const local = model.extensions.map((extension) => ({
    name: extension.name,
    version: stringMember(extension.manifest ?? new Map(), "version"),
    assistants: ownAssistants(extension.manifest),
  }));
  const source: OrgSource = {
    dir: orgDir,
    place: readPublicationPlace(orgDir),
    declared: readDeclaredAssistants(orgDir),
    forced: readForcedNames(orgDir),
    locked,
    local,
    lockPresent,
  };
  return { configured: true, faults: [], source };
}

/** The locked extension of `name`, or undefined when the lock holds none. */
export function lockedNamed(source: OrgSource, name: string): LockedExtension | undefined {
  return source.locked.find((entry) => entry.name === name);
}
