// prepare.ts — everything an organization install does before its first write (spec 0334 R10): each selected artifact is obtained (from the
// cache, or downloaded and kept), verified and extracted; every assistant's record is read and the same-name and publication-place checks
// run; then every (extension, assistant) pair is built into staging. A failure at any step stops the run with nothing placed. Placement and
// the consent to hooks come after, in install.ts.

import path from "node:path";

import type { Io } from "../../../extension/types.ts";
import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import {
  forgeClient,
  spawnTool,
  type ForgeClient,
  type Outcome,
  type ToolRunner,
} from "../../author/extensions/forge-tools.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { buildFor, type Built } from "./build.ts";
import { cachedArtifact, downloadArtifact } from "./fetch.ts";
import { foreignPlace, recordFor, sameNameElsewhere } from "./preflight.ts";
import { copyIn, linkIn, recordPathOf, type AssistantRecord } from "./record.ts";
import { supportedBy, type LockedExtension, type OrgSource } from "./source.ts";
import { verifyArtifact, type Verified } from "./verify.ts";

/** One selected extension after its checks: its verified artifact, the assistants it is built for, and the lines of the others. */
export interface PreparedExtension {
  readonly locked: LockedExtension;
  readonly verified: Verified;
  readonly builds: readonly Built[];
  readonly skipped: readonly string[];
}

/** The prepared run: the extensions, and the record of each assistant as it was read before any write. */
export interface Prepared {
  readonly extensions: readonly PreparedExtension[];
  readonly records: ReadonlyMap<ExtensionCli, AssistantRecord | undefined>;
}

export interface PrepareInput {
  readonly source: OrgSource;
  readonly selected: readonly LockedExtension[];
  /** The assistants the run writes to: requested, and present on this machine, in the report order. */
  readonly clis: readonly ExtensionCli[];
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly io: Io;
  readonly yaml: unknown;
  readonly versionRoot: string;
  readonly staging: string;
  readonly run?: ToolRunner;
  /** The directory the assistants start in for the same-name checks (spec 0335 F5); the process's directory by default. */
  readonly cwd?: string;
  /**
   * A client of the publication place made by the caller for several preparations (spec 0335 step 8), so that the tool is chosen once
   * for the whole run. Made here when absent.
   */
  readonly client?: ForgeClient;
}

/** The copy's entries that a removal by hand must reach (spec 0335 R10): each location and registration, and the record entry. */
export function removalHint(
  record: AssistantRecord | undefined,
  name: string,
  home: string,
  cli: ExtensionCli,
): string {
  const copy = copyIn(record, name);
  const places =
    copy === undefined
      ? []
      : copy.locations.map(
          (location) => `${location.path} (registration ${location.registration})`,
        );
  return ` (remove by hand: ${[...places, `the entry ${name} of ${recordPathOf(home, cli)}`].join("; ")})`;
}

/**
 * The client of the publication place, made once for the whole run: its tool choice and its token decision then hold for every download
 * of the run (spec 0334 R12).
 */
export function forgeClientOf(
  place: PublicationPlace,
  env: NodeJS.ProcessEnv,
  run: ToolRunner = spawnTool,
): ForgeClient {
  return forgeClient({
    target: { forge: place.forge, host: place.host, repository: place.repository },
    run,
    env,
  });
}

function clientOf(input: PrepareInput, place: PublicationPlace): ForgeClient {
  return forgeClientOf(place, input.env, input.run);
}

/** Obtain and verify one artifact: the cache when it holds the locked bytes, else a download to staging (spec 0334 R6, R7). */
async function verifiedOf(
  input: PrepareInput,
  locked: LockedExtension,
  client: ForgeClient | undefined,
): Promise<Outcome<Verified>> {
  const place: PublicationPlace | undefined = input.source.place;
  let bytes = cachedArtifact(input.home, locked);
  if (bytes === undefined) {
    if (place === undefined || client === undefined) {
      return {
        ok: false,
        message: `${locked.name}: the publication place is not declared; nothing was installed`,
      };
    }
    const downloaded = downloadArtifact({
      home: input.home,
      env: input.env,
      place,
      locked,
      staging: input.staging,
      client,
    });
    if (!downloaded.ok) return downloaded;
    bytes = downloaded.value;
  }
  return verifyArtifact({
    bytes,
    locked,
    dir: path.join(input.staging, "extract", locked.name),
    versionRoot: input.versionRoot,
    yaml: input.yaml,
  });
}

