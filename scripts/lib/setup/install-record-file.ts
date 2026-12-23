// install-record-file.ts — the file of the install record, `~/.crewrig/install-records/<cli>.json` (spec 0315 delta-04
// R25): its path, the shape of a recorded placement, and the read and the write. A record that is not of the shape below
// is read as empty, so a damaged record never removes anything. Split from install-record.ts, which notes the placements
// of a run, to keep both under the setup line limit.

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { Cli, Io } from "./context.ts";
import { CLAUDE_JSON, placementKey } from "./install-record.ts";
import type { Placement } from "./install-record.ts";
import {
  isHookCopy,
  isHookEntry,
  isLegacyEntry,
  isWrittenEntry,
  isWrittenPath,
} from "./install-record-shapes.ts";

/** The CLI home directories a record's paths may name, by CLI (the first segment of every path). */
const CLI_ROOTS: Readonly<Record<Cli, string>> = {
  claude: ".claude",
  gemini: ".gemini",
  copilot: ".copilot",
  antigravity: ".gemini",
};

/** The server-name rule of `claude mcp add` arguments (org-mcp-claude-argv.ts), for a name that is spawned. */
const SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** `~/.crewrig/install-records/<cli>.json`. */
export function recordFile(home: string, cli: Cli): string {
  return path.join(home, ".crewrig", "install-records", `${cli}.json`);
}

/** A relative path with `/` separators, no empty, `.`, `..` or drive segment, no backslash and no control character. */
export function isPlainRelative(rel: unknown): rel is string {
  if (typeof rel !== "string" || rel === "" || /[\\:\u0000-\u001f]/.test(rel)) return false;
  return rel.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/** Whether `rel` lies at least `depth` segments deep under the CLI's own home directory. */
function underCliRoot(cli: Cli, rel: unknown, depth: number): rel is string {
  if (!isPlainRelative(rel)) return false;
  const segments = rel.split("/");
  return segments[0] === CLI_ROOTS[cli] && segments.length >= depth;
}

/** An organization-relative source: an overlay file of R16, or an entry of either tier. */
function isSource(source: unknown): boolean {
  if (source === "AGENTS.org.md" || source === "mcp-servers.org.json") return true;
  if (!isPlainRelative(source)) return false;
  const segments = source.split("/");
  return (
    segments[0] === "artifacts" &&
    ["community", "org"].includes(segments[1] ?? "") &&
    segments.length >= 4
  );
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && !/[\u0000-\u001f]/.test(value);

/**
 * Whether one element of `placements` has a shape for `cli`. The reader (`read`) also takes the legacy entry shapes of
 * spec 0315 delta-10 R47; the writer (`write`) takes only the shapes the run writes.
 */
function isPlacement(cli: Cli, value: unknown, mode: "read" | "write"): value is Placement {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  if (typeof p["sha256"] !== "string" || !SHA256.test(p["sha256"]) || !isSource(p["source"]))
    return false;
  // Beyond the syntax, only the shapes the run writes (install-record-shapes.ts, security pass S2).
  // The copy and the wiring entry of an organization hook (spec 0324 R14, R17).
  if (p["kind"] === "hook")
    return (
      p["type"] === "entry" &&
      isHookEntry(cli, {
        file: p["file"],
        event: p["event"],
        key: p["key"],
        name: p["name"],
        source: p["source"],
      })
    );
  if (p["kind"] === "path" && p["type"] === "dir" && isPlainRelative(p["path"]))
    if (isHookCopy(cli, p["path"], p["source"] as string)) return true;
  if (p["kind"] === "path")
    return (
      (p["type"] === "file" || p["type"] === "dir") &&
      underCliRoot(cli, p["path"], 2) &&
      isWrittenPath(cli, p["path"])
    );
  if (p["kind"] !== "entry" || p["type"] !== "entry") return false;
  const { file, key, name } = p;
  if (!isText(key) || !isText(name) || typeof file !== "string") return false;
  if (p["sourceEntry"] !== undefined && !isText(p["sourceEntry"])) return false;
  const legacy = mode === "read" && isLegacyEntry(cli, file, key, name);
  if (!isWrittenEntry(cli, file, key, name) && !legacy) return false;
  if (cli === "claude" && file === CLAUDE_JSON)
    return key === "mcpServers" && SERVER_NAME.test(name);
  return underCliRoot(cli, file, 2) && file.endsWith(".json");
}

/**
 * The placements of the record of `cli`. An absent record is the empty list (a first run). A record that is not
 * JSON or not of the expected shape is the empty list too, with one line naming the file: it never removes anything.
 */
export function readRecord(home: string, cli: Cli, io: Pick<Io, "err">): Placement[] {
  const file = recordFile(home, cli);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    text = "";
  }
  try {
    const doc = JSON.parse(text) as Record<string, unknown>;
    const list = doc["placements"];
    if (doc["version"] === 1 && doc["cli"] === cli && Array.isArray(list))
      if (list.every((p) => isPlacement(cli, p, "read"))) return list as Placement[];
  } catch {
    // reported below
  }
  io.err(
    `  WARNING: the install record ${escapeControl(file)} is unreadable or not of the expected shape; it is treated as empty and nothing is removed.`,
  );
  return [];
}

/**
 * Write the record of `cli` atomically (a temporary file beside it, renamed onto it). A placement `readRecord` would
 * refuse is left out; a legacy entry (R47) is carried over from `previous` under the same key, never created.
 */
export function writeRecord(
  home: string,
  cli: Cli,
  placements: readonly Placement[],
  previous: readonly Placement[] = [],
): void {
  const file = recordFile(home, cli);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const carried = new Set(previous.map(placementKey));
  const sorted = placements
    .filter(
      (p) =>
        isPlacement(cli, p, "write") ||
        (carried.has(placementKey(p)) && isPlacement(cli, p, "read")),
    )
    .sort((a, b) => (placementKey(a) < placementKey(b) ? -1 : 1));
  const text = `${JSON.stringify({ version: 1, cli, placements: sorted }, null, 2)}\n`;
  const temp = path.join(path.dirname(file), `.${cli}.json.${randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
