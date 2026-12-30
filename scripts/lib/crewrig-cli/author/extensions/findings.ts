// findings.ts — the findings of one organization extension (spec 0332 R2, R8): its manifest, its name, its version and the SemVer of
// it, the version of its package.json, the name clash with the pinned core and library tiers, the claude.bin it may not declare,
// the launched commands and files (R11), and the artifact list that `author pack` writes. The version comparison against the base
// (R8, last item) is judged apart in versions.ts, since it needs the base commit.

import fs from "node:fs";
import path from "node:path";

import { readJsonFile } from "../../../extension/descriptors.ts";
import { textOr, valueAt } from "../../../extension/manifest.ts";
import { listedFiles } from "../../../extension/tree-files.ts";
import type { JsonValue } from "../../../extension/types.ts";
import { validateManifest } from "../../../extension/validate.ts";
import type { Finding } from "../output.ts";
import { SEMVER } from "../metadata.ts";
import { linkedPrefix } from "../../../packaging/tree-walk.ts";
import { artifactFiles } from "./artifact-files.ts";
import { ASSISTANTS } from "./declarations.ts";
import { launchesOf } from "./launched.ts";
import { MANIFEST_NAME, relativeMessage, stringMember, type OrgExtension } from "./model.ts";
import { lookupOf, scanExtension } from "./specifiers.ts";

/** The place of the acorn ESM build in a version root (spec 0332 R11), staged by the release build. */
export const ACORN_FILE = path.join("dist", "vendor", "acorn", "acorn.mjs");

export interface ExtensionContext {
  readonly orgDir: string;
  /** The version root: where the scripts, the descriptors and the pinned core and library trees are read from. */
  readonly versionRoot: string;
  /** The names of the core and library extensions of the pinned version, each with its tier. */
  readonly pinned: ReadonlyMap<string, string>;
  /** Why the pinned names cannot be read (an absent dist/extensions); the name clash then cannot be judged (R8). */
  readonly pinnedError: string | undefined;
  /** Whether a launched file that is not built is an error (`author pack`, R8) or a warning (`author check`). */
  readonly pack: boolean;
}

export interface ExtensionReport {
  readonly name: string;
  /** The findings of this extension except its version comparison; `error` findings block `pack`. */
  readonly findings: readonly Finding[];
  /** The version the manifest declares, when it is a string. */
  readonly version: string | undefined;
  /** The files of the artifact (spec 0332 R10), when the extension has no error; undefined otherwise. */
  readonly files: readonly string[] | undefined;
}

function errorOf(file: string, rule: string, message: string): Finding {
  return { severity: "error", file, rule, message };
}

/** The `claude.bin` that an organization extension may not declare: null, false and the empty string are not declared (R8). */
function declaresBin(manifest: NonNullable<OrgExtension["manifest"]>): boolean {
  return textOr(valueAt(manifest, "claude", "bin"), "") !== "";
}

/** The assistants of an extension's own list (R2): a non-empty list of distinct known assistants. */
function assistantsFindings(file: string, value: JsonValue | undefined): Finding[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length === 0) {
    return [errorOf(file, "assistants", "assistants must be a non-empty list of assistants")];
  }
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !ASSISTANTS.includes(item)) {
      out.push(
        errorOf(
          file,
          "assistants",
          `assistants holds a value that is not one of ${ASSISTANTS.join(", ")}`,
        ),
      );
    } else if (seen.has(item)) {
      out.push(errorOf(file, "assistants", `assistants repeats ${item}`));
    }
    if (typeof item === "string") seen.add(item);
  }
  return out;
}

/** The version of the package.json of an extension, or the reason it cannot be read (named relative to the organization). */
function packageVersion(ext: OrgExtension): { version: unknown } | { problem: string } {
  try {
    const pkg = readJsonFile(path.join(ext.dir, "package.json"));
    if (!(pkg instanceof Map)) return { problem: "is not a JSON object" };
    return { version: pkg.get("version") };
  } catch (error) {
    return {
      problem: relativeMessage(
        error instanceof Error ? error.message : String(error),
        ext.dir,
        ext.rel,
      ),
    };
  }
}

/**
 * The findings of one organization extension and, when it has none of error, the artifact list of `author pack` (spec 0332 R8,
 * R10, R11). Nothing of the extension is run: its launched files are parsed by the scan (specifiers.ts), never executed.
 */
