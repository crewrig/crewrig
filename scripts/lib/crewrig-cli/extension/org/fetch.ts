// fetch.ts — the artifact of a locked extension, from the cache or from the release the lock names (spec 0334 R6, R7). A download goes to a
// private staging directory, is hashed against the lock, and only then is kept in the per-user cache under its digest. The cache is checked
// against the lock at each use and downloaded again when it no longer matches. No script of the artifact runs, and no tool is needed when
// the cache holds the artifact (spec 0334 "cached and offline").

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import {
  forgeClient,
  type ForgeClient,
  type ToolRunner,
  type Outcome,
} from "../../author/extensions/forge-tools.ts";
import { spawnTool } from "../../author/extensions/forge-tools.ts";
import { cacheDirOf, stagingRootOf } from "./paths.ts";
import { DIGEST, SAFE_SEGMENT } from "./shapes.ts";
import type { LockedExtension } from "./source.ts";

export function digestOf(bytes: Buffer): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * The cached artifact of the lock, verified at this use; undefined when the cache holds none, and the stale entry is removed. A digest that
 * is not 64 lower-case hexadecimal characters names no file, so nothing is read or removed for it (spec 0334 R7).
 */
export function cachedArtifact(home: string, locked: LockedExtension): Buffer | undefined {
  if (!DIGEST.test(locked.sha256)) return undefined;
  const file = path.join(cacheDirOf(home), `${locked.sha256}.tgz`);
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return undefined;
  }
  if (digestOf(bytes) === locked.sha256) return bytes;
  fs.rmSync(file, { force: true });
  return undefined;
}

/** The folders of the flow hold downloaded artifacts, so only their owner may reach them. */
const PRIVATE_DIR = { recursive: true, mode: 0o700 } as const;

/**
 * A new private staging directory for one run, under the staging root, named for the run's process. The caller removes it on every
 * exit path that returns; a run ended by a signal runs none, so the folders of runs whose process is gone are removed first (R10).
 */
export function makeStaging(home: string): string {
  const root = stagingRootOf(home);
  fs.mkdirSync(root, PRIVATE_DIR);
  sweepStaging(root);
  return fs.mkdtempSync(path.join(root, `run-${process.pid}-`));
}

/** Whether a process with this id is running, or may be, when its signal is not ours to send (EPERM). */
function processRuns(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Remove each staging folder whose run's process is gone; a folder of a running process, or of another name, is kept. */
function sweepStaging(root: string): void {
  for (const entry of fs.readdirSync(root)) {
    const match = /^run-(\d+)-/.exec(entry);
    if (match === null || processRuns(Number(match[1]))) continue;
    fs.rmSync(path.join(root, entry), { recursive: true, force: true });
  }
}

/** Keep verified bytes in the cache under their digest: written beside the entry, then renamed over it. */
function keepInCache(home: string, digest: string, bytes: Buffer): void {
  const dir = cacheDirOf(home);
  fs.mkdirSync(dir, PRIVATE_DIR);
  const file = path.join(dir, `${digest}.tgz`);
  const temp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, bytes, { flag: "wx" });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export interface DownloadInput {
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly place: PublicationPlace;
  readonly locked: LockedExtension;
  /** The staging directory of the run: the download lands here and is removed by the caller. */
  readonly staging: string;
  readonly run?: ToolRunner;
  /** The client of the run's publication place: one per run, so that the tool is chosen once (spec 0334 R12). Made here when absent. */
  readonly client?: ForgeClient;
}

/**
 * The artifact of `locked` downloaded from its release at the publication place (spec 0334 R6). The release and the asset must exist
 * and be complete; the bytes must match the digest of the lock (R7). A verified artifact is kept in the cache.
 */
export function downloadArtifact(input: DownloadInput): Outcome<Buffer> {
  const { locked, place } = input;
  const fault = (message: string): Outcome<Buffer> => ({
    ok: false,
    message: `${locked.name} ${locked.version}: ${message}; nothing was installed`,
  });
  // The tag and the asset become a tool argument and the name of a file in the staging directory, and the digest names the cache entry:
  // each is judged before any tool runs (spec 0334 R6, R7).
  if (!SAFE_SEGMENT.test(locked.tag) || !SAFE_SEGMENT.test(locked.asset)) {
    return fault("the lock names a tag or an asset that is not one path segment");
  }
  if (!DIGEST.test(locked.sha256)) {
    return fault("the digest of the lock is not 64 lower-case hexadecimal characters");
  }
  const client =
    input.client ??
    forgeClient({
      target: { forge: place.forge, host: place.host, repository: place.repository },
      run: input.run ?? spawnTool,
      env: input.env,
    });
  const listed = client.listReleases();
  if (!listed.ok) return fault(listed.message);
  const release = listed.value.find((item) => item.tag === locked.tag);
  if (release === undefined)
    return fault(
      `${client.tool} lists no release ${locked.tag} at ${place.host}/${place.repository}`,
    );
  const asset = release.assets.find((item) => item.name === locked.asset);
  if (asset === undefined)
    return fault(`${client.tool} finds no asset ${locked.asset} in release ${locked.tag}`);
  if (!asset.complete)
    return fault(`${client.tool} reports asset ${locked.asset} as incompletely uploaded`);
  const got = client.download(locked.tag, asset, input.staging);
  if (!got.ok) return fault(got.message);
  const bytes = fs.readFileSync(got.value);
  fs.rmSync(got.value, { force: true });
  if (digestOf(bytes) !== locked.sha256) {
    return fault("the downloaded asset does not match the digest of the lock");
  }
  keepInCache(input.home, locked.sha256, bytes);
  return { ok: true, value: bytes };
}
