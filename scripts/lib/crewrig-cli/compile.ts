// compile.ts — the compile of the organization components that `build` and `setup` share (spec 0315 R5, R6, R18):
// the tiers `community` and `org` of the organization directory, in one build. Both read the organization mapping
// `model-mappings/<target>.org.yml` through the overlay table (R16, R22), and `setup` recompiles the shipped `library`
// tier with it when it declares something (R22).
// Framework data comes from the version root, the organization's configuration and components from the
// organization directory, and the output goes to a temporary directory the caller owns. The YAML library is the
// one staged in the version root (framework-release vendor step), imported here and handed to the build.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { main as buildComponents } from "../build-components/main.ts";
import type { Config, Io } from "../build-components/types.ts";
import { orgDeclaresNothing } from "../model-resolve/merge-mapping.ts";
import type { Cli } from "../setup/context.ts";
import { libraryConfig, LibraryProvenanceError } from "../setup/library-provenance.ts";
import { writeHookPreview } from "../org-hooks/preview.ts";
import { ORGANIZATION_TIERS, overlayPath } from "../setup/org-roots.ts";
import { tierDefinesComponent } from "../setup/tier-authored.ts";
import { createYamlText, toYamlLib } from "../yaml-text.ts";

/** Where the vendored js-yaml ESM build lives, relative to the version root. */
const YAML_FILE = path.join("dist", "vendor", "js-yaml", "js-yaml.mjs");

/** Whether the organization defines at least one component, in either tier (spec 0315 R18). */
export function definesComponent(orgDir: string): boolean {
  return ORGANIZATION_TIERS.some((tier) => tierDefinesComponent(orgDir, tier));
}

/** A fresh temporary directory, outside the organization directory (spec 0315 R6). */
export function temporaryDirectory(): string {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-compile-")));
}

/** The vendored YAML namespace of the version root. */
export async function loadVendoredYaml(versionRoot: string): Promise<unknown> {
  // test-select: loads scripts/lib/framework-release/vendor.ts
  return import(pathToFileURL(path.join(versionRoot, YAML_FILE)).href) as Promise<unknown>;
}

export interface CompileInput {
  readonly versionRoot: string;
  readonly orgDir: string;
  /** The output root: each tier lands at `<outDir>/dist/<tier>`. */
  readonly outDir: string;
  readonly io: Io;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}

/**
 * The path of an organization overlay file of a two-root run (spec 0315 R16): resolved through the overlay table, so
 * `model-mappings/<target>.org.yml` is the organization directory's file and never the version root's placeholder.
 */
export function overlayOf(versionRoot: string, orgDir: string): (rel: string) => string {
  return (rel) => overlayPath({ repoDir: versionRoot, org: { dir: orgDir, staging: "" } }, rel);
}

/** The outcome of `compileOrganization`: the build status (0 on success) and the lines of the hook preview (spec 0324 R8). */
export interface CompileResult {
  readonly status: number;
  readonly hookLines: readonly string[];
}

/**
 * Compile the organization tiers into `outDir`, then the preview of their hooks next to them (spec 0324 R8): both
 * `build` and `setup` run this one compile. The hook lines name each gap and refusal; only `build` prints them.
 */
export async function compileOrganization(input: CompileInput): Promise<CompileResult> {
  const yaml = await loadVendoredYaml(input.versionRoot);
  const status = await buildComponents({
    argv: ["--tier", ORGANIZATION_TIERS.join(" ")],
    env: input.env,
    platform: input.platform,
    entryFile: path.join(input.versionRoot, "scripts", "build-components.ts"),
    io: input.io,
    roots: {
      framework: input.versionRoot,
      source: input.orgDir,
      out: input.outDir,
      overlay: overlayOf(input.versionRoot, input.orgDir),
    },
    yaml,
  });
  if (status !== 0) return { status, hookLines: [] };
  const hookLines = writeHookPreview({
    orgDir: input.orgDir,
    outDir: input.outDir,
    versionRoot: input.versionRoot,
    platform: input.platform,
  });
  return { status, hookLines };
}

/** The organization mapping of `cli` when it exists and declares something (spec 0199 R9); undefined otherwise. */
export function declaringMapping(
  versionRoot: string,
  orgDir: string,
  cli: Cli,
  yamlNs: unknown,
): string | undefined {
  const file = overlayOf(versionRoot, orgDir)(`model-mappings/${cli}.org.yml`);
  if (fs.statSync(file, { throwIfNoEntry: false })?.isFile() !== true) return undefined;
  return orgDeclaresNothing(createYamlText(toYamlLib(yamlNs)), file) ? undefined : file;
}

/** What `recompileLibrary` did: nothing (no declaring mapping), a recompile into `outDir`, or a refusal. */
export type LibraryRecompile = "unchanged" | "recompiled" | "failed";

/**
 * Recompile the shipped `library` tier for `cli` into `outDir` with the organization mapping, when the mapping of that
 * CLI declares something (spec 0315 R22): sources from the version root's `artifacts/library/`, placeholder values
 * recovered from its compiled `dist/library` (library-provenance.ts), never from the organization's configuration.
 * A value that cannot be recovered is refused here, before anything is installed.
 */
export async function recompileLibrary(
  input: CompileInput & { readonly cli: Cli },
): Promise<LibraryRecompile> {
  const yaml = await loadVendoredYaml(input.versionRoot);
  if (declaringMapping(input.versionRoot, input.orgDir, input.cli, yaml) === undefined)
    return "unchanged";
  const mapping = `model-mappings/${input.cli}.org.yml`;
  let config: Config;
  try {
    config = libraryConfig(input.versionRoot, input.cli, createYamlText(toYamlLib(yaml)));
  } catch (error) {
    if (!(error instanceof LibraryProvenanceError)) throw error;
    input.io.err(
      `crewrig setup: cannot recompile the library tier with ${mapping}: ${error.message}; nothing was installed.`,
    );
    return "failed";
  }
  // Spec 0199 R22: a merge that falls back to the core mapping is recorded as a note on stderr, not an error.
  let fellBack = false;
  const io: Io = {
    ...input.io,
    err: (line) => {
      if (/^mapping-merge-note\t[^\t]*\tmerge-unavailable\t/.test(line)) fellBack = true;
      input.io.err(line);
    },
  };
  const status = await buildComponents({
    argv: ["--tier", "library", "--target", input.cli],
    env: input.env,
    platform: input.platform,
    entryFile: path.join(input.versionRoot, "scripts", "build-components.ts"),
    io,
    roots: {
      framework: input.versionRoot,
      source: input.versionRoot,
      out: input.outDir,
      overlay: overlayOf(input.versionRoot, input.orgDir),
    },
    yaml,
    config,
  });
  if (status !== 0) return "failed";
  input.io.out(
    fellBack
      ? `crewrig setup: compiled the library tier for ${input.cli} with the core mapping; ${mapping} was not applied (the merge was unavailable, spec 0199 R22).`
      : `crewrig setup: compiled the library tier for ${input.cli} with ${mapping}.`,
  );
  return "recompiled";
}
