// golden-reconcile.ts — the reconcile mode of the golden stores and its ledger (spec 0262 R17).
//
// MODEL_RESOLVE_GOLDEN_REGEN=1 (any OS) reconciles a store against the TypeScript twin instead of
// replaying it: an entry the twin still matches is kept byte-identical, one it no longer matches is
// rewritten or refused. Every read, write and refusal is appended, as one JSON array per line, to
// `$GOLDEN_RECONCILE_LEDGER/<pid>` when that variable names a directory. The driver
// (model-resolve-golden-regen.ts) decides from that ledger, never from an exit status, what was
// written, refused and read.

import fs from "node:fs";
import path from "node:path";

/** One ledger line: a read or a kept entry, a write, or a refusal naming its case and reason. */
export type Entry =
  | readonly ["READ" | "KEEP", string, string]
  | readonly ["WRITE", string, string]
  | readonly ["REFUSE", string, string, string];

/** True in reconcile mode, on any OS. */
export const reconciling = (): boolean => process.env["MODEL_RESOLVE_GOLDEN_REGEN"] === "1";

/** Append one entry to this process's ledger file, when a ledger directory is set. */
export function note(entry: Entry): void {
  const dir = process.env["GOLDEN_RECONCILE_LEDGER"];
  if (dir === undefined || dir === "") return;
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, String(process.pid)), `${JSON.stringify(entry)}\n`);
}

/** Every entry the processes of one run appended to the ledger directory `dir`. */
export function readLedger(dir: string): Entry[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((name) =>
    fs
      .readFileSync(path.join(dir, name), "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as Entry),
  );
}
