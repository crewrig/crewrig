// specifiers.ts — the R11 scan of an organization extension (spec 0332 R10, R11): from the launched files, follow each literal
// relative module specifier, in the file that the launched file or a loaded file names it, until no new file is reached. A
// specifier that names a built-in module, or a file of the artifact, is accepted; one that names anything else is an error,
// or a warning when it sits in a `try` block or under a rejection handler. A computed specifier is a warning. A file is parsed,
// never run (spec 0332 R9): the parsing is done by a worker (specifiers-worker.ts), with acorn from the version root.
//
// The scan returns the files it loads beyond the listed ones. It is a check of what the files declare, not a proof that the
// artifact runs (spec 0332 R11): a file read without a specifier, or a name that a minifier renames, is not seen.

import fs from "node:fs";
import path from "node:path";
import { isBuiltin } from "node:module";
import { Worker } from "node:worker_threads";

import { linkedPrefix } from "../../../packaging/tree-walk.ts";
import type { Finding } from "../output.ts";
import {
  cjsTarget,
  esmTarget,
  isRelative,
  namesDirectoryOfExtension,
  type Lookup,
} from "./resolve.ts";
import type { ParseReply, Request } from "./specifiers-worker.ts";

/** The bound of one parsed file (spec 0332 R11): a larger file is an error, not read. */
export const MAX_PARSED_BYTES = 16 * 1024 * 1024;

/** The files parsed as TypeScript: their types are stripped first. */
const TYPESCRIPT = new Set([".ts", ".mts", ".cts"]);
/** The files that are not parsed: a data file or a native addon, packed and never read as source. */
const UNPARSED = new Set([".json", ".node", ".wasm"]);

/** Walk the extension directory into its lookup set: exact names, no link followed, node_modules left out. */
export function lookupOf(extDir: string): Lookup {
  const files = new Set<string>();
  const dirs = new Set<string>([""]);
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(extDir, rel), { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name === "node_modules") continue;
      const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        dirs.add(child);
        walk(child);
      } else if (entry.isFile()) {
        files.add(child);
      }
    }
  };
  walk("");
  return { files, dirs };
}

export interface ScanInput {
  /** The extension directory on disk. */
  readonly extDir: string;
  /** The rel path prefix of the findings, `extensions/org/<name>`. */
  readonly prefix: string;
  readonly lookup: Lookup;
  /** The launched files that exist, relative to the extension directory. */
  readonly launched: readonly string[];
  /** The listed files (tree-files.ts), which are packed whatever the scan finds. */
  readonly listed: ReadonlySet<string>;
  /** The acorn ESM build of the version root (`dist/vendor/acorn/acorn.mjs`). */
  readonly acorn: string;
}

export interface Scan {
  /** The files the launched files load, beyond the launched ones, in a sorted list. Launched files are not repeated here. */
  readonly loaded: readonly string[];
  readonly findings: readonly Finding[];
}

/** The parser: one worker per scan, parsing one text at a time. */
class Parser {
  private worker: Worker | undefined;
  private failure: string | undefined;
  private next = 0;
  private readonly pending = new Map<number, (reply: ParseReply) => void>();

  private readonly acorn: string;

  constructor(acorn: string) {
    this.acorn = acorn;
  }

  parse(text: string, typescript: boolean): Promise<ParseReply> {
    if (this.failure !== undefined) return Promise.resolve({ ok: false, message: this.failure });
    this.worker ??= this.start();
    const id = this.next;
    this.next += 1;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker?.postMessage({ id, text, typescript });
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL("./specifiers-worker.ts", import.meta.url), {
      workerData: { acorn: this.acorn },
      execArgv: [
        "--disable-warning=ExperimentalWarning",
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      ],
    });
    worker.on("message", (message: { id: number } & ParseReply) => {
      const resolve = this.pending.get(message.id);
      this.pending.delete(message.id);
      resolve?.(message);
    });
    const fail = (reason: string): void => {
      this.failure = `the parser stopped (${reason})`;
      for (const resolve of this.pending.values()) resolve({ ok: false, message: this.failure });
      this.pending.clear();
    };
    worker.on("error", (error: Error) => fail(error.message));
    worker.on("exit", (code) => {
      if (code !== 0) fail(`exit code ${code}`);
    });
    return worker;
  }

  async close(): Promise<void> {
    await this.worker?.terminate();
  }
}

