// record.ts — the record of the installed organization copies, one file per assistant, and the saved files (spec 0334 R8, R9). A record
// holds what is needed to tell an unchanged file from a changed, added or missing one without the artifact and without the organization
// directory: the name, the version, the artifact digest, the publication place, every location with its registration name, every file
// with its SHA-256, and the consent that was required, with what the extension declared (spec 0334 R11). The JSON is written with sorted keys
// and no timestamp, so a second install of the same
// artifact leaves it byte-identical. A record that cannot be read is named and left as it is (R8).

import fs from "node:fs";
import path from "node:path";

import type { ExtensionCli } from "../../runtime/families.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import { digestOf } from "./fetch.ts";
import { recordsDirOf, savedRootOf } from "./paths.ts";

export interface RecordedLocation {
  readonly path: string;
  /** The name the assistant knows the copy by: the plugin registration, or the extension name for a plain placement. */
  readonly registration: string;
}

export interface RecordedHook {
  readonly event: string;
  readonly command: string;
}

/**
 * A MCP server or a language server that an extension declares, with the command it launches (or the address it reaches), and the
 * environment it declares for that launch when it declares one (spec 0334 R11).
 */
export interface RecordedServer {
  readonly kind: "mcp" | "lsp";
  readonly name: string;
  readonly launch: string;
  readonly env?: Readonly<Record<string, string>>;
}

/** What an extension declares that runs code: its hooks and its servers, as the manifest names them (spec 0334 R11). */
export interface RecordedDeclared {
  readonly hooks: readonly RecordedHook[];
  readonly servers: readonly RecordedServer[];
}

export interface RecordedConsent {
  /** True for every organization copy: its consent was asked for, or given by the caller, and never assumed (spec 0334 R11). */
  readonly required: boolean;
  readonly declared: RecordedDeclared;
}

export interface RecordedCopy {
  readonly version: string;
  readonly artifactSha256: string;
  readonly publication: {
    readonly forge: string;
    readonly host: string;
    readonly repository: string;
  };
  readonly locations: readonly RecordedLocation[];
  /** False when the flow cannot know where the assistant keeps the copy (spec 0334 R8): it is then never reported as unchanged. */
  readonly checkable: boolean;
  /** Every file of the installed copy, relative to the copy, with its SHA-256. */
  readonly files: Readonly<Record<string, string>>;
  readonly consent: RecordedConsent;
}

export interface AssistantRecord {
  readonly assistant: ExtensionCli;
  readonly extensions: Readonly<Record<string, RecordedCopy>>;
}

/** The copy `record` holds for `name`. Only its own entries count: a name such as `constructor` is also a member of every object. */
export function copyIn(
  record: AssistantRecord | undefined,
  name: string,
): RecordedCopy | undefined {
  return record !== undefined && Object.hasOwn(record.extensions, name)
    ? record.extensions[name]
    : undefined;
}

