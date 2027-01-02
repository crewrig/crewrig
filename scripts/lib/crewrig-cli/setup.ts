// setup.ts — `node crewrig setup --cli <name>` (spec 0315 R6, R7, R12). It runs the spec 0256 setup of the CLI in
// two-root mode: framework content from the version root (this file's own version), organization files and the
// compiled organization components from the organization directory. The compile goes to a temporary directory
// outside the organization directory and is removed when the run ends, whatever its outcome. Nothing is written
// into the organization directory, and no `.gitignore` is created or changed.

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../build-components/types.ts";
import type { SetupDescriptor, StdinLike } from "../setup/descriptor.ts";
import { preflightOrganization } from "../setup/org-preflight.ts";
import { OverlayLinkError, refuseEscapingLink } from "../setup/org-roots.ts";
import { tierSources } from "../setup/tier-components.ts";
import { homeOf } from "../manage/entry.ts";
import {
  compileOrganization,
  loadVendoredYaml,
  recompileLibrary,
  temporaryDirectory,
} from "./compile.ts";
import { personalLinesMissing } from "./gitignore.ts";
import { extensionsGate } from "./extension/setup/gate.ts";
import { upstreamCatalogLine } from "./catalog.ts";
import type { CliName } from "./command-args.ts";

export interface SetupRequest {
  readonly versionRoot: string;
  readonly orgDir: string;
  readonly cli: CliName;
  readonly answers: readonly string[];
  readonly io: Io;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}

/** The organization files the framework requires (spec 0315 R6): their absence ends the run before anything is installed. */
const REQUIRED_ORGANIZATION_FILES = ["config/ORGANIZATION.md", "config/TOOLS.md"] as const;

async function descriptorOf(cli: CliName): Promise<SetupDescriptor> {
  switch (cli) {
    case "claude":
      return (await import("../setup/cli-claude.ts")).claudeDescriptor;
    case "gemini":
      return (await import("../setup/cli-gemini.ts")).geminiDescriptor;
    case "copilot":
      return (await import("../setup/cli-copilot.ts")).copilotDescriptor;
    case "antigravity":
      return (await import("../setup/cli-antigravity.ts")).antigravityDescriptor;
  }
}

/** Whether `rel` is a link out of the organization directory, dangling or not (spec 0315 R32). */
function escapesOrganization(orgDir: string, rel: string): boolean {
  try {
    refuseEscapingLink(orgDir, rel);
    return false;
  } catch (error) {
    if (error instanceof OverlayLinkError) return true;
    throw error;
  }
}

/**
 * The organization files that are absent; an empty list when every required one is present. A required path that is an
 * escaping link is not absent: the preflight refuses it with its own message (spec 0315 R32).
 */
export function missingRequiredFiles(orgDir: string): string[] {
  return REQUIRED_ORGANIZATION_FILES.filter(
    (rel) => !fs.existsSync(path.join(orgDir, rel)) && !escapesOrganization(orgDir, rel),
  );
}

/** Warn, once, about the personal `.gitignore` lines the organization lacks; the warning never changes the status. */
function warnIgnoreLines(request: SetupRequest): void {
  const missing = personalLinesMissing(request.orgDir);
  if (missing.length === 0) return;
  request.io.out(
    `crewrig setup: warning: .gitignore lacks ${missing.join(", ")}; run node crewrig build to add ${missing.length === 1 ? "it" : "them"}.`,
  );
}

export async function runSetupCommand(request: SetupRequest): Promise<number> {
  const { io, orgDir } = request;
  const missing = missingRequiredFiles(orgDir);
  if (missing.length > 0) {
    for (const rel of missing)
      io.err(`crewrig setup: ${rel} is missing in ${orgDir}; nothing was installed.`);
    return 1;
  }
  const yaml = await loadVendoredYaml(request.versionRoot);
  const versionRoot = request.versionRoot;
  if (preflightOrganization({ orgDir, command: "setup", io, versionRoot, yaml }) !== 0) return 1;
  warnIgnoreLines(request);

  const staging = temporaryDirectory();
  try {
    const compile = {
      versionRoot: request.versionRoot,
      orgDir,
      outDir: staging,
      io,
      env: request.env,
      platform: request.platform,
    };
    if ((await compileOrganization(compile)).status !== 0) return 1;
    // R22: the library tier is recompiled with the organization mapping only when that mapping declares something.
    const library = await recompileLibrary({ ...compile, cli: request.cli });
    if (library === "failed") return 1;
    const { runSetup } = await import("../setup/flow.ts");
    const descriptor = await descriptorOf(request.cli);
    const home = homeOf(request.env, request.platform);
    // The organization extensions are read before the flow creates any folder: the presence of an assistant is the one of the machine
    // (spec 0335 F2), and a fault of the lock or of the declarations is named before any change (spec 0335 R8).
    const extensions = extensionsGate({
      orgDir,
      cli: request.cli,
      env: request.env,
      platform: request.platform,
      home,
      versionRoot: request.versionRoot,
      yaml,
      io,
    });
    const code = await runSetup(descriptor, {
      argv: request.answers.flatMap((answer) => ["--answer", answer]),
      stdin: process.stdin as StdinLike,
      stdout: process.stdout,
      stderr: process.stderr,
      env: request.env,
      platform: request.platform,
      home,
      repoDir: request.versionRoot,
      org: {
        dir: orgDir,
        staging,
        library: library === "recompiled",
        sources: tierSources(orgDir, yaml),
        extensions: extensions.offered,
      },
      ...(extensions.step === undefined ? {} : { steps: { "org-extensions": extensions.step } }),
    });
    // R50: the one line after the summary of a successful run; it writes nothing and never changes the code.
    const upstream = code === 0 ? upstreamCatalogLine(orgDir, request.versionRoot) : undefined;
    if (upstream !== undefined) io.out(upstream);
    return code;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
