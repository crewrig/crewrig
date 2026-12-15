// self-contained-imports.ts — the import and require specifiers of a script that leave its skill root (spec 0318
// R3): a TypeScript, JavaScript, Python or shell specifier whose target resolves outside the root is a finding.
// The scan calls it on each script of the shipped set (self-contained-scan.ts).

import path from "node:path";

import {
  JS_SPECIFIERS,
  PY_SPECIFIER,
  SCRIPT_EXTENSIONS,
  SH_SPECIFIER,
} from "./self-contained-patterns.ts";
import { columnOf, lineOf, lineStarts } from "./self-contained-text.ts";
import type { Hit } from "./self-contained-types.ts";

/** The import and require specifiers of a script that leave its skill root (spec 0318 R3). */
export function leavingSpecifiers(file: string, text: string, root: string | undefined): Hit[] {
  const ext = path.posix.extname(file).toLowerCase();
  const base = root ?? path.posix.dirname(file);
  const starts = lineStarts(text);
  const hits: Hit[] = [];
  const inside = (rel: string): boolean =>
    base === "."
      ? rel !== ".." && !rel.startsWith("../")
      : rel === base || rel.startsWith(`${base}/`);
  const escapes = (spec: string): boolean =>
    !inside(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
  if (ext === ".py") {
    const depth = path.posix.relative(base, path.posix.dirname(file));
    const dirs = depth === "" || depth === "." ? 0 : depth.split("/").length;
    for (const match of text.matchAll(PY_SPECIFIER)) {
      const dots = match[1] ?? "";
      if (dots.length - 1 <= dirs) continue;
      const at = match.index ?? 0;
      const line = lineOf(starts, at);
      hits.push({
        line,
        column: columnOf(starts, at),
        token: `${dots}${match[2] ?? ""}`,
        rule: "import",
      });
    }
    return hits;
  }
  if (ext === ".sh") {
    for (const match of text.matchAll(SH_SPECIFIER)) {
      const spec = match[1] ?? "";
      if (!escapes(spec)) continue;
      const index = (match.index ?? 0) + match[0].lastIndexOf(spec);
      hits.push({
        line: lineOf(starts, index),
        column: columnOf(starts, index),
        token: spec,
        rule: "import",
      });
    }
    return hits;
  }
  if (!SCRIPT_EXTENSIONS.has(ext)) return hits;
  for (const pattern of JS_SPECIFIERS) {
    for (const match of text.matchAll(pattern)) {
      const spec = match[2] ?? "";
      if (!(spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")))
        continue;
      if (!escapes(spec)) continue;
      const index = (match.index ?? 0) + match[0].lastIndexOf(spec);
      hits.push({
        line: lineOf(starts, index),
        column: columnOf(starts, index),
        token: spec,
        rule: "import",
      });
    }
  }
  return hits;
}
