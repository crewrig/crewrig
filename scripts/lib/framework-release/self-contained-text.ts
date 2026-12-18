// self-contained-text.ts — the text helpers of the self-contained scan (spec 0318 R3 and R5): the path and run
// tokens, the byte order of strings and findings, the sentence and code-span ranges of a line, the line, column and
// range arithmetic on character offsets, and the test-select declaration test of a line (spec 0325 R3).

import type { Finding } from "./self-contained-types.ts";
import {
  CODE_SPAN,
  JS_TS_FILE,
  RUN_LITERAL,
  TEST_SELECT_DECLARATION,
} from "./self-contained-patterns.ts";

/** The path without its leading `./` and `../` segments: the first-segment test applies to what is left. */
export function stripDots(token: string): string {
  return token.replace(/^(?:\.{1,2}\/)+/, "");
}

/**
 * The token of one run of SEGMENT_RUN: its literal values joined by `/`, leading dot literals included, e.g.
 * `"..", "scripts", "lib"` gives `../scripts/lib`. The path rule classifies it without those dots (stripDots).
 */
export function runToken(run: string): string {
  return [...run.matchAll(RUN_LITERAL)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
    .join("/");
}

/**
 * Whether a line is a test-select declaration comment (spec 0325 R3): the comment form at the start of a line of a
 * TypeScript or JavaScript file. Its repository paths are no finding of the scan (self-contained-scan.ts).
 */
export function isDeclaration(file: string, line: string): boolean {
  return JS_TS_FILE.test(file) && TEST_SELECT_DECLARATION.test(line);
}

export function byteCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Path, then line. A sort that is stable keeps the order of appearance within one line. */
export function compareFindings(a: Finding, b: Finding): number {
  return byteCompare(a.path, b.path) || a.line - b.line;
}

/** The sentence ranges of a line, split after `.`, `!`, `?` or `;` followed by a space or the line end. */
export function sentenceRanges(line: string): Array<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  let start = 0;
  for (const match of line.matchAll(/[.!?;](?=\s|$)/g)) {
    const end = (match.index ?? 0) + 1;
    ranges.push([start, end]);
    start = end;
  }
  ranges.push([start, line.length]);
  return ranges;
}

export function codeRanges(line: string): Array<readonly [number, number]> {
  return [...line.matchAll(CODE_SPAN)].map((match) => {
    const start = (match.index ?? 0) + 1;
    return [start, start + (match[1]?.length ?? 0)] as const;
  });
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

/** The 0-based column of a character offset within its line. */
export function columnOf(starts: readonly number[], index: number): number {
  return index - (starts[lineOf(starts, index) - 1] ?? 0);
}

/**
 * Whether an offset lies in one of the ranges. The ranges are sorted by start and do not overlap, as the matches
 * of one `matchAll` are, so the only candidate is the last range that starts at or before the offset: a binary
 * search, not a scan, so a line of many matches stays n log n.
 */
export function within(ranges: ReadonlyArray<readonly [number, number]>, at: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((ranges[mid]?.[0] ?? Infinity) <= at) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found !== -1 && at < (ranges[found]?.[1] ?? 0);
}

/** The 1-based line holding a character offset. */
export function lineOf(starts: readonly number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if ((starts[mid] ?? 0) <= index) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}
