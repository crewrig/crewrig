// gap-classes.ts — the edge rule of the glob gap listing (#2431). Pure: the file text comes through a `read`
// function and nothing touches the disk. gap-globs.ts turns the closures into `paths:` globs; this module decides
// which literal of a file expands the closure and which one only names its target.
//
// The edges of a file, all of them expanding (their target's own edges are followed): a relative static, side-effect,
// dynamic or require specifier (scan.ts, resolved as graph.ts resolves it); a `// test-select: loads` declaration; a
// shell or Python path token (scanRaw). A string literal that names a source file expands ONLY when its target is a
// runnable entry (ENTRY_RE) AND a call matching CALL_RE sits in the window of the literal: the lines from 4 before the
// literal's line to 3 after it (1-based lines L-4 to L+3, both included, lines L-5..L+2 of the array). Any other
// literal NAMES its target: the target is in the closure, its own edges are not followed. A pair written in
// edge-overrides.txt (`source -> target`) is named even when the window holds a call. A literal whose value holds `*`
// is no edge: it is a wildcard value (class W when rooted at a repository directory, the ledger otherwise), except a
// declared wide site (a template naming 50 files or more with a `// test-select: loads` marker, spec 0325 R3): its
// declared globs are expanding edges and it is no wildcard value (#2506).
//
// closureOfEntries(ctx, entries) is the closure of a capability's entries: the expanded files, and the named targets of
// the expanded files. chain(file) is the shortest chain from an entry to the file over expanding edges, the named
// last hop included (replay-graph.ts chainTo, over facts that expose a file's edges only once it is expanded).

import { globToRegExp } from "../glob-engine.ts";
import { literalEdges, type FileFacts } from "./graph.ts";
import { chainTo, closureFrom } from "./replay-graph.ts";
import { indexFiles, resolveCjs, resolveEsm, resolveLiteral, type FileIndex } from "./resolve.ts";
import { scanRaw, scanSource } from "./scan.ts";

/** The lines before a literal's line that the window holds (the v3-F1 window: 4 before, 3 after). */
export const WINDOW_BEFORE = 4;
export const WINDOW_AFTER = 3;

/** A runnable entry: a script, hook or shell or Python file a call can run (the target side of an expansion). */
export const ENTRY_RE =
  /^(?:scripts\/[^/]+\.(?:ts|js|mjs)|hooks\/[^/]+\.(?:ts|js|sh)|artifacts\/.*\/scripts\/[^/]+\.(?:ts|py|sh|js)|.*\.(?:sh|py))$/;