/** The checks of the records and of the same-name routes, for each assistant the run writes to (spec 0334 R8, R9). */
function recordChecks(
  input: PrepareInput,
  extensions: readonly {
    readonly verified: Verified;
    readonly supported: readonly ExtensionCli[];
  }[],
): Outcome<ReadonlyMap<ExtensionCli, AssistantRecord | undefined>> {
  const records = new Map<ExtensionCli, AssistantRecord | undefined>();
  for (const cli of input.clis) {
    const wanted = extensions.filter((item) => item.supported.includes(cli));
    if (wanted.length === 0) continue;
    const read = recordFor(input.home, cli);
    if (!read.ok) return read;
    records.set(cli, read.value);
    for (const item of wanted) {
      const name = item.verified.name;
      const place = input.source.place;
      const foreign = place === undefined ? undefined : foreignPlace(read.value, name, place);
      if (foreign !== undefined) {
        const hint = removalHint(read.value, name, input.home, cli);
        return { ok: false, message: `${foreign}${hint}; nothing was written` };
      }
      if (cli === "claude" || cli === "copilot") {
        const other = sameNameElsewhere(
          cli,
          name,
          input.home,
          input.env,
          input.platform,
          input.cwd,
        );
        if (!other.ok) return { ok: false, message: `${other.message}; nothing was written` };
      }
    }
  }
  return { ok: true, value: records };
}

/** The whole preparation of the run (spec 0334 R10): obtain and verify, check, then build every pair. */
export async function prepareOrg(input: PrepareInput): Promise<Outcome<Prepared>> {
  const verifiedAll: { locked: LockedExtension; verified: Verified }[] = [];
  const place = input.source.place;
  const client = place === undefined ? undefined : (input.client ?? clientOf(input, place));
  for (const locked of input.selected) {
    const verified = await verifiedOf(input, locked, client);
    if (!verified.ok) return verified;
    verifiedAll.push({ locked, verified: verified.value });
  }

  const supported = verifiedAll.map((item) => ({
    ...item,
    supported: supportedBy(item.verified.own, input.source.declared),
  }));
  const checked = recordChecks(
    input,
    supported.map((item) => ({ verified: item.verified, supported: item.supported })),
  );
  if (!checked.ok) return checked;

  const extensions: PreparedExtension[] = [];
  for (const item of supported) {
    const builds: Built[] = [];
    const skipped: string[] = [];
    for (const cli of input.clis) {
      if (!item.supported.includes(cli)) {
        skipped.push(`[SKIPPED] ${cli}: ${item.locked.name} is not supported by this assistant`);
        continue;
      }
      const built = await buildFor({
        cli,
        verified: item.verified,
        home: input.home,
        env: input.env,
        platform: input.platform,
        io: input.io,
        yaml: input.yaml,
        versionRoot: input.versionRoot,
        staging: input.staging,
      });
      if (!built.ok) return built;
      // A copy that holds a link (an `npm install` inside it, say) is named here, before any write (spec 0334 R8, R10).
      const link = linkIn(built.value.final);
      if (link !== undefined) {
        return {
          ok: false,
          message: `${item.locked.name}: ${link} is a link in the ${cli} copy at ${built.value.final}, which a copy does not hold; nothing was written`,
        };
      }
      builds.push(built.value);
    }
    extensions.push({ locked: item.locked, verified: item.verified, builds, skipped });
  }
  return { ok: true, value: { extensions, records: checked.value } };
}
