// versions.ts — the version comparison of an organization extension (spec 0332 R8, last item; spec 0320 R12 (c)). A version-controlled
// file of the extension's directory that changed since the base (modified, deleted, or added and tracked) requires its version to
// change, which is the version of its extension.json against the base's. The base, its skipping and its hashing are those of the
// component check (versions.ts); an extension absent from the base is not governed. An odd name beneath a selected extension skips
// the comparison of the extensions with one notice, and the component comparison is judged apart.

import fs from "node:fs";
import path from "node:path";

import type { Finding } from "../output.ts";
import {
  ambiguousName,
  baseBlobs,
  baseFile,
  git,
  modifiedFiles,
  type ChangeScope,
} from "../versions.ts";
import { lstatIfPresent } from "../../../packaging/tree-walk.ts";
import { EXTENSIONS_DIR, MANIFEST_NAME } from "./model.ts";

/** The reason of an extension comparison that an odd name skips (spec 0320 R25, extended by spec 0332 R8). */
export const EXTENSION_SCOPE_REASON =
  "a path beneath an organization extension with a control character, a leading quote or a byte that is not UTF-8 is not compared";

/** An extension judged by the comparison: its rel directory, and the version its manifest declares (undefined when none). */
export interface JudgedExtension {
  readonly name: string;
  readonly rel: string;
  readonly version: string | undefined;
}

export type ExtensionVersions =
  | { readonly ok: true; readonly findings: Finding[] }
  | { readonly ok: false; readonly reason: string };

/** The tracked paths of the organization extensions directory in the index (`git ls-files`), or undefined on a git failure. */
function trackedPaths(orgDir: string): Set<string> | undefined {
  const listed = git(orgDir, ["ls-files", "-z", "--", EXTENSIONS_DIR]);
  if (listed.failed) return undefined;
  return new Set(
    listed.stdout
      .toString("utf8")
      .split("\0")
      .filter((entry) => entry !== ""),
  );
}

/** Whether `rel` is not on disk any more (a deleted path); a path that exists, as a file or otherwise, is not deleted. */
function absent(orgDir: string, rel: string): boolean {
  return lstatIfPresent(path.join(orgDir, rel)) === undefined;
}

/**
 * The `version-not-bumped` findings of the selected extensions against `sha` (spec 0332 R8). The selected extensions are judged
 * here; their names and versions come from the model.
 */
export function extensionVersionFindings(
  orgDir: string,
  sha: string,
  selected: readonly JudgedExtension[],
): ExtensionVersions {
  if (selected.length === 0) return { ok: true, findings: [] };
  const beneath = (file: string): boolean => selected.some((ext) => file.startsWith(`${ext.rel}/`));
  const scope: ChangeScope = {
    pathspec: EXTENSIONS_DIR,
    governed: beneath,
    reason: EXTENSION_SCOPE_REASON,
  };
  const modified = modifiedFiles(orgDir, sha, scope);
  if (!modified.ok) return { ok: false, reason: modified.reason };
  const base = baseBlobs(orgDir, sha, EXTENSIONS_DIR);
  if (base === undefined) return { ok: false, reason: "git ls-tree of the base failed" };
  const tracked = trackedPaths(orgDir);
  if (tracked === undefined)
    return { ok: false, reason: "git ls-files of the organization extensions failed" };
  for (const file of tracked) {
    if (beneath(file) && ambiguousName(file)) return { ok: false, reason: EXTENSION_SCOPE_REASON };
  }

  const changed = new Set<string>(modified.files);
  for (const file of base.keys()) if (beneath(file) && absent(orgDir, file)) changed.add(file);
  for (const file of tracked)
    if (beneath(file) && !base.has(file) && !absent(orgDir, file)) changed.add(file);

  const findings: Finding[] = [];
  for (const ext of selected) {
    const touched = [...changed].some((file) => file.startsWith(`${ext.rel}/`));
    if (!touched) continue;
    const file = `${ext.rel}/${MANIFEST_NAME}`;
    const before = baseFile(orgDir, sha, file);
    if (before.kind === "absent") continue;
    if (before.kind === "too-large") {
      findings.push({
        severity: "error",
        file,
        rule: "too-large",
        message: "its base extension.json is larger than 1 MiB; author check does not read it",
      });
      continue;
    }
    let baseVersion: unknown;
    try {
      baseVersion = (JSON.parse(before.text) as { version?: unknown }).version;
    } catch {
      continue;
    }
    if (typeof baseVersion !== "string") continue;
    if (ext.version !== undefined && ext.version !== baseVersion) continue;
    findings.push({
      severity: "error",
      file,
      rule: "version-not-bumped",
      message: `version must change from ${baseVersion} in this change; bump it (PATCH for a fix, MINOR for an addition, MAJOR for a breaking change)`,
    });
  }
  return { ok: true, findings };
}
