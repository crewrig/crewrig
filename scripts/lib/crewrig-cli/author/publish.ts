// publish.ts — `node crewrig author publish [--dry-run | --propose]` (spec 0333 R1 to R8). It publishes each organization extension's
// version as a release of the publication place, with its archive as the one asset, then writes the lock from the bytes of the asset as
// the forge holds them, and with --propose opens the request that proposes that lock. The order of a run is fixed so that every check
// comes before the first write: the arguments; the checks of spec 0332 R8 without the version comparison and the lock entries; with
// --propose, a fetch of the default branch and of the dedicated branch; one listing of the releases; the packing of the extensions
// whose release holds no asset; then the publications, one by one, the first refused call ending the run. A rerun completes what is
// missing and repeats nothing. Exit 0 when nothing failed, 1 when a check, a call or a digest failed, 2 on a usage error.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import type { JsonValue } from "../../extension/types.ts";
import { checkOrgDir } from "../org-dir.ts";
import { escapeOutput, formatFinding, type Finding } from "./output.ts";
import { type Archive, archiveOf } from "./pack.ts";
import { lockEntry } from "./lock.ts";
import { parsePublishArguments, type PublishArguments } from "./extensions/args.ts";
import { readPublicationPlace, type PublicationPlace } from "./extensions/declarations.ts";
import { blockingFindings, judge, type Judgement } from "./extensions/judge.ts";
import { lockText } from "./extensions/lock-file.ts";
import { LOCK_FILE } from "./extensions/model.ts";
import { artifactDir, writeAtomically } from "./extensions/publish.ts";
import {
  forgeClient,
  redact,
  scrub,
  spawnTool,
  type ForgeAsset,
  type ForgeClient,
  type ForgeRelease,
  type Outcome,
  type ToolRunner,
} from "./extensions/forge-tools.ts";
import {
  authEnvironment,
  fetchRemote,
  probeRemote,
  type RemoteProbe,
  localView,
  lockAt,
  originForge,
  originLocation,
  openRequest,
  requestTarget,
  pushLock,
  PROPOSAL_BRANCH,
  sameLock,
  type RemoteView,
} from "./extensions/propose.ts";

export interface AuthorPublishRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: { out: (line: string) => void; err: (line: string) => void };
  /** The forge tools. Production spawns them; a test substitutes a stand-in. */
  readonly run?: ToolRunner;
  /** The environment of the tools and of git. Defaults to the process environment. */
  readonly env?: NodeJS.ProcessEnv;
}

/** What a run does with one organization extension (spec 0333 R3). */
type Action = "none" | "complete" | "create" | "attach" | "gone";

interface Plan {
  readonly name: string;
  readonly version: string;
  readonly tag: string;
  readonly asset: string;
  readonly action: Action;
  /** The release the forge holds under the tag, the one chosen when there are several. */
  readonly release: ForgeRelease | undefined;
  /** The digest that the lock holds for this version, from the work tree or else from the dedicated branch (spec 0333 R5). */
  readonly recorded: string | undefined;
}

/** The findings that refuse the run, as the check prints them, with the line that says nothing was written. */
function refuse(request: AuthorPublishRequest, findings: readonly Finding[]): 1 {
  for (const finding of findings) request.io.out(formatFinding(finding));
  request.io.err("crewrig author publish: refused; nothing was written.");
  return 1;
}

function fail(request: AuthorPublishRequest, message: string): 1 {
  request.io.err(`crewrig author publish: ${scrub(message, request.env ?? process.env)}`);
  return 1;
}

/** The lock entry of a name, when the lock holds one that is an object. */
function entryOf(
  entries: ReadonlyMap<string, JsonValue>,
  name: string,
): Map<string, JsonValue> | undefined {
  const entry = entries.get(name);
  return entry instanceof Map ? entry : undefined;
}

