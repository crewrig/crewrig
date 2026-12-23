// generate.ts — the organization format reference, generated from artifacts/FORMAT.md (spec 0320
// R3, R4, R20, R22).
//
// Pure: the source text in, the reference text out. It reads no file, no clock and no environment,
// and it prints no absolute path; the output has LF line endings, so the same source gives the same
// bytes. The caller writes them (build-components/format-reference.ts).
//
// The passes: (1) the markers are read and checked (markers.ts); (2) an omitted region is dropped and
// a replacement takes the place of its region; (3) a field table is written in the generated form of
// R22 (c), a `Field`, `Type`, `Read by build` header, the full dotted path in backticks and `yes` or
// `no`, and each output-only block is written as it is; (4) no marker is left. A malformed source
// throws a FormatReferenceError that names the line, and nothing is returned.
//
// A field table is a table whose header begins `Field` or `Key`, then `Type`. Each one needs a
// `fields` marker before it (a blank line may sit between); a table without one, and a marker with no
// table after it, are refused.

import { fail, findMarkers } from "./markers.ts";
import type { FieldsMarker, Marker } from "./markers.ts";

/**
 * The reference's path under the framework tree, beneath its git-ignored `dist/` (spec 0320 R4). It lives here, not in
 * the build step, so that `author format` (a module of the archive) reads the same path.
 */
export const REFERENCE_PATH = "dist/reference/organization-format.md";

/** The note that follows the reference's H1: the framework version it is the reference of. */
const NOTE =
  "> Reference for the framework version this archive ships, which the `version` of " +
  "`crewrig.pin.json` pins. The build generates it from the framework's format source; " +
  "it is not a copy kept in the organization repository.";

/** A block of pass one, referred to by the placeholder line that stands for it. */
type Block =
  | { readonly kind: "fields"; readonly fields: FieldsMarker; readonly line: number }
  | { readonly kind: "emit"; readonly lines: readonly string[]; readonly line: number };

const NUL = "\u0000";
const PLACEHOLDER = /^\s*\u0000(\d+)\u0000\s*$/;
const SEPARATOR = /^\|(\s*:?-+:?\s*\|)+$/;
const KEY_CELL = /^`([^`]+)`$/;

/** The cells of a table row, trimmed, without the outer pipes. */
function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** The 1-based line of the source that holds `line`, for a message (0 when none does). */
function sourceLineOf(text: string, line: string): number {
  const index = text.split("\n").findIndex((candidate) => candidate.trim() === line.trim());
  return index === -1 ? 0 : index + 1;
}

/** Pass one: drop omitted regions, put replacement texts in place, and set the blocks aside. */
function removeRegions(
  text: string,
  markers: readonly Marker[],
  origin: string,
  blocks: Block[],
): string {
  let out = "";
  let cursor = 0;
  let open: Marker | null = null;
  for (const marker of markers) {
    if (open !== null) {
      const closer = open.kind === "omit-begin" ? "omit-end" : "end-org";
      if (marker.kind !== closer) {
        fail(
          origin,
          marker.line,
          `${marker.kind} inside the ${open.kind} region of line ${open.line}`,
        );
      }
      open = null;
      cursor = marker.end;
      continue;
    }
    if (marker.kind === "omit-end" || marker.kind === "end-org") {
      fail(origin, marker.line, `${marker.kind} without its opening marker`);
    }
    out += text.slice(cursor, marker.start);
    cursor = marker.end;
    if (marker.kind === "omit-begin") {
      open = marker;
    } else if (marker.kind === "org") {
      open = marker;
      out += marker.text;
    } else if (marker.kind === "fields" && marker.fields !== null) {
      out += `${NUL}${blocks.length}${NUL}`;
      blocks.push({ kind: "fields", fields: marker.fields, line: marker.line });
    } else if (marker.kind === "emit") {
      out += `${NUL}${blocks.length}${NUL}`;
      blocks.push({ kind: "emit", lines: marker.lines, line: marker.line });
    }
  }
  if (open !== null) fail(origin, open.line, `${open.kind} is never closed`);
  return out + text.slice(cursor);
}

/** The generated form of one field table (R22 (c)). */
function fieldTable(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  marker: FieldsMarker,
  origin: string,
  headerLine: number,
): string[] {
  const columns = ["Field", "Type", "Read by build", ...header.slice(2)];
  const row = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
  const out = [row(columns), row(columns.map(() => "---"))];
  const keys = new Set<string>();
  rows.forEach((cells, index) => {
    if (cells.length !== header.length) {
      fail(
        origin,
        headerLine,
        `field table row ${index + 1} has ${cells.length} cells, the header has ${header.length}`,
      );
    }
    const match = KEY_CELL.exec(cells[0] ?? "");
    if (match === null)
      fail(origin, headerLine, `field table row ${index + 1} does not start with a backticked key`);
    const key = match[1];
    keys.add(key);
    const path = marker.prefix === null ? key : `${marker.prefix}.${key}`;
    const readByBuild = marker.notRead.includes(key) ? "no" : "yes";
    out.push(row([`\`${path}\``, cells[1] ?? "", readByBuild, ...cells.slice(2)]));
  });
  for (const key of marker.notRead) {
    if (!keys.has(key))
      fail(origin, headerLine, `not-read names '${key}', which this table does not list`);
  }
  return out;
}

