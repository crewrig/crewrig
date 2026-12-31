// lock.ts — `node crewrig author lock <name>...` (spec 0332 R5, R6, R12, R13): for each named organization extension, writes its entry of
// the lock (`extensions/org/crewrig-extensions.lock.json`) computed from the artifact that `author pack` wrote for the version the
// extension declares; every other entry is left as it is. A name the lock holds and no extension holds has its entry removed. An
// artifact that is absent exits 1, naming the file, and nothing is written for any name. A name that neither holds is a usage error.
// The lock is written sorted, in two-space JSON with a final line feed, and only when its bytes change, so a second run is a no-op.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { JsonValue } from "../../extension/types.ts";
import { checkOrgDir } from "../org-dir.ts";
import { escapeOutput, formatFinding, type Finding } from "./output.ts";
import { parseExtensionArguments } from "./extensions/args.ts";
import { blockingFindings, judge } from "./extensions/judge.ts";
import { LOCK_FILE } from "./extensions/model.ts";
import { lockText } from "./extensions/lock-file.ts";
import { artifactDir, writeAtomically } from "./extensions/publish.ts";
import { artifactName } from "./pack.ts";

/** The lock entry of an extension at a version, whose artifact has the digest `sha256` (spec 0332 R5). */
export function lockEntry(name: string, version: string, sha256: string): Map<string, JsonValue> {
  return new Map<string, JsonValue>([
    ["version", version],
    ["tag", `${name}-v${version}`],
    ["asset", artifactName(name, version)],
    ["sha256", sha256],
  ]);
}

export interface AuthorLockRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: { out: (line: string) => void; err: (line: string) => void };
}

function refuse(request: AuthorLockRequest, findings: readonly Finding[]): 1 {
  for (const finding of findings) request.io.out(formatFinding(finding));
  request.io.err("crewrig author lock: refused; nothing was written.");
  return 1;
}

async function lock(
  request: AuthorLockRequest,
  names: readonly string[],
  orgDir: string,
): Promise<0 | 1 | 2> {
  const judgement = await judge(orgDir, request.versionRoot, names, false);
  const unknown = names.find((name) => !judgement.names.has(name));
  if (unknown !== undefined) {
    request.io.err(
      `crewrig author lock: no organization extension or lock entry is named ${escapeOutput(unknown)}.`,
    );
    return 2;
  }
  const blocking = blockingFindings(judgement);
  if (blocking.length > 0) return refuse(request, blocking);

  const dir = artifactDir(orgDir, false);
  if (!dir.ok) {
    request.io.err(dir.message);
    return 1;
  }
  const entries = new Map<string, JsonValue>(judgement.lock.entries);
  const written: string[] = [];
  for (const name of names) {
    const report = judgement.reports.find((item) => item.name === name);
    if (report === undefined || report.version === undefined) {
      // A name that only the lock holds: its stale entry is removed below, and no artifact is needed.
      entries.delete(name);
      continue;
    }
    const asset = artifactName(name, report.version);
    const artifact = path.join(dir.dir, asset);
    const stat = fs.lstatSync(artifact, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile()) {
      request.io.err(
        `crewrig author lock: the artifact ${escapeOutput(path.join("dist", "extensions", asset))} is missing; run author pack first. Nothing was written.`,
      );
      return 1;
    }
    const sha256 = createHash("sha256").update(fs.readFileSync(artifact)).digest("hex");
    entries.set(name, lockEntry(name, report.version, sha256));
    written.push(name);
  }

  const text = lockText(entries);
  const lockPath = path.join(orgDir, LOCK_FILE);
  const current = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, "utf8") : undefined;
  if (current !== text) writeAtomically(lockPath, Buffer.from(text, "utf8"));
  for (const name of written)
    request.io.out(`author lock: ${escapeOutput(name)} locked in ${escapeOutput(LOCK_FILE)}`);
  return 0;
}

/** `node crewrig author lock <name>...` (spec 0332 R13): the arguments first (code 2 writes nothing), then the organization directory. */
export async function runAuthorLock(request: AuthorLockRequest): Promise<0 | 1 | 2> {
  const parsed = parseExtensionArguments("lock", request.argv);
  if (!parsed.ok) {
    request.io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "author lock", parsed.orgDir);
  if (!org.ok) {
    request.io.err(escapeOutput(org.message));
    return 1;
  }
  try {
    return await lock(request, parsed.names, org.dir);
  } catch (error) {
    request.io.err(
      `crewrig author lock: ${escapeOutput(error instanceof Error ? error.message : String(error))}`,
    );
    return 1;
  }
}
