// gap-wild.ts — the classes of the wildcard values of JS and TS literals (#2431). Pure: a value goes in, its glob (class
// W) or the reason it is dropped comes out. gap-globs.ts applies it to the literals of the closure files.

import { globToRegExp } from "../glob-engine.ts";

/** The repository directories a rooted wildcard value starts with (class W). */
export const ROOT_RE =
  /^(?:scripts|hooks|artifacts|tests|ci|docs|config|templates|taskfiles|schemas|model-mappings)\//;

/** The reason a wildcard value of a JS or TS literal is not a rooted pattern read, or its glob when it is one. */
export function classifyWildcard(value: string): { glob: string } | { reason: string } {
  if (/\s/.test(value)) return { reason: "prose: the value holds a space" };
  const v = value
    .replace(/^\{\{\.NODE_SCRIPTS\}\}\//, "scripts/")
    .replace(/^\{\{\.REPO_DIR\}\}\//, "");
  if (/^\*\//.test(v) && ROOT_RE.test(v.slice(2)))
    return { reason: "repository-dir template, target in closure / not read" };
  if (v.startsWith("./") || v.startsWith("../"))
    return { reason: "relative to the source file, not rooted at a repository directory" };
  if (v.startsWith("/") || v.startsWith("~"))
    return { reason: "fixture: an absolute or home path" };
  if (!ROOT_RE.test(v)) return { reason: "unrooted: no repository directory at the root" };
  try {
    globToRegExp(v);
  } catch {
    return { reason: "unsupported glob syntax (glob-engine.ts)" };
  }
  return { glob: v };
}

/** One wildcard literal of the closure: its file, kind and value, with the number of such literals in the file. */
export interface WildSite {
  file: string;
  kind: "js" | "shell";
  value: string;
  count: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The wildcard literals of the files, aggregated by file, kind and value, sorted. No line number is kept: a comment inserted
 * above a literal moves it, and the plan must not change for that (test-select-gap-reads.test.ts). Two equal literals in one file are one
 * site with a count.
 */
export function wildSitesOf(
  files: readonly string[],
  wildOf: (file: string) => readonly { value: string; kind: "js" | "shell" }[],
): WildSite[] {
  const m = new Map<string, WildSite>();
  for (const file of files)
    for (const w of wildOf(file)) {
      const key = `${file}\u0000${w.kind}\u0000${w.value}`;
      const hit = m.get(key);
      if (hit === undefined) m.set(key, { file, kind: w.kind, value: w.value, count: 1 });
      else hit.count += 1;
    }
  return [...m.values()].sort(
    (a, b) => cmp(a.file, b.file) || cmp(a.kind, b.kind) || cmp(a.value, b.value),
  );
}
