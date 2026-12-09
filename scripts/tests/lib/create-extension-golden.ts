// create-extension-golden.ts — the stored per-mask manifests of the scaffolder (spec 0258 R29): for
// each of the 64 component masks, the exit status, the SHA-256 of the normalised stdout and stderr,
// and every file written (sorted path -> fingerprint of `create-extension-observe.ts`). They are
// regenerated from the TypeScript entry by create-extension-golden-regen.ts, and the entry is
// compared with them on every OS.

import fs from "node:fs";
import path from "node:path";

import { sha256 } from "./create-extension-observe.ts";
import type { Observed } from "./create-extension-observe.ts";

export const GOLDEN_DIR = path.resolve(import.meta.dirname, "..", "fixtures", "create-extension");

export const MASKS: readonly number[] = Array.from({ length: 64 }, (_, mask) => mask);

export interface Manifest {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly files: Record<string, string>;
}

export const nameOf = (mask: number): string => `combo${mask}`;

export const goldenFile = (mask: number, base: string = GOLDEN_DIR): string =>
  path.join(base, `mask-${String(mask).padStart(2, "0")}.manifest.json.golden`);

export function manifestOf(observed: Observed): Manifest {
  return {
    status: observed.status,
    stdout: sha256(observed.stdout),
    stderr: sha256(observed.stderr),
    files: observed.files,
  };
}

export function readGolden(mask: number): Manifest {
  return JSON.parse(fs.readFileSync(goldenFile(mask), "utf8")) as Manifest;
}

/** Store a manifest under `base`, unless the file there already holds the same text; true when it wrote. */
export function writeGolden(mask: number, manifest: Manifest, base: string = GOLDEN_DIR): boolean {
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  const file = goldenFile(mask, base);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return false;
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

/** The differences between two manifests, one line each; empty when they are the same. */
export function diffManifests(actual: Manifest, expected: Manifest): string[] {
  const lines: string[] = [];
  if (actual.status !== expected.status)
    lines.push(`status ${actual.status} != ${expected.status}`);
  if (actual.stdout !== expected.stdout) lines.push("stdout hash differs");
  if (actual.stderr !== expected.stderr) lines.push("stderr hash differs");
  for (const rel of new Set([...Object.keys(actual.files), ...Object.keys(expected.files)])) {
    if (actual.files[rel] !== expected.files[rel])
      lines.push(
        `${rel}: ${actual.files[rel] ?? "<absent>"} != ${expected.files[rel] ?? "<absent>"}`,
      );
  }
  return lines;
}