/** The path of the record of `cli`. */
export function recordPathOf(home: string, cli: ExtensionCli): string {
  return path.join(recordsDirOf(home), `${cli}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function copyOf(value: unknown): RecordedCopy | undefined {
  if (!isRecord(value)) return undefined;
  const { version, artifactSha256, publication, locations, checkable, files, consent } = value;
  if (typeof version !== "string" || typeof artifactSha256 !== "string") return undefined;
  if (!isRecord(publication) || typeof checkable !== "boolean") return undefined;
  if (!Array.isArray(locations) || !isRecord(files) || !isRecord(consent)) return undefined;
  if (typeof consent.required !== "boolean" || !isRecord(consent.declared)) return undefined;
  const { hooks, servers } = consent.declared;
  if (!Array.isArray(hooks) || !Array.isArray(servers)) return undefined;
  const places = locations.every(
    (item) =>
      isRecord(item) && typeof item.path === "string" && typeof item.registration === "string",
  );
  const fileMap = Object.values(files).every((digest) => typeof digest === "string");
  const hookList = hooks.every(
    (item) => isRecord(item) && typeof item.event === "string" && typeof item.command === "string",
  );
  const serverList = servers.every(
    (item) =>
      isRecord(item) &&
      (item.kind === "mcp" || item.kind === "lsp") &&
      typeof item.name === "string" &&
      typeof item.launch === "string" &&
      (item.env === undefined ||
        (isRecord(item.env) &&
          Object.values(item.env).every((value) => typeof value === "string"))),
  );
  if (!places || !fileMap || !hookList || !serverList) return undefined;
  if (
    typeof publication.forge !== "string" ||
    typeof publication.host !== "string" ||
    typeof publication.repository !== "string"
  ) {
    return undefined;
  }
  return {
    version,
    artifactSha256,
    publication: {
      forge: publication.forge,
      host: publication.host,
      repository: publication.repository,
    },
    locations: locations as RecordedLocation[],
    checkable,
    files: files as Record<string, string>,
    consent: {
      required: consent.required,
      declared: { hooks: hooks as RecordedHook[], servers: servers as RecordedServer[] },
    },
  };
}

/**
 * The record of `cli`: undefined when there is none, the record when it reads, or a message when the file exists and cannot be read
 * (spec 0334 R8, whose run then exits 1 before any write for that assistant).
 */
export function readRecord(home: string, cli: ExtensionCli): Outcome<AssistantRecord | undefined> {
  const file = recordPathOf(home, cli);
  if (!fs.existsSync(file)) return { ok: true, value: undefined };
  const named = `the record of ${cli} (${file})`;
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { ok: false, message: `${named} cannot be read; it is left as it is` };
  }
  if (!isRecord(doc) || doc["assistant"] !== cli || !isRecord(doc["extensions"])) {
    return { ok: false, message: `${named} has an unexpected shape; it is left as it is` };
  }
  const extensions: Record<string, RecordedCopy> = {};
  for (const [name, value] of Object.entries(doc["extensions"])) {
    const copy = copyOf(value);
    if (copy === undefined)
      return { ok: false, message: `${named} has an unexpected entry ${name}` };
    extensions[name] = copy;
  }
  return { ok: true, value: { assistant: cli, extensions } };
}

/** JSON with every object's keys sorted, two-space indented and a final line feed: the same value always gives the same bytes. */
export function sortedJson(value: unknown): string {
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (isRecord(item)) {
      return Object.fromEntries(
        Object.keys(item)
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
          .map((key) => [key, sort(item[key])]),
      );
    }
    return item;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

/** Write the record of `cli` atomically: a temporary file beside it, renamed over it. */
export function writeRecord(home: string, record: AssistantRecord): void {
  const file = recordPathOf(home, record.assistant);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(
      temp,
      sortedJson({ assistant: record.assistant, extensions: record.extensions }),
      {
        flag: "wx",
      },
    );
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/**
 * The relative `/` path of the first link or special file under `dir`, or undefined when there is none. The flow checks it before any write,
 * so that a copy that holds one is named, not met by the throw of `hashTree` (spec 0334 R8, R10).
 */
export function linkIn(dir: string, rel = ""): string | undefined {
  if (!fs.existsSync(path.join(dir, rel))) return undefined;
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      const inside = linkIn(dir, child);
      if (inside !== undefined) return inside;
    } else if (!entry.isFile()) return child;
  }
  return undefined;
}

/** The SHA-256 of every regular file under `dir`, keyed by its relative `/` path. A link is a finding for the caller, and is refused here. */
export function hashTree(dir: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(path.join(dir, rel))) return out;
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) Object.assign(out, hashTree(dir, child));
    else if (entry.isFile()) out[child] = digestOf(fs.readFileSync(path.join(dir, child)));
    else throw new Error(`${child} is a link or a special file, which a copy does not hold`);
  }
  return out;
}

/** The files of `current` that differ from the record, or that the record does not hold (R9); a missing file is not saved. */
export function changedFiles(
  current: Readonly<Record<string, string>>,
  recorded: Readonly<Record<string, string>> | undefined,
): string[] {
  return Object.keys(current)
    .filter((rel) => recorded === undefined || recorded[rel] !== current[rel])
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Save files of a copy under `saved/<n>/<cli>/<name>/`, a new numbered directory each time, so that an earlier save is never overwritten
 * (spec 0334 R9). Returns the directory, which the caller names on one line.
 */
export function saveFiles(
  home: string,
  cli: ExtensionCli,
  name: string,
  copyDir: string,
  rels: readonly string[],
): Outcome<string> {
  const root = savedRootOf(home);
  fs.mkdirSync(root, { recursive: true });
  const numbers = fs
    .readdirSync(root)
    .map((entry) => /^(\d+)$/.exec(entry))
    .flatMap((match) => (match === null ? [] : [Number(match[1])]));
  const next = numbers.length === 0 ? 1 : Math.max(...numbers) + 1;
  const target = path.join(root, String(next), cli, name);
  for (const rel of rels) {
    const file = path.join(target, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(copyDir, ...rel.split("/")), file);
  }
  return { ok: true, value: target };
}
