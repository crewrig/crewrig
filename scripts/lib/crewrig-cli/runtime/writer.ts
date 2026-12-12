// writer.ts — the one writer that every line of a family command passes through (spec 0319 R8). It escapes per
// character, never per line, so a prompt without a line feed is written as it arrives. In text mode C0 (but the line
// feed), DEL and C1 become `\xNN`, and the line and paragraph separators, the direction marks and the bidirectional
// controls become `\uNNNN`; in JSON mode every such character becomes `\uNNNN`, which keeps the document valid and
// parses back to the same value. Each stream has its own writer.

export type StreamMode = "text" | "json";

/** `\uNNNN`, lower-case hexadecimal: the escape of a code point (`\u00NN` for the C0, DEL and C1 ones). */
function unicodeEscape(code: number): string {
  return `\\u${code.toString(16).padStart(4, "0")}`;
}

/**
 * The code points that a terminal or a reader may treat as ending a line or reordering text, as inclusive ranges: C0
 * (the line feed included), DEL, C1, U+2028 and U+2029 (the line and paragraph separators), U+200E, U+200F and U+061C
 * (the direction marks), U+202A to U+202E (the embedding and override controls) and U+2066 to U+2069 (the isolates).
 */
const LINE_AND_ORDER_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x2028, 0x2029],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];

/**
 * The one set of R8, shared by the writer and by every refusal that echoes a value (families.ts): a character that a
 * terminal or a reader may treat as controlling a line or reordering text. It is built from `\uNNNN` text, so that no
 * such character is written raw in the source. Not global: a global regex keeps its position between calls of `test`.
 */
export const LINE_AND_ORDER_CONTROL = new RegExp(
  `[${LINE_AND_ORDER_RANGES.map(([from, to]) => `${unicodeEscape(from)}-${unicodeEscape(to)}`).join("")}]`,
);

/** Every character of the shared set, for `replace`. */
const EVERY_CONTROL = new RegExp(LINE_AND_ORDER_CONTROL.source, "g");

/** `\x` for the code points up to U+009F, `\u` for the code points above it. */
function textEscape(char: string): string {
  const code = char.charCodeAt(0);
  return code <= 0x9f ? `\\x${code.toString(16).padStart(2, "0")}` : jsonEscape(char);
}

/** The JSON escape of a character: `\uNNNN`, valid inside a JSON string. */
function jsonEscape(char: string): string {
  return unicodeEscape(char.charCodeAt(0));
}

/** The text of `text` with every control character of R8 written in its escape form, the line feed kept. */
export function escapeText(text: string): string {
  return text.replace(EVERY_CONTROL, (char) => (char === "\n" ? char : textEscape(char)));
}

/**
 * The text of `text` on one line, for a value echoed inside a refusal message: every character of the shared set in
 * its escape form, the line feed included, so the value cannot start a second line.
 */
export function escapeLine(text: string): string {
  return text.replace(EVERY_CONTROL, textEscape);
}

/** The text of `text` with every control character of R8 written as a JSON escape, the line feed kept. */
export function escapeJson(text: string): string {
  return text.replace(EVERY_CONTROL, (char) => (char === "\n" ? char : jsonEscape(char)));
}

export interface Writer {
  /** Write `text` now, escaped; a line feed in it is kept and ends the line. */
  write(text: string): void;
}

/** A writer for one stream: `sink` receives the escaped text of each call, as it is called. */
export function createWriter(sink: (text: string) => void, mode: StreamMode): Writer {
  const escape = mode === "json" ? escapeJson : escapeText;
  return {
    write(text: string): void {
      if (text !== "") sink(escape(text));
    },
  };
}
