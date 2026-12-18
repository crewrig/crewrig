// gap-wild.ts — the classes of the wildcard values of JS and TS literals (#2431, PR 1). Pure: a value goes in, its glob (class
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