/** A call that runs a child process or the interpreter (the source side of an expansion). */
export const CALL_RE =
  /\b(spawnSync|spawn|execFileSync|execFile|execSync|exec|fork)\s*\(|process\.execPath|\brunNode\w*\s*\(|\bnodeRun\w*\s*\(/;

const JS_TS = /\.(?:ts|mts|cts|js|mjs|cjs)$/;
const SHELL_PY = /\.(?:sh|py)$/;

/** True when a repository-relative path is a runnable entry (ENTRY_RE). */
export function isRunnableEntry(file: string): boolean {
  return ENTRY_RE.test(file);
}

/** True when a call of CALL_RE sits in the window of a literal on 1-based `line` (lines line-4 .. line+3). */
export function callInWindow(lines: readonly string[], line: number): boolean {
  const from = Math.max(0, line - 1 - WINDOW_BEFORE);
  const to = Math.min(lines.length, line + WINDOW_AFTER);
  return CALL_RE.test(lines.slice(from, to).join("\n"));
}

/** One line of edge-overrides.txt: a pair that is named, not expanded, and the reason. */
export interface Override {
  source: string;
  target: string;
  reason: string;
  /** 1-based line of the file. */
  line: number;
}

const PAIR = /^(\S+) -> (\S+)$/;

/**
 * The overrides of edge-overrides.txt: one `source -> target # reason` per line; blank lines and lines starting with
 * `#` are skipped. Throws on a line without a pair or without a reason, so an override cannot exist unexplained.
 */
export function parseOverrides(text: string): Override[] {
  const out: Override[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const cut = line.indexOf(" # ");
    const pair = PAIR.exec(cut < 0 ? line : line.slice(0, cut).trim());
    const reason = cut < 0 ? "" : line.slice(cut + 3).trim();
    if (pair === null)
      throw new Error(`edge-overrides.txt:${i + 1}: expected 'source -> target # reason'`);
    if (reason === "") throw new Error(`edge-overrides.txt:${i + 1}: the pair has no reason`);
    out.push({ source: pair[1] as string, target: pair[2] as string, reason, line: i + 1 });
  });
  return out;
}

/** A wildcard literal of a file: its value holds `*` and it is no edge. `kind` tells a JS or TS literal from a token. */
export interface WildLiteral {
  value: string;
  /** 1-based line. */
  line: number;
  kind: "js" | "shell";
}

/** The classified edges of one file. */
export interface FileEdges {
  /** The targets whose own edges the closure follows. */
  expand: Set<string>;
  /** The targets the closure holds without following their edges. */
  named: Set<string>;
  /** The literal values holding `*`. */
  wild: WildLiteral[];
}

/** What the rule needs: the tracked files, their index, the reader, the overrides, and the overrides in use. */
export interface EdgeContext {
  /** The tracked files, sorted and unique. */
  files: readonly string[];
  index: FileIndex;
  /** The classified edges of a tracked file; an untracked or unreadable file has none. */
  edgesOf(file: string): FileEdges;
  /** The files an entry reaches over expanding edges, the entry included (memoised per entry). */
  expandedFrom(entry: string): ReadonlySet<string>;
  /** The `source -> target` keys of the overrides that downgraded a pair, in the order they were met. */
  overridesUsed(): string[];
}

/** The files of a tracked list that a repository-relative glob matches, sorted. */
function globFiles(files: readonly string[], glob: string): string[] {
  const re = globToRegExp(glob);
  return files.filter((f) => re.test(f));
}

/** The classified edges of one file's text (undefined: not readable, no edges). */
function computeEdges(
  file: string,
  text: string | undefined,
  env: { files: readonly string[]; index: FileIndex; ovr: ReadonlySet<string>; used: string[] },
): FileEdges {
  const out: FileEdges = { expand: new Set(), named: new Set(), wild: [] };
  if (text === undefined) return out;
  if (JS_TS.test(file)) {
    const s = scanSource(text);
    const lines = text.split("\n");
    for (const e of s.specs) {
      const t =
        e.kind === "require"
          ? resolveCjs(env.index, file, e.spec)
          : resolveEsm(env.index, file, e.spec);
      if (t !== undefined) out.expand.add(t);
    }
    // The markers of opaque sites are edges here, and so are the markers of a declared wide site (the literal loop
    // below, spec 0325 R3, #2506): the declared globs replace the wide template's expansion, as in the shadow graph.
    for (const site of s.opaque)
      for (const m of site.marks)
        for (const g of m.globs) for (const f of globFiles(env.files, g)) out.expand.add(f);
    for (const l of s.literals) {
      if (l.value.includes("*")) {
        // A declared wide site (spec 0325 R3, #2506): its `loads` globs replace the expansion, exactly as the shadow
        // graph reads it, so they are expanding edges here and the site is no wildcard value. An undeclared wide
        // site and a template under the limit stay wildcard values.
        if (
          l.origin === "subst" &&
          l.marks.length > 0 &&
          literalEdges(env.index, file, [l]).wide.length > 0
        ) {
          for (const m of l.marks)
            for (const g of m.globs) for (const f of globFiles(env.files, g)) out.expand.add(f);
          continue;
        }
        out.wild.push({ value: l.value, line: l.line, kind: "js" });
        continue;
      }
      const inWindow = callInWindow(lines, l.line);
      for (const f of resolveLiteral(env.index, file, l.value)) {
        const key = `${file} -> ${f}`;
        if (!inWindow || !isRunnableEntry(f)) out.named.add(f);
        else if (env.ovr.has(key)) {
          env.used.push(key);
          out.named.add(f);
        } else out.expand.add(f);
      }
    }
  } else if (SHELL_PY.test(file)) {
    for (const l of scanRaw(text)) {
      if (l.value.includes("*")) {
        out.wild.push({ value: l.value, line: l.line, kind: "shell" });
        continue;
      }
      for (const f of resolveLiteral(env.index, file, l.value)) out.expand.add(f);
    }
  }
  return out;
}

/** The edge context of a tracked file list: `read` returns a file's text or undefined; `overrides` is parseOverrides. */
export function createEdgeContext(
  files: readonly string[],
  read: (file: string) => string | undefined,
  overrides: readonly Override[],
): EdgeContext {
  const sorted = [...new Set(files)].sort();
  const index = indexFiles(sorted);
  const ovr = new Set(overrides.map((o) => `${o.source} -> ${o.target}`));
  const used: string[] = [];
  const memo = new Map<string, FileEdges>();
  const expanded = new Map<string, ReadonlySet<string>>();
  const env = { files: sorted, index, ovr, used };
  const edgesOf = (file: string): FileEdges => {
    let hit = memo.get(file);
    if (hit === undefined) {
      const text = index.files.has(file) ? read(file) : undefined;
      hit = computeEdges(file, text, env);
      memo.set(file, hit);
    }
    return hit;
  };
  const expandOnly = (f: string): FileFacts => facts(edgesOf(f).expand);
  return {
    files: sorted,
    index,
    edgesOf,
    expandedFrom(entry) {
      let hit = expanded.get(entry);
      if (hit === undefined) {
        hit = closureFrom(expandOnly, entry);
        expanded.set(entry, hit);
      }
      return hit;
    },
    overridesUsed: () => [...new Set(used)],
  };
}

/** A FileFacts with only the edges used: the other fields belong to the replay graph and are empty here. */
const facts = (edges: Set<string>): FileFacts => ({
  edges,
  undeclared: [],
  unresolved: [],
  reads: [],
  misplaced: [],
});

/** The closure of a capability's entries: `files` (sorted) and the shortest chain to any of them. */
export interface GapClosure {
  files: string[];
  /** The entry and the chain from it to `file` (the entry first, the file last); undefined when none reaches it. */
  chain(file: string): { entry: string; chain: string[] } | undefined;
}

/** The closure of `entries` under the edge rule (see the header). Entries are tracked files, in the order given. */
export function closureOfEntries(ctx: EdgeContext, entries: readonly string[]): GapClosure {
  const per = entries.map((entry) => {
    const exp = ctx.expandedFrom(entry);
    const reach = (f: string): FileFacts =>
      exp.has(f)
        ? facts(new Set([...ctx.edgesOf(f).expand, ...ctx.edgesOf(f).named]))
        : facts(new Set());
    const members = new Set(exp);
    for (const f of exp) for (const g of ctx.edgesOf(f).named) members.add(g);
    return { entry, members, reach };
  });
  const files = [...new Set(per.flatMap((p) => [...p.members]))].sort();
  return {
    files,
    chain(file) {
      let best: { entry: string; chain: string[] } | undefined;
      for (const p of per) {
        if (!p.members.has(file)) continue;
        const c = chainTo(p.reach, p.entry, file);
        if (c !== undefined && (best === undefined || c.length < best.chain.length))
          best = { entry: p.entry, chain: c };
      }
      return best;
    },
  };
}
