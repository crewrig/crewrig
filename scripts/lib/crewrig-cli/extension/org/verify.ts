// verify.ts — the checks of an artifact before anything is installed from it (spec 0334 R7): the archive is extracted into a new directory,
// its extension.json bears the locked name and version, and every launched file is present. The launched files are the ones the manifest
// names (spec 0332 R11, launchesOf) and the files they load through a relative path (scanExtension: parsed, never run). Their union is the
// delivery of the builders (spec 0334 R1). Any refusal names the extension and the fault; nothing is written outside the directory given.

import fs from "node:fs";
import path from "node:path";

import { readTargetTable } from "../../../extension/descriptors.ts";
import { readManifest } from "../../../extension/manifest.ts";
import type { Manifest } from "../../../extension/manifest.ts";
import { validateManifest } from "../../../extension/validate.ts";
import { ACORN_FILE } from "../../author/extensions/findings.ts";
import { pathFaults } from "./artifact-paths.ts";
import { launchesOf } from "../../author/extensions/launched.ts";
import { lookupOf, scanExtension } from "../../author/extensions/specifiers.ts";
import { MANIFEST_NAME, stringMember } from "../../author/extensions/model.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import type { LockedExtension } from "./source.ts";
import { extractArchive } from "./archive.ts";

/** A verified artifact, extracted: its directory, its manifest, the assistants it names and the files it launches and loads. */
export interface Verified {
  readonly name: string;
  readonly version: string;
  readonly dir: string;
  readonly manifest: Manifest;
  /** The assistants the artifact's own `extension.json` names (spec 0332 R2), or undefined when it names none. */
  readonly own: readonly string[] | undefined;
  /** The launched files and the files they load, relative to the extension, sorted (spec 0334 R1). */
  readonly launched: readonly string[];
}

/** Every regular file beneath `dir`, relative and `/`-separated, in byte order; a link is not followed (none exists in an artifact). */
function filesUnder(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesUnder(dir, child));
    else if (entry.isFile()) out.push(child);
  }
  return out.sort((a, b) => (Buffer.compare(Buffer.from(a), Buffer.from(b)) < 0 ? -1 : 1));
}

/** Extract and check an artifact into `dir`, a new directory of the run (spec 0334 R7). */
export async function verifyArtifact(input: {
  readonly bytes: Buffer;
  readonly locked: LockedExtension;
  readonly dir: string;
  readonly versionRoot: string;
  /** The js-yaml namespace, which the command names are read with, as the builders read them. */
  readonly yaml: unknown;
}): Promise<Outcome<Verified>> {
  const { locked, dir } = input;
  const fault = (message: string): Outcome<Verified> => ({
    ok: false,
    message: `${locked.name} ${locked.version}: ${message}; nothing was installed`,
  });
  fs.mkdirSync(dir, { recursive: true });
  const refusal = extractArchive(input.bytes, dir);
  if (refusal !== undefined) return fault(refusal);
  const file = path.join(dir, MANIFEST_NAME);
  if (!fs.existsSync(file)) return fault(`the artifact holds no ${MANIFEST_NAME}`);
  let manifest: Manifest;
  try {
    manifest = readManifest(file);
  } catch {
    return fault(`the artifact's ${MANIFEST_NAME} is not a JSON object`);
  }
  if (stringMember(manifest, "name") !== locked.name) {
    return fault(`the artifact's ${MANIFEST_NAME} does not name ${locked.name}`);
  }
  if (stringMember(manifest, "version") !== locked.version) {
    return fault(`the artifact's ${MANIFEST_NAME} does not bear the locked version`);
  }

  // The manifest is validated for every assistant alike (spec 0334 R11): the plugin builders do not validate it themselves.
  const libDir = path.join(input.versionRoot, "scripts", "lib");
  const invalid = validateManifest(`${locked.name}/${MANIFEST_NAME}`, manifest, { libDir });
  if (invalid.length > 0) return fault(invalid.join("; "));
  // Only the emitter of an assistant writes its hook file, so an artifact may hold none, in any letter case (spec 0334 R11).
  const natives = new Set(
    Object.values(readTargetTable(libDir)).map((row) => row.hookFile.toLowerCase()),
  );
  const native = filesUnder(dir).find((rel) => natives.has(rel.toLowerCase()));
  if (native !== undefined) {
    return fault(
      `native hook file ${native} is not written by the flow; an artifact may not hold one`,
    );
  }

  // The values that the builders join into a path stay inside the extension, and a command's name is one segment (spec 0334 R7, R11).
  const escaping = pathFaults(dir, manifest, input.yaml);
  if (escaping.length > 0) return fault(escaping.join("; "));

  const scan = launchesOf(locked.name, manifest);
  const errors = scan.findings.filter((finding) => finding.severity === "error");
  if (errors.length > 0) return fault(errors.map((finding) => finding.message).join("; "));
  const lookup = lookupOf(dir);
  const present: string[] = [];
  for (const launch of scan.launches) {
    if (!lookup.files.has(launch.rel)) {
      return fault(`${launch.where} launches ${launch.rel}, which the artifact does not hold`);
    }
    present.push(launch.rel);
  }

  let loaded: readonly string[] = [];
  if (present.length > 0) {
    const acorn = path.join(input.versionRoot, ACORN_FILE);
    if (!fs.existsSync(acorn)) return fault(`${ACORN_FILE} is missing from the version root`);
    const result = await scanExtension({
      extDir: dir,
      prefix: `extensions/org/${locked.name}`,
      lookup,
      launched: present,
      listed: new Set(filesUnder(dir)),
      acorn,
    });
    const failed = result.findings.filter((finding) => finding.severity === "error");
    if (failed.length > 0) return fault(failed.map((finding) => finding.message).join("; "));
    loaded = result.loaded;
  }
  const launched = [...new Set([...present, ...loaded])].sort((a, b) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b)) < 0 ? -1 : 1,
  );
  const own = manifest.get("assistants");
  const names = Array.isArray(own)
    ? own.filter((item): item is string => typeof item === "string")
    : undefined;
  return {
    ok: true,
    value: { name: locked.name, version: locked.version, dir, manifest, own: names, launched },
  };
}
