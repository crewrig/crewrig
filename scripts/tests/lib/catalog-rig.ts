// catalog-rig.ts — the fixture and the helpers shared by the two `crewrig catalog` test files
// (crewrig-catalog.test.ts and crewrig-catalog-security.test.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { type RunResult } from "./launcher-rig.ts";
import { IGNORE_TEXT, newWorld, treeDigest, type World } from "./org-rig.ts";

export const CATALOGS = ["teams", "expertise", "level"] as const;
export type Catalog = (typeof CATALOGS)[number];

export const WIN = process.platform === "win32";
export const NO_LINKS = WIN
  ? "creating a symbolic link needs a privilege that windows-latest runners lack"
  : false;
export const NO_CTRL_NAMES = WIN ? "Windows refuses control characters in a file name" : false;
export const SUMMARY = (n: number, c: number, s: number, o: number): string =>
  `Catalogs: ${n} new, ${c} changed, ${s} same, ${o} organization-only.`;
export const LEFT = (rel: string): string => `Left ${rel} (changed upstream; --overwrite names it)`;
// eslint-disable-next-line no-control-regex
export const CONTROL = /[\x00-\x09\x0b-\x1f\x7f]/;

export interface Fixture {
  world: World;
  dir: string;
}

/** A world and an organization directory whose catalogs equal the pinned ones; the version root is cached. */
export async function freshFixture(
  rigs: Parameters<typeof newWorld>[0],
  servers: Parameters<typeof newWorld>[1],
): Promise<Fixture> {
  const world = await newWorld(rigs, servers);
  const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
  const prime = await world.run(dir, "catalog", ["status"]);
  assert.ok(prime.code !== null, "the launcher ran");
  return { world, dir };
}

/** `node crewrig catalog <args>`; the exit code is never one of 10..14 (R3). */
export async function cat(f: Fixture, args: readonly string[], dir = f.dir): Promise<RunResult> {
  const run = await f.world.run(dir, "catalog", args);
  assert.ok(
    run.code === 0 || run.code === 1 || run.code === 2,
    `exit code ${run.code}: ${run.out}`,
  );
  return run;
}

export const pinnedDir = (f: Fixture, catalog: Catalog): string =>
  path.join(f.world.versionRoot(), "config", catalog);
export const orgFile = (f: Fixture, rel: string): string =>
  path.join(f.dir, "config", ...rel.split("/"));
export const pinnedBytes = (f: Fixture, rel: string): Buffer => {
  const [catalog, file] = rel.split("/") as [Catalog, string];
  return fs.readFileSync(path.join(pinnedDir(f, catalog), file));
};
/** Pinned entry names of a catalog, ascending byte order. */
export function pinnedNames(f: Fixture, catalog: Catalog): string[] {
  return fs
    .readdirSync(pinnedDir(f, catalog))
    .filter((n) => n.endsWith(".md") && !n.startsWith("."))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}
export const totalPinned = (f: Fixture): number =>
  CATALOGS.reduce((sum, c) => sum + pinnedNames(f, c).length, 0);
export const lines = (run: RunResult): string[] =>
  run.stdout.split(/\r?\n/).filter((l) => l !== "");
export const crlf = (buf: Buffer): Buffer =>
  Buffer.from(buf.toString("utf8").replace(/\n/g, "\r\n"));

/** The organization's catalog files (names), to prove no temporary file is left next to them. */
export function orgNames(f: Fixture): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of CATALOGS) {
    const d = path.join(f.dir, "config", c);
    out[c] = fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
  }
  return out;
}

/** A difference of every kind: 2 new in teams, 1 changed in expertise, 1 new in level, 2 organization-only. */
export function diverge(f: Fixture): void {
  fs.rmSync(orgFile(f, "teams/ATLAS.md"));
  fs.rmSync(orgFile(f, "teams/FORGE.md"));
  fs.appendFileSync(orgFile(f, "expertise/BACKEND-JAVA.md"), "\nLocal edit.\n");
  fs.rmSync(orgFile(f, "level/EXPERT.md"));
  fs.writeFileSync(orgFile(f, "teams/OPS.md"), "# OPS\n");
  fs.writeFileSync(orgFile(f, "level/ZEN.md"), "# ZEN\n");
}
