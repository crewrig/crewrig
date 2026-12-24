// org-overlay-read.ts — the reading and the validation of one organization overlay, shared by the preflight of `build` and
// `setup` (org-preflight.ts) and by `usage price` in the launcher form (spec 0315 R16, R17, R23; spec 0320 R14). The path
// comes from the overlay table of org-roots.ts, the link rule is the one of that table, and the validators are the ones
// below: no command keeps a second path rule or a second validator for an overlay.

import { createHash } from "node:crypto";
import fs from "node:fs";

import type { SetupCtx } from "./context.ts";
import { isAbsentOverlayFile, OverlayLinkError, overlayPath } from "./org-roots.ts";

/** One overlay as the preflight read it: its relative name, its path and its text (empty text is the absent case). */
export interface Overlay {
  readonly rel: string;
  readonly file: string;
  readonly text: string;
}

/** The outcome of one overlay: absent, or the reasons it is malformed (none when valid). */
export interface OverlayResult {
  readonly rel: string;
  readonly absent: boolean;
  readonly problems: readonly string[];
}

/** The file name of the organization price list (spec 0315 R23, spec 0320 R14). */
export const PRICES_FILE = "model-prices.org.json";

/**
 * The largest organization price list read, in bytes: 1 MiB, the bound this repository already gives one file it reads
 * whole (`MAX_FILE_BYTES` of crewrig-cli/author/components.ts). A table of thousands of entries is far below it.
 */
export const PRICES_MAX_BYTES = 1024 * 1024;

export function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? "";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The context of a run whose overlays are all in `orgDir`: the table of org-roots then routes every overlay there. */
export function overlayCtx(orgDir: string): Pick<SetupCtx, "repoDir" | "org"> {
  return { repoDir: orgDir, org: { dir: orgDir, staging: orgDir } };
}

/** Read one overlay of the organization directory and validate it; its path comes from the table (spec 0315 R16). */
export function inspect(
  orgDir: string,
  rel: string,
  validate: (overlay: Overlay) => string[],
): OverlayResult {
  let file: string;
  try {
    file = overlayPath(overlayCtx(orgDir), rel);
  } catch (error) {
    if (error instanceof OverlayLinkError) return { rel, absent: false, problems: [error.message] };
    throw error;
  }
  if (isAbsentOverlayFile(file)) return { rel, absent: true, problems: [] };
  if (!fs.statSync(file).isFile())
    return { rel, absent: false, problems: [`${rel}: is not a regular file`] };
  const text = fs.readFileSync(file, "utf8");
  return { rel, absent: false, problems: validate({ rel, file, text }) };
}

/** model-prices.org.json: a JSON object whose `entries` and `copilot`, when present, are objects (spec 0315 R23). */
export function pricesProblems(overlay: Pick<Overlay, "rel" | "text">): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(overlay.text);
  } catch (error) {
    return [`${overlay.rel}: not valid JSON: ${reasonOf(error)}`];
  }
  if (!isRecord(parsed)) return [`${overlay.rel}: the root is not an object`];
  const doc = parsed;
  return ["entries", "copilot"]
    .filter((key) => Object.hasOwn(doc, key) && !isRecord(doc[key]))
    .map((key) => `${overlay.rel}: ${key} is not an object`);
}

/**
 * The organization price list of one directory, read through the table of org-roots and validated by pricesProblems:
 * `absent` (the file does not exist or holds only whitespace: the primary source alone, spec 0315 R17), `table` (the
 * valid text, its path and the SHA-256 of its bytes), or `malformed` (the reasons, each naming the file). A link out of
 * the directory is malformed (spec 0315 R16). Nothing else of the directory is read.
 */
export type OrgPricesRead =
  | { readonly kind: "absent" }
  | {
      readonly kind: "table";
      readonly file: string;
      readonly text: string;
      readonly sha256: string;
    }
  | { readonly kind: "malformed"; readonly problems: readonly string[] };

type OverlayText =
  | { readonly kind: "absent" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "problem"; readonly problem: string };

/**
 * Reads one overlay file of at most `maxBytes` bytes through one descriptor: the type and the size are those of the
 * opened file, and at most `maxBytes + 1` bytes are read, so a file that grows after the open is refused too (no
 * stat-then-read gap). A missing file, or one holding only whitespace, is absent (spec 0315 R17).
 */
function readOverlayText(file: string, rel: string, maxBytes: number): OverlayText {
  const notRegular: OverlayText = { kind: "problem", problem: `${rel}: is not a regular file` };
  const tooLarge: OverlayText = {
    kind: "problem",
    problem: `${rel}: is larger than ${maxBytes} bytes`,
  };
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
    if (code === "EISDIR") return notRegular;
    return { kind: "problem", problem: `${rel}: cannot be read (${code ?? "error"})` };
  }
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()) return notRegular;
    if (opened.size > maxBytes) return tooLarge;
    const buffer = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total <= maxBytes) {
      const count = fs.readSync(fd, buffer, total, maxBytes + 1 - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > maxBytes) return tooLarge;
    const text = buffer.subarray(0, total).toString("utf8");
    return text.trim() === "" ? { kind: "absent" } : { kind: "text", text };
  } catch (error) {
    return { kind: "problem", problem: `${rel}: cannot be read (${reasonOf(error)})` };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The organization price list of one directory, read through the table of org-roots and validated by pricesProblems:
 * `absent` (the file does not exist or holds only whitespace: the primary source alone, spec 0315 R17), `table` (the
 * valid text, its path and the SHA-256 of its text), or `malformed` (the reasons, each naming the file; a file larger
 * than PRICES_MAX_BYTES is malformed, spec 0315 R23). A link out of the directory is malformed (spec 0315 R16).
 * Nothing else of the directory is read. `build`, `setup` (through inspectPrices) and `usage price` all use this read.
 */
export function readOrgPrices(orgDir: string): OrgPricesRead {
  let file: string;
  try {
    file = overlayPath(overlayCtx(orgDir), PRICES_FILE);
  } catch (error) {
    if (error instanceof OverlayLinkError) return { kind: "malformed", problems: [error.message] };
    throw error;
  }
  const read = readOverlayText(file, PRICES_FILE, PRICES_MAX_BYTES);
  if (read.kind === "absent") return { kind: "absent" };
  if (read.kind === "problem") return { kind: "malformed", problems: [read.problem] };
  const problems = pricesProblems({ rel: PRICES_FILE, text: read.text });
  if (problems.length > 0) return { kind: "malformed", problems };
  return {
    kind: "table",
    file,
    text: read.text,
    sha256: createHash("sha256").update(read.text).digest("hex"),
  };
}

/** The organization price list as the preflight of `build` and `setup` reads it: its problems, none when absent or valid. */
export function inspectPrices(orgDir: string): OverlayResult {
  const read = readOrgPrices(orgDir);
  return {
    rel: PRICES_FILE,
    absent: read.kind === "absent",
    problems: read.kind === "malformed" ? read.problems : [],
  };
}
