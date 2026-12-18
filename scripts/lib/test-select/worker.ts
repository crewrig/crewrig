// worker.ts — the shadow computation of ci-paths-gate.ts, run on a worker thread (spec 0325 R1, R5).
//
// computeShadow(input) reads the head reference (readReference) and Taskfile tree, lists the tracked files,
// builds the graph (graph.ts), decides every capability (decide.ts), attributes the definition changes (base.ts)
// and counts the gaps (gaps.ts). Loaded as a Worker with workerData.testSelectShadow, it posts { ok, result } or
// { ok, error } once and ends. The main thread (lib/ci-paths-gate/shadow.ts) terminates it at the timeout.
// The result is the stdout size budget of the shadow block (under 200 KB on a typical pull request): `files`
// only for the selected capabilities, `gaps` as a count; the full gap listing is gaps.ts gapListing.
//
// A failure of a base read is not an error: the decision of every capability is `all` (R6). A changed file
// that is in the fail-safe set is the same. A builder that throws is fail-safe too (R5): shadowOrFailSafe
// returns every capability selected with reason `fail-safe`, the capabilities read before the throw, and the
// first line of the error, which the caller reports as shadow.error. Only a timeout abandons the shadow.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isMainThread, parentPort, workerData } from "node:worker_threads";

import { readCapabilities, readReference } from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import { loadTaskfileTree } from "../taskfile-tree.ts";
import { definitionChanged } from "./base.ts";
import { decideShadow, type CapSpec, type Reason } from "./decide.ts";
import { entriesOf } from "./entries.ts";
import { gapListing } from "./gaps.ts";
import { buildGraph } from "./graph.ts";
import { isFailSafePath } from "./machinery.ts";

/** The changed files of the pull request, or the reason they cannot be computed. */
export type ChangedInput = { files: string[] } | { reason: string };

export interface ShadowInput {
  /** The repository root (REPO_DIR). */
  repo: string;
  changed: ChangedInput;
}

/** The shadow block of ci-paths-gate.ts, minus its error. */
export interface ShadowResult {
  /** The decision of every capability. */
  decisions: Record<string, boolean>;
  /** The entries to run, for each selected capability only: the list, or "all" when it is every entry. */
  files: Record<string, string[] | "all">;
  /** The reasons of every capability (decide.ts). */
  reasons: Record<string, Reason[]>;
  /** The number of closure files its `paths:` miss, for each capability that has some. */
  gaps: Record<string, number>;
}

/** A capability as the fail-safe block needs it: its id, and whether it carries no `select` (unaudited). */
export interface CapRef {
  id: string;
  unaudited: boolean;
}

/** The first line of an error message, or a fixed text when it has none. */
const firstLine = (e: unknown): string =>
  ((e as Error).message ?? "").split("\n")[0] || "unknown error";

/** The capabilities of a repository and their audit status, read from its reference (this thread). */
export function capsOf(repo: string): CapRef[] {
  const doc = readReference(repo).doc;
  const selects = readSelectFields(doc);
  return readCapabilities(doc).map((c) => ({
    id: c.id,
    unaudited: selects.get(c.id) === undefined,
  }));
}

/** The block of a builder that threw (R5): every capability selected with reason `fail-safe`, all its files. */
export function failSafeBlock(caps: readonly CapRef[]): ShadowResult {
  const out: ShadowResult = { decisions: {}, files: {}, reasons: {}, gaps: {} };
  for (const c of caps) {
    out.decisions[c.id] = true;
    out.files[c.id] = "all";
    out.reasons[c.id] = c.unaudited ? ["fail-safe", "unaudited"] : ["fail-safe"];
  }
  return out;
}

/** The tracked files of the repository, POSIX and repository-relative. */
function trackedFiles(repo: string): string[] {
  const out = execFileSync("git", ["ls-files"], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  return out.split("\n").filter((f) => f !== "");
}

/** A tracked file's text from the working tree, or undefined when it cannot be read. */
function readText(repo: string, file: string): string | undefined {
  try {
    return fs.readFileSync(path.join(repo, file), "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The shadow decision of every capability of the repository at `input.repo`. Throws on a builder failure.
 * `onCaps` receives the capabilities as soon as they are read, so a throw after that still knows them.
 */
export function computeShadow(input: ShadowInput, onCaps?: (caps: CapRef[]) => void): ShadowResult {
  const { repo, changed } = input;
  const doc = readReference(repo).doc;
  const caps = readCapabilities(doc);
  const selects = readSelectFields(doc);
  onCaps?.(caps.map((c) => ({ id: c.id, unaudited: selects.get(c.id) === undefined })));
  const tree = loadTaskfileTree(repo);
  const tracked = trackedFiles(repo);
  const graph = buildGraph(tracked, (f) => readText(repo, f));
  const files = "files" in changed ? changed.files : [];
  let failSafe = "reason" in changed || files.some(isFailSafePath);
  const specs: CapSpec[] = caps.map((c) => {
    const globs = c.triggers.filter((t) => t.paths.length > 0);
    const pr = globs.findLast((t) => t.kind === "pull-request");
    return {
      id: c.id,
      entries: entriesOf(tree, c.id, tracked),
      paths: pr?.paths ?? [],
      reads: selects.get(c.id)?.reads,
    };
  });
  let definition = new Set<string>();
  if (!failSafe) {
    try {
      definition = definitionChanged({
        repo,
        changed: files,
        caps: specs,
        head: tree,
        readHead: (f) => readText(repo, f),
      });
    } catch {
      failSafe = true;
    }
  }
  const decided = decideShadow({ graph, caps: specs, changed: files, failSafe, definition });
  const listing = gapListing(graph, specs);
  const out: ShadowResult = { decisions: {}, files: {}, reasons: {}, gaps: {} };
  for (const s of specs) {
    const d = decided[s.id];
    if (d === undefined) continue;
    out.decisions[s.id] = d.selected;
    out.reasons[s.id] = d.reasons;
    if (d.selected) out.files[s.id] = d.files.length === s.entries.length ? "all" : d.files;
    const gaps = listing[s.id]?.length ?? 0;
    if (gaps > 0) out.gaps[s.id] = gaps;
  }
  return out;
}

/**
 * The shadow of a builder, or on a throw the fail-safe block of the capabilities read before it (R5), with the
 * first line of the error. Throws only when the fail-safe block cannot be built either.
 */
export function shadowOrFailSafe(input: ShadowInput): { result: ShadowResult; error?: string } {
  let caps: CapRef[] = [];
  try {
    return {
      result: computeShadow(input, (found) => {
        caps = [...found];
      }),
    };
  } catch (e) {
    return { result: failSafeBlock(caps), error: firstLine(e) };
  }
}

if (!isMainThread && parentPort !== null) {
  const data = workerData as { testSelectShadow?: boolean; input?: ShadowInput } | null;
  if (data?.testSelectShadow === true && data.input !== undefined) {
    const port = parentPort;
    try {
      const { result, error } = shadowOrFailSafe(data.input);
      port.postMessage({ ok: true, result, ...(error === undefined ? {} : { error }) });
    } catch (e) {
      port.postMessage({ ok: false, error: firstLine(e) });
    }
  }
}
