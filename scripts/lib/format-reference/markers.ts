// markers.ts — the `org-format:` markers of artifacts/FORMAT.md, read for the organization format
// reference (spec 0320 R3, R22; delta-01 R20, R22).
//
// Every marker is an HTML comment, so the source renders as it did before. The generator
// (generate.ts) is the only reader:
//
//   <!-- org-format: fields [prefix=<path>] [not-read=<key>[,<key>...]] -->
//       a line of its own, directly before a field table (a blank line may sit between).
//   <!-- org-format: omit-begin --> ... <!-- org-format: omit-end -->
//       the text between is dropped from the reference. Either may sit mid-line.
//   <!-- org-format: org <replacement text> --> ... <!-- org-format: end-org -->
//       the text between is replaced in the reference by the replacement text: one line, no pipe.
//       One blank after `org` separates the marker from the text; any further blank is kept.
//   <!-- org-format: emit
//   <lines>
//   -->
//       output only: the lines are written into the reference; the comment hides them in the source.
//
// `fields` and `emit` occupy their own lines. A marker is recognised only where `org-format:`
// follows an HTML comment opener; anything else of that form is refused, so a typo cannot pass
// as text.

/** The error of a malformed source: its message names the file and the line. */
export class FormatReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormatReferenceError";
  }
}

/** The attributes of a `fields` marker. `prefix` is null at the top level of the table's keys. */
export interface FieldsMarker {
  readonly prefix: string | null;
  readonly notRead: readonly string[];
}

type MarkerKind = "fields" | "omit-begin" | "omit-end" | "org" | "end-org" | "emit";

/** One marker of the source: where it sits (`start` to `end`, offsets) and what it says. */
export interface Marker {
  readonly kind: MarkerKind;
  /** 1-based line of the marker's first character. */
  readonly line: number;
  readonly start: number;
  readonly end: number;
  /** `org`: the replacement text. */
  readonly text: string;
  /** `fields`: the attributes. */
  readonly fields: FieldsMarker | null;
  /** `emit`: the lines written into the reference. */
  readonly lines: readonly string[];
}

const TOKEN = "org-format:";
const PREFIX_PATH = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;
const KEY = /^[a-z][a-z0-9-]*$/;

/** The 1-based line of `offset` in `text`. */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/** Refuse the source at `line` of `origin` (file name), naming the line in the message. */
export function fail(origin: string, line: number, message: string): never {
  throw new FormatReferenceError(`${origin}:${line}: ${message}`);
}

/** `fields` attributes: `prefix=<dotted path>` and `not-read=<key>,...`, each at most once. */
function parseFields(rest: string, origin: string, line: number): FieldsMarker {
  let prefix: string | null = null;
  let notRead: string[] | null = null;
  for (const word of rest.split(/\s+/).filter((part) => part !== "")) {
    const eq = word.indexOf("=");
    const name = eq === -1 ? word : word.slice(0, eq);
    const value = eq === -1 ? "" : word.slice(eq + 1);
    if (name === "prefix" && prefix === null && value !== "" && PREFIX_PATH.test(value)) {
      prefix = value;
    } else if (name === "not-read" && notRead === null && value !== "") {
      const keys = value.split(",");
      for (const key of keys) {
        if (!KEY.test(key)) fail(origin, line, `not-read names '${key}', which is not a key`);
      }
      notRead = keys;
    } else {
      fail(origin, line, `unknown or repeated fields attribute '${word}'`);
    }
  }
  return { prefix, notRead: notRead ?? [] };
}

/** Whether the text of a line holds nothing but blanks on both sides of `start`..`end`. */
function alone(text: string, start: number, end: number): boolean {
  const before = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
  const afterNl = text.indexOf("\n", end);
  const after = text.slice(end, afterNl === -1 ? text.length : afterNl);
  return before.trim() === "" && after.trim() === "";
}

/** The marker whose `org-format:` token is at `at` and whose comment opener is at `openAt`. */
function readMarker(text: string, origin: string, at: number, openAt: number): Marker {
  const line = lineOf(text, openAt);
  const closeAt = text.indexOf("-->", at + TOKEN.length);
  if (closeAt === -1) fail(origin, line, "an org-format marker is not closed by '-->'");
  const end = closeAt + 3;
  const body = text.slice(at + TOKEN.length, closeAt);
  const word = body.trim();
  const plain = {
    line,
    start: openAt,
    end,
    text: "",
    fields: null,
    lines: [] as string[],
  };
  if (word === "omit-begin") return { ...plain, kind: "omit-begin" };
  if (word === "omit-end") return { ...plain, kind: "omit-end" };
  if (word === "end-org") return { ...plain, kind: "end-org" };
  if (/^fields(\s|$)/.test(word)) {
    if (!alone(text, openAt, end)) fail(origin, line, "a fields marker must sit on its own line");
    const fields = parseFields(word.slice("fields".length), origin, line);
    return { ...plain, kind: "fields", fields };
  }
  if (/^org(\s|$)/.test(word)) {
    // The replacement keeps its leading blanks: only the one separating blank after `org` is dropped.
    const afterOrg = body.trimStart().slice("org".length);
    const replacement = (afterOrg.startsWith(" ") ? afterOrg.slice(1) : afterOrg).trimEnd();
    if (replacement.includes("\n")) fail(origin, line, "replacement text is one line");
    if (replacement.includes("|")) fail(origin, line, "replacement text may not hold a pipe");
    // Only a NUL character is refused in a replacement text (a line feed and a pipe by the rules
    // above); any other control character is written into the reference unchanged.
    if (replacement.includes("\u0000"))
      fail(origin, line, "replacement text holds a control character");
    return { ...plain, kind: "org", text: replacement };
  }
  const head = body.trimStart();
  if (/^emit\b/.test(head)) {
    // The emitted lines follow the `emit` line and end before the line that holds `-->`.
    const newline = head.indexOf("\n");
    if (newline === -1 || head.slice("emit".length, newline).trim() !== "") {
      fail(origin, line, "an emit block has 'emit' alone on its first line");
    }
    if (!alone(text, openAt, end)) fail(origin, line, "an emit block must sit on its own lines");
    const raw = head.slice(newline + 1).replace(/\n[ \t]*$/, "");
    const lines = raw.split("\n");
    if (raw === "" || lines.some((emitted) => emitted.includes("\u0000"))) {
      fail(origin, line, "an emit block holds no line, or a control character");
    }
    return { ...plain, kind: "emit", lines };
  }
  fail(origin, line, `unknown org-format marker '${word}'`);
}

/**
 * Every marker of `text`, in order. Each `org-format:` token must follow an HTML comment opener
 * and be closed by `-->`; anything else is refused.
 *
 * @throws FormatReferenceError naming the file and the line.
 */
export function findMarkers(text: string, origin: string): Marker[] {
  const markers: Marker[] = [];
  let at = text.indexOf(TOKEN);
  while (at !== -1) {
    const openAt = text.lastIndexOf("<!--", at);
    if (openAt === -1 || text.slice(openAt + 4, at).trim() !== "") {
      fail(origin, lineOf(text, at), "org-format: outside an HTML comment opener");
    }
    const marker = readMarker(text, origin, at, openAt);
    markers.push(marker);
    at = text.indexOf(TOKEN, marker.end);
  }
  return markers;
}
