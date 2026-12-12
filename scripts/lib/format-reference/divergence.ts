// divergence.ts — the divergence check of the organization format reference against the field
// inventory of `build` (spec 0320 R6, R22 (e); delta-01 R22 (e), R23).
//
// Pure: the generated reference text and the inventory in, the findings out. It reads no file. Every
// table whose header begins `Field` or `Key`, then `Type`, is a field table: its first three columns
// must be `Field`, `Type`, `Read by build`, and each `Read by build` cell must be `yes` or `no`. Each
// row is then compared with the inventory. Findings come in document order (the table, then its rows),
// and the inventory entries that no `yes` row documents come last, in inventory order.
//
// The cases: a `yes` row with no inventory entry (documented, not validated); a `no` row with an
// inventory entry (documented as not read, but read); a `Type` cell that differs from the inventory's;
// an inventory entry with no `yes` row (validated, not documented); and the two malformed cases, a
// header with other first columns and a `Read by build` cell that is neither `yes` nor `no`.

import type { Field } from "../build-components/field-inventory.ts";

/** The case a finding names: the four of R22 (e) and the two malformed-table cases. */
export type FindingCase =
  | "documented-not-validated"
  | "documented-not-read"
  | "type-mismatch"
  | "validated-not-documented"
  | "malformed-header"
  | "malformed-read-by-build";

/** One divergence. `subject` is the field path, or `table line <n>` and `row <m>` for a malformed table. */
export interface Finding {
  readonly subject: string;
  readonly case: FindingCase;
  readonly message: string;
}

const SEPARATOR = /^\|(\s*:?-+:?\s*\|)+$/;
const REQUIRED_HEADER: readonly string[] = ["Field", "Type", "Read by build"];

/** The cells of a table row, trimmed, without the outer pipes. */
function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** The field path a first cell names: its text without the backticks the generator puts around it. */
function pathOf(cell: string): string {
  const match = /^`([^`]+)`$/.exec(cell);
  return match === null ? cell : match[1];
}

/**
 * The divergences of `reference` from `inventory`, in the order the module comment gives.
 *
 * @param reference the generated organization format reference (the text of its Markdown file).
 * @param inventory the fields `build` reads or validates (`FIELD_INVENTORY`).
 */
export function divergenceFindings(reference: string, inventory: readonly Field[]): Finding[] {
  const lines = reference.split("\n");
  const findings: Finding[] = [];
  const byPath = new Map(inventory.map((field) => [field.path, field]));
  const documentedYes = new Set<string>();

  for (let i = 0; i + 1 < lines.length; i += 1) {
    const isTable = lines[i].trim().startsWith("|") && SEPARATOR.test(lines[i + 1].trim());
    if (!isTable) continue;
    let end = i + 2;
    while (end < lines.length && lines[end].trim().startsWith("|")) end += 1;
    const header = cellsOf(lines[i]);
    if ((header[0] === "Field" || header[0] === "Key") && header[1] === "Type") {
      const table = `table line ${i + 1}`;
      if (!REQUIRED_HEADER.every((name, column) => header[column] === name)) {
        findings.push({
          subject: table,
          case: "malformed-header",
          message: `first columns are ${header.slice(0, 3).join(", ")}; expected ${REQUIRED_HEADER.join(", ")}`,
        });
      }
      for (let r = i + 2; r < end; r += 1) {
        const cells = cellsOf(lines[r]);
        const at = `${table} row ${r - i - 1}`;
        const readByBuild = cells[2];
        if (readByBuild !== "yes" && readByBuild !== "no") {
          findings.push({
            subject: at,
            case: "malformed-read-by-build",
            message: `Read by build is '${readByBuild ?? ""}' for '${pathOf(cells[0] ?? "")}'; expected yes or no`,
          });
          continue;
        }
        const path = pathOf(cells[0] ?? "");
        const entry = byPath.get(path);
        if (readByBuild === "no") {
          if (entry !== undefined) {
            findings.push({
              subject: path,
              case: "documented-not-read",
              message: "the reference marks it as not read by build, but the inventory lists it",
            });
          }
          continue;
        }
        if (entry === undefined) {
          findings.push({
            subject: path,
            case: "documented-not-validated",
            message: "the reference marks it as read by build, but the inventory has no entry",
          });
          continue;
        }
        documentedYes.add(path);
        if (cells[1] !== entry.type) {
          findings.push({
            subject: path,
            case: "type-mismatch",
            message: `the reference documents type '${cells[1] ?? ""}', the inventory has '${entry.type}'`,
          });
        }
      }
    }
    i = end - 1;
  }

  for (const field of inventory) {
    if (documentedYes.has(field.path)) continue;
    findings.push({
      subject: field.path,
      case: "validated-not-documented",
      message: `build reads it as ${field.type}, and no row marks it as read by build`,
    });
  }
  return findings;
}