export async function checkExtension(
  ctx: ExtensionContext,
  ext: OrgExtension,
): Promise<ExtensionReport> {
  const file = `${ext.rel}/${MANIFEST_NAME}`;
  const findings: Finding[] = [];
  const manifest = ext.manifest;
  if (manifest === undefined || ext.plain === undefined) {
    findings.push(
      errorOf(
        file,
        "manifest",
        `cannot be read or is not valid: ${ext.problem ?? "it is not a JSON object"}`,
      ),
    );
    return { name: ext.name, findings, version: undefined, files: undefined };
  }
  const version = stringMember(manifest, "version");

  try {
    for (const line of validateManifest(file, manifest, {
      libDir: path.join(ctx.versionRoot, "scripts", "lib"),
    })) {
      findings.push(errorOf(file, "manifest", line));
    }
  } catch (error) {
    findings.push(
      errorOf(
        file,
        "manifest",
        `cannot be validated: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
  if (stringMember(manifest, "name") !== ext.name) {
    findings.push(errorOf(file, "name", `its name must equal its directory name ${ext.name}`));
  }
  if (version === undefined || !SEMVER.test(version)) {
    findings.push(errorOf(file, "version", "its version is not a SemVer MAJOR.MINOR.PATCH"));
  }
  const pkg = packageVersion(ext);
  if ("problem" in pkg) {
    findings.push(
      errorOf(
        `${ext.rel}/package.json`,
        "package-version",
        `its package.json cannot be read, so its version cannot be compared: ${pkg.problem}`,
      ),
    );
  } else if (pkg.version !== version) {
    findings.push(
      errorOf(
        `${ext.rel}/package.json`,
        "package-version",
        "its version differs from the version of its extension.json",
      ),
    );
  }
  if (ctx.pinnedError !== undefined) {
    findings.push(
      errorOf(
        file,
        "name-clash",
        `the name cannot be judged against the pinned tiers: ${ctx.pinnedError}`,
      ),
    );
  } else if (ctx.pinned.has(ext.name)) {
    findings.push(
      errorOf(
        file,
        "name-clash",
        `the name ${ext.name} is also the name of the ${ctx.pinned.get(ext.name)} extension of the pinned version`,
      ),
    );
  }
  if (declaresBin(manifest)) {
    findings.push(
      errorOf(
        file,
        "claude-bin",
        "declares claude.bin, which an organization extension may not declare",
      ),
    );
  }
  findings.push(...assistantsFindings(file, manifest.get("assistants")));

  const launches = launchesOf(ext.name, manifest);
  findings.push(...launches.findings);

  let listed: string[];
  try {
    listed = listedFiles(ext.dir, ext.plain, ext.rel);
  } catch (error) {
    findings.push(errorOf(file, "tree", error instanceof Error ? error.message : String(error)));
    return { name: ext.name, findings, version, files: undefined };
  }

  const lookup = lookupOf(ext.dir);
  const present: string[] = [];
  for (const launch of launches.launches) {
    if (lookup.files.has(launch.rel)) {
      present.push(launch.rel);
      continue;
    }
    // A file beneath a link is not built: it is behind a link that is never followed (spec 0320 R11, plan v2 step 4).
    const link = linkedPrefix(ext.dir, launch.rel);
    if (link !== undefined) {
      findings.push({
        severity: "error",
        file,
        rule: "launched-link",
        message: `${launch.where} launches ${launch.rel}, which lies beneath ${link}, a link that is not followed`,
      });
      continue;
    }
    findings.push({
      severity: ctx.pack ? "error" : "warning",
      file,
      rule: "launched-missing",
      message: `${launch.where} launches ${launch.rel}, which is not built; ${ctx.pack ? "author pack writes no artifact until it is" : "author pack refuses it until it is"}`,
    });
  }

  let loaded: readonly string[] = [];
  if (present.length > 0) {
    const acorn = path.join(ctx.versionRoot, ACORN_FILE);
    if (!fs.existsSync(acorn)) {
      findings.push(
        errorOf(
          file,
          "parser",
          `cannot parse the launched files: ${ACORN_FILE} is missing from the version root`,
        ),
      );
    } else {
      const scan = await scanExtension({
        extDir: ext.dir,
        prefix: ext.rel,
        lookup,
        launched: present,
        listed: new Set(listed),
        acorn,
      });
      findings.push(...scan.findings);
      loaded = scan.loaded;
    }
  }

  const failed = findings.some((finding) => finding.severity === "error");
  return {
    name: ext.name,
    findings,
    version,
    files: failed ? undefined : artifactFiles(listed, present, loaded),
  };
}