/** The digest that the entries hold for `name` at `version`, or undefined when they hold none for that version. */
function digestAt(
  entries: ReadonlyMap<string, JsonValue> | undefined,
  name: string,
  version: string,
): string | undefined {
  if (entries === undefined) return undefined;
  const entry = entryOf(entries, name);
  if (entry === undefined || entry.get("version") !== version) return undefined;
  const sha256 = entry.get("sha256");
  return typeof sha256 === "string" ? sha256 : undefined;
}

/** The release that the plan works on: a published one when the tag has several, else the only one (spec 0333 R3). */
function releaseUnder(releases: readonly ForgeRelease[], tag: string): ForgeRelease | undefined {
  const under = releases.filter((release) => release.tag === tag);
  return under.find((release) => !release.draft) ?? under[0];
}

function sha256Of(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Whether `bytes` is a gzip stream that reads to its end, the one check of an asset that no upload of this run vouches for. */
function readableArchive(bytes: Buffer): boolean {
  try {
    zlib.gunzipSync(bytes);
    return true;
  } catch {
    return false;
  }
}

/** What a dry run prints for a plan. */
function planned(plan: Plan): string {
  if (plan.action === "create") return `would create the release ${plan.tag} with ${plan.asset}`;
  if (plan.action === "attach") return `would attach ${plan.asset} to the release ${plan.tag}`;
  if (plan.action === "complete") return `would publish the draft release ${plan.tag}`;
  if (plan.action === "gone")
    return `would not publish ${plan.name} ${plan.version}: its asset is gone from ${plan.tag}`;
  return `${plan.tag} is released with its asset; nothing to publish`;
}

/** What a run prints once a publication call of a plan has succeeded. */
function done(plan: Plan): string {
  if (plan.action === "create") return `created the release ${plan.tag} with ${plan.asset}`;
  if (plan.action === "attach") return `attached ${plan.asset} to the release ${plan.tag}`;
  return `published the release ${plan.tag}`;
}

/** Run one publication call for a plan; the failure message when the forge refuses it, undefined when it succeeded or there is none. */
function publishOne(client: ForgeClient, plan: Plan, file: string | undefined): string | undefined {
  let out: Outcome<void> | undefined;
  if (plan.action === "create" && file !== undefined) out = client.createRelease(plan.tag, file);
  else if (plan.action === "attach" && file !== undefined) out = client.attachAsset(plan.tag, file);
  else if (plan.action === "complete") out = client.completeRelease(plan.tag);
  if (out !== undefined && !out.ok) return out.message;
  // A draft that receives its asset here is published too: an interrupted run leaves such a draft behind (spec 0333 R3).
  if (plan.action === "attach" && plan.release?.draft === true) {
    const published = client.completeRelease(plan.tag);
    return published.ok ? undefined : published.message;
  }
  return undefined;
}

/** The releases of the publication place, read again after a publication; the failure message when the forge cannot list them. */
function relisted(client: ForgeClient): ForgeRelease[] | string {
  const out = client.listReleases();
  return out.ok ? out.value : out.message;
}

async function publish(
  request: AuthorPublishRequest,
  args: PublishArguments,
  orgDir: string,
): Promise<0 | 1> {
  const env = request.env ?? process.env;
  const run = request.run ?? spawnTool;
  const io = request.io;

  // 1. The checks of spec 0332 R8 that need no forge: the entries of the lock are not among them (R2).
  const first: Judgement = await judge(orgDir, request.versionRoot, undefined, false);
  const blocking = blockingFindings(first);
  if (blocking.length > 0) return refuse(request, blocking);
  const extensions = first.model.extensions;
  if (extensions.length === 0 && first.lock.entries.size === 0) {
    io.out("author publish: no organization extension and no lock entry; nothing is published.");
    return 0;
  }
  const place: PublicationPlace | undefined = readPublicationPlace(orgDir);
  const location = originLocation(orgDir);
  const forge = location === undefined ? undefined : originForge(location, place);
  const granted = authEnvironment(location, forge, env);
  if (!granted.ok) return fail(request, `${granted.message}. Nothing was published.`);
  const auth = granted.value;

  // 2. With --propose, a read-only look at origin: a refused access stops the run here, before any check that reads a file (R6).
  let probe: RemoteProbe | undefined;
  let view: RemoteView = localView(orgDir);
  if (args.propose) {
    const looked = probeRemote(orgDir, auth);
    if (!looked.ok) return fail(request, `${looked.message}. Nothing was published.`);
    probe = looked.value;
  }

  // The version each organization extension declares; a version that cannot be read is a blocking finding above.
  const declared = extensions.flatMap((ext) => {
    const version = first.reports.find((report) => report.name === ext.name)?.version;
    return version === undefined ? [] : [{ name: ext.name, version }];
  });

  // 3. One listing of the releases of the publication place (a read: the forge is not written yet).
  let releases: ForgeRelease[] = [];
  let client: ForgeClient | undefined;
  if (declared.length > 0) {
    if (place === undefined)
      return fail(request, "the publication place is not declared. Nothing was published.");
    client = forgeClient({
      target: { forge: place.forge, host: place.host, repository: place.repository },
      run,
      env,
    });
    const listed = relisted(client);
    if (typeof listed === "string") return fail(request, `${listed}. Nothing was published.`);
    releases = listed;
  }

  // 4. A tag with several releases and none published, or an incomplete asset, ends the run before any write.
  for (const { name, version } of declared) {
    const tag = `${name}-v${version}`;
    const under = releases.filter((release) => release.tag === tag);
    if (under.length > 1 && under.every((release) => release.draft)) {
      return fail(
        request,
        `${tag} has ${under.length} releases and none is published; remove one by hand. Nothing was published.`,
      );
    }
    const incomplete = releaseUnder(releases, tag)?.assets.find((asset) => !asset.complete);
    if (incomplete !== undefined) {
      return fail(
        request,
        `the asset ${incomplete.name} of ${tag} is incompletely uploaded; remove it by hand. Nothing was published.`,
      );
    }
  }

  // 5. The packing of spec 0332 R10 and R11 for each extension whose release holds no asset (R2). It is judged and built before the
  // fetch and before any write; a refusal writes nothing.
  const heldAsset = (name: string, version: string): boolean =>
    releaseUnder(releases, `${name}-v${version}`)?.assets.some(
      (item) => item.name === `${name}-${version}.tgz`,
    ) ?? false;
  const packing = declared
    .filter(({ name, version }) => !heldAsset(name, version))
    .map((item) => item.name);
  const archives = new Map<string, Archive>();
  if (packing.length > 0) {
    const packed = await judge(orgDir, request.versionRoot, packing, true);
    const refused = blockingFindings(packed);
    if (refused.length > 0) return refuse(request, refused);
    for (const report of packed.reports) {
      const ext = packed.model.extensions.find((item) => item.name === report.name);
      const archive = ext === undefined ? undefined : archiveOf(ext, report);
      if (archive === undefined) return refuse(request, report.findings);
      archives.set(report.name, archive);
    }
  }

  // 6. With --propose, the fetch of the default branch and of the dedicated branch, after the checks above (plan v1-F5).
  if (probe !== undefined) {
    const fetched = fetchRemote(orgDir, probe);
    if (!fetched.ok) return fail(request, `${fetched.message}. Nothing was published.`);
    view = fetched.value;
  }

  // 7. The plan: what each extension needs, decided from the listing and the lock (spec 0333 R3, R5).
  const plans: Plan[] = declared.map(({ name, version }) => {
    const tag = `${name}-v${version}`;
    const asset = `${name}-${version}.tgz`;
    const release = releaseUnder(releases, tag);
    const recorded =
      digestAt(first.lock.entries, name, version) ??
      digestAt(lockAt(orgDir, view, view.branchSha), name, version);
    const held = release?.assets.some((item) => item.name === asset) ?? false;
    let action: Action;
    if (held) action = release?.draft === true ? "complete" : "none";
    else if (recorded !== undefined) action = "gone";
    else if (release === undefined) action = "create";
    else action = "attach";
    return { name, version, tag, asset, action, release, recorded };
  });
  const declaredNames = new Set(extensions.map((ext) => ext.name));
  const stale = [...first.lock.entries.keys()].filter((name) => !declaredNames.has(name));

  if (args.dryRun) {
    for (const plan of plans) io.out(`author publish: ${escapeOutput(planned(plan))}`);
    // The digest of an asset is known only once it is published; a stale entry is removed by the run (R7).
    const changes = [
      ...plans
        .filter(
          (plan) =>
            plan.action !== "gone" &&
            digestAt(first.lock.entries, plan.name, plan.version) === undefined,
        )
        .map((plan) => `${escapeOutput(plan.name)} ${escapeOutput(plan.version)}`),
      ...stale.map((name) => `remove ${escapeOutput(name)}`),
    ];
    io.out(
      changes.length === 0
        ? "author publish: the lock would not change."
        : `author publish: the lock would change for ${changes.join(", ")}; the digests are known after publication.`,
    );
    io.out("author publish: dry run; nothing was written, published or proposed.");
    return plans.some((plan) => plan.action === "gone") ? 1 : 0;
  }

  // 8. The archives of the extensions to publish are written beneath dist/extensions/, then each publication follows in turn.
  const toWrite = plans.flatMap((plan) => {
    const archive = archives.get(plan.name);
    return (plan.action === "create" || plan.action === "attach") && archive !== undefined
      ? [archive]
      : [];
  });
  let distDir: string | undefined;
  if (toWrite.length > 0) {
    const dir = artifactDir(orgDir, true);
    if (!dir.ok) {
      io.err(dir.message);
      return 1;
    }
    distDir = dir.dir;
    for (const archive of toWrite) writeAtomically(path.join(dir.dir, archive.file), archive.bytes);
  }
  const uploaded = new Map<string, string>();
  let published = 0;
  for (const plan of plans) {
    if (plan.action !== "create" && plan.action !== "attach" && plan.action !== "complete")
      continue;
    const archive = archives.get(plan.name);
    const file =
      archive !== undefined && distDir !== undefined ? path.join(distDir, archive.file) : undefined;
    if (client === undefined) return fail(request, "no forge client. Nothing was published.");
    const refusedBy = publishOne(client, plan, file);
    if (refusedBy !== undefined) {
      return fail(
        request,
        `${plan.tag}: ${refusedBy}. Stopped after ${published} publication(s); a rerun completes what is missing.`,
      );
    }
    published += 1;
    if (archive !== undefined) uploaded.set(plan.name, sha256Of(archive.bytes));
    io.out(`author publish: ${escapeOutput(done(plan))}`);
  }

  // 9. The lock is written from the bytes of each asset as the forge holds it, read again when this run published (spec 0333 R5).
  let failures = 0;
  const entries = new Map<string, JsonValue>(first.lock.entries);
  for (const name of stale) entries.delete(name);
  // Every version the lock records keeps its digest, whatever happens to its asset below: a refused read never drops it (R5).
  for (const plan of plans) {
    if (plan.recorded !== undefined)
      entries.set(plan.name, lockEntry(plan.name, plan.version, plan.recorded));
  }
  let current = releases;
  if (published > 0 && client !== undefined) {
    const again = relisted(client);
    if (typeof again === "string")
      return fail(
        request,
        `${again}. The releases published by this run stay; a rerun reads them.`,
      );
    current = again;
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-assets-"));
  try {
    for (const plan of plans) {
      if (plan.action === "gone") {
        failures += 1;
        io.err(
          `crewrig author publish: ${escapeOutput(plan.name)} ${escapeOutput(plan.version)}: its asset is gone from the publication place; a new version repairs it. The lock keeps the locked digest.`,
        );
        continue;
      }
      const release = releaseUnder(current, plan.tag);
      const asset: ForgeAsset | undefined = release?.assets.find(
        (item) => item.name === plan.asset,
      );
      if (client === undefined || asset === undefined) {
        failures += 1;
        io.err(
          `crewrig author publish: ${escapeOutput(plan.tag)}: the asset ${escapeOutput(plan.asset)} cannot be read back.`,
        );
        continue;
      }
      const got = client.download(plan.tag, asset, scratch);
      if (!got.ok) {
        failures += 1;
        io.err(`crewrig author publish: ${escapeOutput(plan.tag)}: ${redact(got.message, env)}.`);
        continue;
      }
      const bytes = fs.readFileSync(got.value);
      const digest = sha256Of(bytes);
      const sent = uploaded.get(plan.name);
      if (sent !== undefined && digest !== sent) {
        failures += 1;
        io.err(
          `crewrig author publish: ${escapeOutput(plan.tag)}: the asset ${escapeOutput(plan.asset)} is not the file that was uploaded; no entry is written for it. Remove the release by hand.`,
        );
        continue;
      }
      if (plan.recorded !== undefined && digest !== plan.recorded) {
        failures += 1;
        io.err(
          `crewrig author publish: ${escapeOutput(plan.name)} ${escapeOutput(plan.version)}: the published asset has another digest than the locked one; the lock keeps the locked digest.`,
        );
        continue;
      }
      if (sent === undefined && !readableArchive(bytes)) {
        failures += 1;
        io.err(
          `crewrig author publish: ${escapeOutput(plan.tag)}: the asset ${escapeOutput(plan.asset)} is not a readable archive.`,
        );
        continue;
      }
      entries.set(plan.name, lockEntry(plan.name, plan.version, digest));
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  const lockWritten = !sameLock(entries, first.lock.entries);
  if (lockWritten) {
    writeAtomically(path.join(orgDir, LOCK_FILE), Buffer.from(lockText(entries), "utf8"));
    io.out(`author publish: ${escapeOutput(LOCK_FILE)} written`);
  }

  // 10. The request, when asked for and when the lock differs from the default branch (spec 0333 R6).
  if (args.propose) {
    const defaultEntries = lockAt(orgDir, view, view.defaultSha) ?? new Map<string, JsonValue>();
    if (sameLock(defaultEntries, entries)) {
      io.out("author publish: the lock matches the default branch; no request is opened.");
    } else {
      const manual = `propose the lock by hand: push ${PROPOSAL_BRANCH} with one commit on the default branch that holds ${LOCK_FILE}, and open a request from it.`;
      if (location === undefined || forge === undefined || view.defaultBranch === undefined) {
        io.err(
          `crewrig author publish: the forge of origin is not determined, so nothing was pushed; ${manual}`,
        );
        failures += 1;
      } else {
        const pushed = pushLock(orgDir, view, lockText(entries), entries);
        if (!pushed.ok) {
          io.err(`crewrig author publish: ${redact(pushed.message, env)}; ${manual}`);
          failures += 1;
        } else {
          const opened = openRequest(
            requestTarget(location, forge, place),
            run,
            env,
            view.defaultBranch,
          );
          if (!opened.ok) {
            io.err(`crewrig author publish: ${redact(opened.message, env)}; ${manual}`);
            failures += 1;
          } else {
            io.out(
              `author publish: the lock request is ${opened.value === "opened" ? "opened" : "already open"}.`,
            );
          }
        }
      }
    }
  }

  if (published === 0 && !lockWritten && !args.propose && failures === 0) {
    io.out("author publish: nothing new; the lock is unchanged.");
  }
  return failures === 0 ? 0 : 1;
}

/** `node crewrig author publish` (spec 0333 R1): the arguments first (code 2 writes nothing), then the organization directory, then the run. */
export async function runAuthorPublish(request: AuthorPublishRequest): Promise<0 | 1 | 2> {
  const parsed = parsePublishArguments(request.argv);
  if (!parsed.ok) {
    request.io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "author publish", parsed.orgDir);
  if (!org.ok) {
    request.io.err(escapeOutput(org.message));
    return 1;
  }
  try {
    return await publish(request, parsed, org.dir);
  } catch (error) {
    request.io.err(
      `crewrig author publish: ${escapeOutput(error instanceof Error ? error.message : String(error))}`,
    );
    return 1;
  }
}
