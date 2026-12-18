// seed-version-root.ts — hard-link seeding of a world's launcher cache (plan of issue #2428, step 4).
//
// On Windows every fresh world extracts the same archive (746 files) into its own cold ~/.crewrig, about 0.9 s each,
// and copying the extracted tree costs more than extracting it. A test file opts in with
// `trackRigs({ seedVersionRoots: true })`. For each archive (keyed by version and sha256) the launcher primes ONE seed
// per process, in a temporary root of its own, and the seed's treeDigest is recorded. A world of that archive then gets
// its version root rebuilt as directories with a hard link per file, so the launcher finds a complete cache entry (the
// marker and the descriptor included) and neither downloads nor extracts. Outside win32, and in a file that did not opt
// in, the cold path is unchanged.
//
// A hard link shares the bytes, the mode and the times of its file. So a write that changes one of them in place, by a
// test or by the CLI (directly, or through a link that setup placed into the root), reaches the seed and every later
// world of the process. A file opts in only when it does no such write under a version root. Unlink, rm, rename and the
// creation of a new file stay safe. The after() hook of this module is registered before the seed rig's own hook, so it
// checks the seeds before they are removed; it reports each seed that changed, by name, and fails the file.
//
// Any link error (EXDEV, EPERM, EMLINK, any other) removes the partial tree and returns false: the world takes the cold
// path. `platform` is a parameter so that a unit assertion exercises the link path on any machine.

import fs from "node:fs";
import path from "node:path";
import { after } from "node:test";
import {
  copyTemplate,
  pinOf,
  runLauncher,
  serveArchive,
  startServer,
  trackRigs,
  type Archive,
  type Rig,
} from "./launcher-rig.ts";
import { treeDigest } from "./org-toolchain.ts";

/** The platform on which an opted-in world takes its version root from a seed. */
const SEED_PLATFORM: NodeJS.Platform = "win32";

/** Links one file; a unit assertion of the fallback passes one that fails. */
export type LinkFile = (from: string, to: string) => void;

export interface SeedRequest {
  /** The world's rig: its `versions` directory receives the version root. */
  readonly rig: Rig;
  readonly archive: Archive;
  /** The test file opted in (`trackRigs({ seedVersionRoots: true })`); absent means it did not. */
  readonly optedIn?: boolean;
  /** The platform of the link path (default: the platform of the process). */
  readonly platform?: NodeJS.Platform;
  /** The link of one file (default: fs.linkSync). */
  readonly link?: LinkFile;
}

interface Seed {
  /** Named in a failure: the version and the start of the archive digest. */
  readonly label: string;
  /** `<seed home>/.crewrig/versions/<version>`, in the seed's own rig. */
  readonly root: string;
  /** treeDigest(root) right after the priming. */
  readonly digest: string;
}

const primed: Seed[] = [];
const seeds = new Map<string, Promise<Seed>>();

// Registered before the seed rig's own after() hook (node:test runs the after hooks of a file in registration order), so
// the seeds still exist when they are checked. A problem is reported, not thrown: node:test skips the after hooks that
// follow a throwing one, which would leave the file's servers and rigs undisposed. The file fails through its exit code.
after(() => {
  const problems = seedProblems();
  if (problems.length === 0) return;
  process.exitCode = 1;
  console.error(
    `${problems.join("; ")}. Check for an in-place write through a hard link into a version root, ` +
      "or a link that setup placed there, and keep that file out of seedVersionRoots.",
  );
});
const seedRigs = trackRigs();

/** What is wrong with a seed now, or undefined when its tree still has the digest recorded after the priming. */
function problemOf(seed: Seed): string | undefined {
  let now: string;
  try {
    now = treeDigest(seed.root);
  } catch {
    return "is missing";
  }
  return now === seed.digest ? undefined : "changed after its priming";
}

/**
 * One line per seed of this process that is missing or no longer has its recorded digest (empty when all are intact). A
 * changed seed means a world wrote through a hard link into its version root: an in-place write, or a link that setup
 * placed there.
 */
export function seedProblems(): string[] {
  return primed.flatMap((seed) => {
    const why = problemOf(seed);
    return why === undefined ? [] : [`the seed ${seed.label} at ${seed.root} ${why}`];
  });
}

/**
 * The launcher of the archive, run once in a rig of its own with no command: it fills its cache before it forwards
 * anything, so the cache entry the launcher wrote is what the seed keeps. A bare run ends with the CLI's usage and exit
 * code 2, which is not used. Returns the version root in that rig.
 */
async function primeRoot(archive: Archive): Promise<string> {
  const rig = seedRigs.make();
  const server = await startServer();
  try {
    serveArchive(server, archive);
    const dir = copyTemplate(rig, pinOf(archive));
    const run = await runLauncher(rig, dir, [], {
      env: { CREWRIG_RELEASE_BASE_URL: server.origin },
    });
    const root = path.join(rig.versions, archive.version);
    if (!fs.existsSync(root)) {
      throw new Error(
        `the launcher did not cache ${archive.version} (exit ${run.code}): ${run.out}`,
      );
    }
    return root;
  } finally {
    await server.close();
  }
}

function primeSeed(archive: Archive): Promise<Seed> {
  const key = `${archive.version}\0${archive.sha256}`;
  let seed = seeds.get(key);
  if (seed === undefined) {
    seed = primeRoot(archive).then((root) => {
      const made: Seed = {
        label: `${archive.version} (sha256 ${archive.sha256.slice(0, 12)})`,
        root,
        digest: treeDigest(root),
      };
      primed.push(made);
      return made;
    });
    seeds.set(key, seed);
  }
  return seed;
}

/** Rebuild `source` at `target`, which must not exist: a directory per directory, a hard link per regular file. */
function linkTree(source: string, target: string, link: LinkFile): void {
  fs.mkdirSync(target);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) linkTree(from, to, link);
    else if (entry.isFile()) link(from, to);
    else throw new Error(`${from} is neither a file nor a directory`);
  }
}

/**
 * Give the version root of `archive` in the world's rig the files of its seed, as hard links. Returns true when it did.
 * Returns false, with nothing left behind, when the file did not opt in, the platform is not win32, the root already
 * exists, or a link failed: the world then takes the cold path.
 */
export async function seedVersionRoot(request: SeedRequest): Promise<boolean> {
  const { rig, archive, optedIn, platform = process.platform, link = fs.linkSync } = request;
  if (!optedIn || platform !== SEED_PLATFORM) return false;
  const target = path.join(rig.versions, archive.version);
  if (fs.existsSync(target)) return false;
  const seed = await primeSeed(archive);
  try {
    fs.mkdirSync(rig.versions, { recursive: true });
    linkTree(seed.root, target, link);
    return true;
  } catch {
    // EXDEV, EPERM, EMLINK or any other failure: remove the links made so far. Removing a link removes a name only; the
    // seed keeps its file.
    fs.rmSync(target, { recursive: true, force: true });
    return false;
  }
}
