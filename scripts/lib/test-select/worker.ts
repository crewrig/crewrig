// worker.ts — the shadow computation of ci-paths-gate.ts, run on a worker thread (spec 0325 R1, R5).
//
// computeShadow(input) reads the head reference (readReference) and Taskfile tree, lists the tracked files,
// builds the graph (graph.ts), decides every capability (decide.ts), attributes the definition changes (base.ts)
// and lists the gaps (gaps.ts). Loaded as a Worker with workerData.testSelectShadow, it posts { ok, result } or
// { ok, error } once and ends. The main thread (lib/ci-paths-gate/shadow.ts) terminates it at the timeout.
//
// A failure of a base read is not an error: the decision of every capability is `all` (R6). A changed file
// that is in the fail-safe set is the same. Any other throw is an error the caller reports as shadow.error.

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
import { gapsOf } from "./gaps.ts";
import { buildGraph, closureOf } from "./graph.ts";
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
  decisions: Record<string, boolean>;
  files: Record<string, string[]>;
  reasons: Record<string, Reason[]>;
  gaps: Record<string, string[]>;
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

/** The shadow decision of every capability of the repository at `input.repo`. Throws on a builder failure. */
export function computeShadow(input: ShadowInput): ShadowResult {
  const { repo, changed } = input;
  const doc = readReference(repo).doc;
  const caps = readCapabilities(doc);
  const selects = readSelectFields(doc);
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
  const out: ShadowResult = { decisions: {}, files: {}, reasons: {}, gaps: {} };
  for (const s of specs) {
    const d = decided[s.id];
    if (d === undefined) continue;
    out.decisions[s.id] = d.selected;
    out.files[s.id] = d.files;
    out.reasons[s.id] = d.reasons;
    const gaps = gapsOf(closureOf(graph, s.entries), s.paths);
    if (gaps.length > 0) out.gaps[s.id] = gaps;
  }
  return out;
}

if (!isMainThread && parentPort !== null) {
  const data = workerData as { testSelectShadow?: boolean; input?: ShadowInput } | null;
  if (data?.testSelectShadow === true && data.input !== undefined) {
    const port = parentPort;
    try {
      port.postMessage({ ok: true, result: computeShadow(data.input) });
    } catch (e) {
      port.postMessage({
        ok: false,
        error: (e as Error).message.split("\n")[0] ?? "unknown error",
      });
    }
  }
}
