// lock-file.ts — the lock of the organization extensions (spec 0332 R5, R7): `extensions/org/crewrig-extensions.lock.json`, the only
// statement of which published artifact colleagues receive. An absent lock means that nothing is published and is not an error.
// A finding about one entry names the entry, so that `pack` and `lock` can leave the entries they do not select out of their
// refusal (spec 0332 R12). A shape finding is about the file as a whole and does block.

import fs from "node:fs";
import path from "node:path";

import { parseJson } from "../../../extension/json-ordered.ts";
import { writeJsonText } from "../../../extension/json-write.ts";
import type { JsonValue } from "../../../extension/types.ts";
import { linkOn, symlinkFinding } from "../components.ts";
import type { Finding } from "../output.ts";
import { LOCK_FILE, regularFileAt } from "./model.ts";

/** The members of an entry, exactly (spec 0332 R5). */
const ENTRY_MEMBERS: readonly string[] = ["version", "tag", "asset", "sha256"];
/** The members of the lock, exactly (spec 0332 R5). */
const LOCK_MEMBERS: readonly string[] = ["schemaVersion", "extensions"];

export interface LockState {
  /** Whether the lock file exists. */
  readonly present: boolean;
  /** Findings about the file as a whole: unreadable, not an object, a wrong schema, a member the spec does not name. */
  readonly shape: readonly Finding[];
  /** Every entry of the lock, raw, by name (an entry that is not an object is kept too, so that `lock` leaves it as it is). */
  readonly entries: ReadonlyMap<string, JsonValue>;
  /** The findings of each entry, by name (R7). */
  readonly entryFindings: ReadonlyMap<string, readonly Finding[]>;
}

function shapeError(message: string): Finding {
  return { severity: "error", file: LOCK_FILE, rule: "lock", message };
}

function isObjectValue(value: JsonValue | undefined): value is Map<string, JsonValue> {
  return value instanceof Map;
}

/** The findings of one entry of the lock: its members, its tag, asset and digest, and the version it names (R5, R7). */
function entryFindingsOf(
  name: string,
  entry: JsonValue,
  declared: string | undefined,
  held: boolean,
): Finding[] {
  const file = LOCK_FILE;
  const out: Finding[] = [];
  const error = (message: string, severity: Finding["severity"] = "error"): void => {
    out.push({ severity, file, rule: "lock-entry", message: `${name}: ${message}` });
  };
  if (!isObjectValue(entry)) {
    error("is not an object with the members version, tag, asset and sha256");
    return out;
  }
  for (const member of ENTRY_MEMBERS) {
    if (typeof entry.get(member) !== "string") error(`has no ${member} text member`);
  }
  for (const member of entry.keys()) {
    if (!ENTRY_MEMBERS.includes(member)) error(`holds ${member}, which the spec does not name`);
  }
  const version = entry.get("version");
  const tag = entry.get("tag");
  const asset = entry.get("asset");
  const sha256 = entry.get("sha256");
  if (typeof version === "string") {
    if (tag !== undefined && tag !== `${name}-v${version}`)
      error(`tag ${JSON.stringify(tag)} is not ${name}-v${version}`);
    if (asset !== undefined && asset !== `${name}-${version}.tgz`)
      error(`asset ${JSON.stringify(asset)} is not ${name}-${version}.tgz`);
    if (held && declared !== undefined && version !== declared) {
      error(
        `names version ${version}, and the extension declares ${declared}; publication follows the change`,
        "warning",
      );
    }
  }
  if (typeof sha256 === "string" && !/^[0-9a-f]{64}$/.test(sha256)) {
    error("sha256 is not 64 lower-case hexadecimal characters");
  }
  if (!held)
    error(
      "no organization extension holds this name, so the entry is stale; author lock removes it",
    );
  return out;
}

/**
 * The lock of `orgDir` (spec 0332 R5, R7). `declared` maps each organization extension to its declared version (undefined when its
 * manifest is unreadable); a name that is absent from it is held by no extension.
 */
export function readLock(
  orgDir: string,
  declared: ReadonlyMap<string, string | undefined>,
): LockState {
  const link = linkOn(orgDir, LOCK_FILE);
  if (link !== undefined) {
    return {
      present: false,
      shape: [symlinkFinding(link)],
      entries: new Map(),
      entryFindings: new Map(),
    };
  }
  if (!regularFileAt(orgDir, LOCK_FILE)) {
    return { present: false, shape: [], entries: new Map(), entryFindings: new Map() };
  }
  let doc: JsonValue;
  try {
    doc = parseJson(fs.readFileSync(path.join(orgDir, LOCK_FILE), "utf8"), LOCK_FILE);
  } catch (error) {
    return {
      present: true,
      shape: [
        shapeError(`is not valid JSON: ${error instanceof Error ? error.message : String(error)}`),
      ],
      entries: new Map(),
      entryFindings: new Map(),
    };
  }
  if (!isObjectValue(doc)) {
    return {
      present: true,
      shape: [shapeError("must be a JSON object")],
      entries: new Map(),
      entryFindings: new Map(),
    };
  }
  const shape: Finding[] = [];
  const extra = [...doc.keys()].filter((key) => !LOCK_MEMBERS.includes(key));
  if (extra.length > 0)
    shape.push(shapeError(`holds ${extra.join(", ")}, which the spec does not name`));
  if (doc.get("schemaVersion") !== 1) shape.push(shapeError("schemaVersion must be the number 1"));
  const extensions = doc.get("extensions");
  const entries = new Map<string, JsonValue>();
  const entryFindings = new Map<string, readonly Finding[]>();
  if (!isObjectValue(extensions)) {
    shape.push(shapeError("extensions must be an object from name to entry"));
  } else {
    for (const [name, entry] of extensions) {
      entries.set(name, entry);
      const held = declared.has(name);
      entryFindings.set(name, entryFindingsOf(name, entry, declared.get(name), held));
    }
  }
  return { present: true, shape, entries, entryFindings };
}

/** The lock text of `entries`: sorted names, two-space JSON, a final line feed (spec 0332 R6). */
export function lockText(entries: ReadonlyMap<string, JsonValue>): string {
  const sorted = [...entries.keys()].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const extensions = new Map<string, JsonValue>();
  for (const name of sorted) extensions.set(name, entries.get(name) as JsonValue);
  return writeJsonText(
    new Map<string, JsonValue>([
      ["schemaVersion", 1],
      ["extensions", extensions],
    ]),
  );
}

/**
 * The entries of the lock text `text` (spec 0332 R5), by name, or undefined when the text is not a lock of that shape. `publish` reads
 * the lock of the default branch with it, to compare and never to write it.
 */
export function lockEntriesOf(text: string): Map<string, JsonValue> | undefined {
  let doc: JsonValue;
  try {
    doc = parseJson(text, LOCK_FILE);
  } catch {
    return undefined;
  }
  if (!isObjectValue(doc)) return undefined;
  const extensions = doc.get("extensions");
  return isObjectValue(extensions) ? new Map(extensions) : undefined;
}