/** Pass two: write every field table in generated form and every output-only block as it is. */
function writeTables(
  body: string,
  text: string,
  origin: string,
  blocks: readonly Block[],
): string[] {
  const lines = body.split("\n");
  const out: string[] = [];
  let pending: Extract<Block, { kind: "fields" }> | null = null;
  // Known limit: a marker cannot sit in a code fence; an omit region that spans the fence's closing
  // line drops that line, which leaves the fence open in the reference.
  let fence = false;
  const unmarked = (block: Extract<Block, { kind: "fields" }>): never =>
    fail(origin, block.line, "a fields marker is not followed by a field table");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const placed = PLACEHOLDER.exec(line);
    if (placed !== null) {
      const block = blocks[Number(placed[1])];
      if (block.kind === "fields") {
        if (pending !== null)
          fail(origin, block.line, "a fields marker follows another one with no table between");
        pending = block;
      } else {
        if (pending !== null) unmarked(pending);
        out.push(...block.lines);
      }
      continue;
    }
    const fenceLine = /^\s*(```|~~~)/.test(line);
    const tableStart =
      !fence &&
      !fenceLine &&
      line.trim().startsWith("|") &&
      i + 1 < lines.length &&
      SEPARATOR.test(lines[i + 1].trim());
    if (tableStart) {
      let end = i + 2;
      while (end < lines.length && lines[end].trim().startsWith("|")) end += 1;
      const header = cellsOf(line);
      const rows = lines.slice(i + 2, end).map(cellsOf);
      if ((header[0] === "Field" || header[0] === "Key") && header[1] === "Type") {
        if (pending === null) {
          fail(
            origin,
            sourceLineOf(text, line),
            `field table '${line.trim()}' has no fields marker before it`,
          );
        }
        out.push(...fieldTable(header, rows, pending.fields, origin, sourceLineOf(text, line)));
        pending = null;
      } else {
        if (pending !== null) unmarked(pending);
        out.push(...lines.slice(i, end));
      }
      i = end - 1;
      continue;
    }
    if (line.trim() !== "" && pending !== null) unmarked(pending);
    if (fenceLine) fence = !fence;
    out.push(line);
  }
  if (pending !== null) unmarked(pending);
  return out;
}

/**
 * The organization format reference of the source `source` (the text of artifacts/FORMAT.md).
 *
 * @param source the text of the source; CRLF line endings are read as LF.
 * @param origin the name of the source, for the messages (`artifacts/FORMAT.md`).
 * @throws FormatReferenceError naming the file and the line when a marker or a field table is malformed.
 */
export function generateFormatReference(source: string, origin = "artifacts/FORMAT.md"): string {
  const text = source.replace(/\r\n?/g, "\n");
  if (text.includes(NUL)) fail(origin, 0, "the source holds a NUL character");
  const blocks: Block[] = [];
  const body = removeRegions(text, findMarkers(text, origin), origin, blocks);
  const lines = writeTables(body, text, origin, blocks);
  // The H1 comes first (markdownlint MD041): the note follows it, then the body without its leading blank lines.
  const [title = "", ...rest] = lines;
  const out = [title, "", NOTE, "", rest.join("\n").replace(/^\n+/, "")].join("\n");
  if (out.includes("org-format")) fail(origin, 0, "a marker survived the generation");
  return out.endsWith("\n") ? out : `${out}\n`;
}
