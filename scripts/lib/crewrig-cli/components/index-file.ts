// index-file.ts — the component index of the pinned version, and the pin of the organization directory (spec 0331 R6,
// R7, R12). The index is written by the release build (framework-release/component-index.ts) into the archive; this module
// reads it at run time. It does not import the build module: the archive does not ship it.

import fs from "node:fs";
import path from "node:path";

/** The index's path under the version root, with forward slashes; the same path the release build writes. */
export const COMPONENT_INDEX_FILE = "dist/reference/framework-components.json";

/** The organization's pin file, at the root of the organization directory; the template of the repository creates it. */
export const PIN_FILE = "crewrig.pin.json";

/** The list the command writes at the root of the organization directory (spec 0331 R1); `init` writes it too (R13). */
export const COMPONENTS_FILE = "CREWRIG-COMPONENTS.md";

export interface IndexedSource {
  readonly type: "skill" | "agent" | "command";
  readonly name: string;
  readonly source: string;
  readonly shipped: boolean;
}

export interface ComponentIndex {
  readonly version: string;
  readonly components: readonly IndexedSource[];
}

/** A problem that stops the list: the offending file, named, and the reason. */
export class IndexError extends Error {}

const TYPES = ["skill", "agent", "command"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read the index of `versionRoot`. Throws an `IndexError` that names the file when it is absent, is not JSON, or does not
 * have the shape the release build writes.
 */
export function readComponentIndex(versionRoot: string): ComponentIndex {
  const file = path.join(versionRoot, ...COMPONENT_INDEX_FILE.split("/"));
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const why = code === "ENOENT" ? "is absent from the pinned version" : "cannot be read as JSON";
    throw new IndexError(`${COMPONENT_INDEX_FILE} ${why}; install that version again`);
  }
  if (!isRecord(doc) || doc["schema"] !== 1 || typeof doc["version"] !== "string")
    throw new IndexError(`${COMPONENT_INDEX_FILE} has no schema 1 version`);
  const list = doc["components"];
  if (!Array.isArray(list)) throw new IndexError(`${COMPONENT_INDEX_FILE} has no component list`);
  const components: IndexedSource[] = list.map((item) => {
    if (
      !isRecord(item) ||
      !TYPES.includes(item["type"] as (typeof TYPES)[number]) ||
      typeof item["name"] !== "string" ||
      typeof item["source"] !== "string" ||
      typeof item["shipped"] !== "boolean"
    )
      throw new IndexError(`${COMPONENT_INDEX_FILE} has an entry of an unknown shape`);
    return {
      type: item["type"] as IndexedSource["type"],
      name: item["name"],
      source: item["source"],
      shipped: item["shipped"],
    };
  });
  return { version: doc["version"], components };
}

/**
 * The problem with the pin of `orgDir`, or undefined. A pin that names another version than the pinned one would make the
 * links point at the wrong tag, so the command refuses it. A missing or unreadable pin is not checked here.
 */
export function pinProblem(orgDir: string, version: string): string | undefined {
  let pinned: unknown;
  try {
    pinned = JSON.parse(fs.readFileSync(path.join(orgDir, PIN_FILE), "utf8"));
  } catch {
    return undefined;
  }
  if (!isRecord(pinned) || typeof pinned["version"] !== "string") return undefined;
  if (pinned["version"] === version) return undefined;
  return `${PIN_FILE} names version ${pinned["version"]}, but the command runs version ${version}; run it from the pinned version`;
}
