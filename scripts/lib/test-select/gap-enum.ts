// gap-enum.ts — the enumerators of the pattern-scan accounting (spec 0325 R15 (c), #2453). Pure: a file's text goes in, its
// enumerator sites come out. An enumerator is a closure file whose code holds the token `ls-files` or `ls-tree` as a word:
// in a string or template literal of a JS or TS file (lex.ts, so a comment never counts), or on a non-comment line of a
// shell or Python file. The pathspec literals near the call are a hint for the finding, never a rule (R15 (e)).

import { lex } from "./lex.ts";

const JS_TS = /\.(?:ts|mts|cts|js|mjs|cjs)$/;
const SHELL_PY = /\.(?:sh|py)$/;
/** The enumerator token, as a word: not part of a path or a longer name. Global: use matchAll or search, never test. */
const TOKEN = /(?<![\w./-])ls-(?:files|tree)(?![\w./-])/g;
/** The pathspec literals kept as a hint: within this many lines of the call, at most this many. */
const HINT_LINES = 3;
const HINT_MAX = 6;

/** An enumerator site: the 1-based line of the token, the token, and the path-like literals near it. */
export interface EnumSite {
  line: number;
  token: string;
  hint: string[];
}

/** A string value or a shell word with its 1-based line. */
interface Word {
  line: number;
  value: string;
}

/** A literal that looks like a path or a pathspec: no leading dash, no space, no URL, and a slash, a star or an extension. */
function pathspecLike(v: string): boolean {
  return (
    !v.startsWith("-") &&
    !/\s/.test(v) &&
    !v.includes("://") &&
    !/^\.\.?\//.test(v) &&
    v.search(TOKEN) < 0 &&
    /\w/.test(v) &&
    (v.includes("/") || v.includes("*") || /\.\w+$/.test(v))
  );
}

/** The path-like values within HINT_LINES of `line`, in order, each once: a pathspec-like literal, or a top-level directory. */
function hintAt(words: readonly Word[], line: number, topDirs: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const w of words) {
    if (
      Math.abs(w.line - line) > HINT_LINES ||
      !(pathspecLike(w.value) || topDirs.has(w.value)) ||
      out.includes(w.value)
    )
      continue;
    out.push(w.value);
    if (out.length === HINT_MAX) break;
  }
  return out;
}

/** The 1-based line of an offset, found by bisection over the offsets of the newlines of `text`. */
function lineOfIn(text: string): (offset: number) => number {
  const newlines: number[] = [];
  for (let k = text.indexOf("\n"); k >= 0; k = text.indexOf("\n", k + 1)) newlines.push(k);
  return (offset) => {
    let lo = 0;
    let hi = newlines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((newlines[mid] as number) < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };
}

/** The enumerator sites of a JS or TS file: the token in a string or template literal of its code. */
function jsSites(text: string, topDirs: ReadonlySet<string>): EnumSite[] {
  const lineOf = lineOfIn(text);
  const words: Word[] = [];
  const hits: { line: number; token: string }[] = [];
  for (const s of lex(text).strings.values()) {
    const line = lineOf(s.at);
    words.push({ line, value: s.value });
    for (const m of s.value.matchAll(TOKEN)) {
      // A template's line break before the token is counted; a substitution's own breaks are not (a line of hint only).
      const breaks = s.value.slice(0, m.index).split("\n").length - 1;
      hits.push({ line: line + breaks, token: m[0] });
    }
  }
  return hits.map((h) => ({ line: h.line, token: h.token, hint: hintAt(words, h.line, topDirs) }));
}

/** The enumerator sites of a shell or Python file: the token on a line that is not a comment (a `#` after a blank). */
function rawSites(text: string, topDirs: ReadonlySet<string>): EnumSite[] {
  const code = text.split("\n").map((l) => l.replace(/(^|\s)#.*$/, ""));
  const words: Word[] = code.flatMap((l, i) =>
    l
      .split(/[\s"'`]+/)
      .filter((v) => v !== "")
      .map((value) => ({ line: i + 1, value })),
  );
  return code.flatMap((l, i) =>
    [...l.matchAll(TOKEN)].map((m) => ({
      line: i + 1,
      token: m[0],
      hint: hintAt(words, i + 1, topDirs),
    })),
  );
}

/**
 * The enumerator sites of one file (R15 (c)): JS and TS literals, or the raw token of a shell or Python line. `topDirs` are
 * the top-level directories of the tracked tree: a literal that names one is a hint, as a pathspec given bare is.
 */
export function enumeratorSites(
  file: string,
  text: string,
  topDirs: ReadonlySet<string> = new Set(),
): EnumSite[] {
  if (JS_TS.test(file)) return jsSites(text, topDirs);
  if (SHELL_PY.test(file)) return rawSites(text, topDirs);
  return [];
}
