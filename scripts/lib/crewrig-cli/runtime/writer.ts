// writer.ts — the one writer that every line of a family command passes through (spec 0319 R8). It escapes per
// character, never per line, so a prompt without a line feed is written as it arrives. In text mode C0 (but the line
// feed), DEL and C1 become `\xNN`, and the bidirectional controls become `\uNNNN`; in JSON mode every such character
// becomes `\uNNNN`, which keeps the document valid and parses back to the same value. Each stream has its own writer.

export type StreamMode = "text" | "json";

/** C0 but the line feed, DEL, C1 and the bidirectional controls: the characters R8 escapes. */
const CONTROLS = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u202a-\u202e\u2066-\u2069]/g;

/** `\x` for the code points up to U+009F, `\u` for the bidirectional controls above them. */
function textEscape(char: string): string {
  const code = char.charCodeAt(0);
  return code <= 0x9f ? `\\x${code.toString(16).padStart(2, "0")}` : jsonEscape(char);
}

/** `\uNNNN`, lower-case hexadecimal: the JSON escape of a character (`\u00NN` for the C0, DEL and C1 ones). */
function jsonEscape(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/** The text of `text` with every control character of R8 written in its escape form, the line feed kept. */
export function escapeText(text: string): string {
  return text.replace(CONTROLS, textEscape);
}

/** The line breaks that a single line may not hold: the line feed and the two Unicode line and paragraph separators. */
const LINE_BREAKS = new RegExp(`[\n${String.fromCharCode(0x2028, 0x2029)}]`, "g");

/**
 * The text of `text` on one line, for a value echoed inside a refusal message: `escapeText`, and the line feed and the
 * Unicode line separators written in their escape forms too, so the value cannot start a second line.
 */
export function escapeLine(text: string): string {
  return escapeText(text).replace(LINE_BREAKS, textEscape);
}

/** The text of `text` with every control character of R8 written as a JSON escape (valid inside a JSON string). */
export function escapeJson(text: string): string {
  return text.replace(CONTROLS, jsonEscape);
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