/** The lookups and the messages of one scan, with the queue of the files still to read. */
export async function scanExtension(input: ScanInput): Promise<Scan> {
  const findings: Finding[] = [];
  const loaded = new Set<string>();
  const queue: string[] = [];
  const reached = new Set<string>(input.launched);
  const parsed = new Set<string>();
  const packed = (rel: string): boolean => input.listed.has(rel) || reached.has(rel);
  const parser = new Parser(input.acorn);
  const finding = (
    file: string,
    line: number | undefined,
    severity: Finding["severity"],
    message: string,
  ): void => {
    findings.push({
      severity,
      file: `${input.prefix}/${file}`,
      ...(line === undefined ? {} : { line }),
      rule: "specifier",
      message,
    });
  };
  const add = (rel: string): void => {
    if (reached.has(rel)) return;
    reached.add(rel);
    loaded.add(rel);
    queue.push(rel);
  };
  const readText = (rel: string): string | undefined => {
    try {
      return fs.readFileSync(path.join(input.extDir, rel), "utf8");
    } catch {
      return undefined;
    }
  };
  const handle = (from: string, request: Request): void => {
    if (request.kind === "computed") {
      finding(
        from,
        request.line,
        "warning",
        `${request.load} is computed at run time, so the file it loads is not checked`,
      );
      return;
    }
    const spec = request.spec;
    if (isBuiltin(spec)) return;
    // Node.js resolves an import.meta.resolve of a directory of the extension without a file check (review i2-F1).
    if (
      request.kind === "meta" &&
      isRelative(spec) &&
      namesDirectoryOfExtension(from, spec, input.lookup)
    ) {
      return;
    }
    const severity: Finding["severity"] = request.guarded ? "warning" : "error";
    if (!isRelative(spec)) {
      finding(
        from,
        request.line,
        severity,
        `${spec} is neither a module built into Node.js nor a file beneath the extension; bundle a dependency into the entry point, or write a relative path`,
      );
      return;
    }
    const result =
      request.kind === "cjs"
        ? cjsTarget(from, spec, input.lookup, readText)
        : esmTarget(from, spec, input.lookup);
    if (!result.ok) {
      // A target beneath a link is named as such: the link is never followed, and the file is not built (spec 0320 R11).
      const target = path.posix.normalize(
        path.posix.join(path.posix.dirname(from), spec.replace(/[?#].*$/s, "")),
      );
      const link =
        isRelative(spec) && !target.startsWith("..")
          ? linkedPrefix(input.extDir, target)
          : undefined;
      const reason =
        link === undefined
          ? `${result.reason}; the artifact does not hold it`
          : `it lies beneath ${link}, a link that is not followed`;
      finding(from, request.line, severity, `${spec}: ${reason}`);
      return;
    }
    add(result.rel);
    if (result.extra !== undefined) add(result.extra);
  };
  try {
    for (const rel of input.launched) queue.push(rel);
    while (queue.length > 0) {
      const rel = queue.shift() ?? "";
      const extension = path.posix.extname(rel);
      if (UNPARSED.has(extension)) continue;
      const abs = path.join(input.extDir, rel);
      const size = fs.statSync(abs).size;
      if (size > MAX_PARSED_BYTES) {
        finding(
          rel,
          undefined,
          "error",
          "is larger than 16 MiB; author check does not parse a file that large",
        );
        continue;
      }
      const reply = await parser.parse(fs.readFileSync(abs, "utf8"), TYPESCRIPT.has(extension));
      if (!reply.ok) {
        finding(rel, undefined, "error", `does not load as Node.js code: ${reply.message}`);
        continue;
      }
      parsed.add(rel);
      for (const request of reply.requests) handle(rel, request);
    }
  } finally {
    await parser.close();
  }
  // A packed script whose nearest package.json is not packed may be read as the other module kind (Node.js).
  for (const rel of [...parsed].sort()) {
    const nearest = nearestPackage(rel, input.lookup);
    if (nearest !== undefined && !packed(nearest)) {
      finding(
        rel,
        undefined,
        "warning",
        `the nearest package.json, ${nearest}, is not in the artifact, so Node.js may read this file as the other module kind`,
      );
    }
  }
  return { loaded: [...loaded].sort(), findings };
}

/** The package.json that governs `rel`: the nearest one in its directory or above, within the extension. */
function nearestPackage(rel: string, lookup: Lookup): string | undefined {
  let dir = path.posix.dirname(rel);
  for (;;) {
    const candidate = dir === "." || dir === "" ? "package.json" : `${dir}/package.json`;
    if (lookup.files.has(candidate)) return candidate;
    if (dir === "." || dir === "") return undefined;
    dir = path.posix.dirname(dir);
  }
}
