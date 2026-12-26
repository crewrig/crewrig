// list.ts — `node crewrig components` and the computation it shares with `init` and `author check` (spec 0331 R2, R11 to
// R14). The list runs the checks of `setup` first (the pinned index and its pin, the built library tier, the preflight of
// the organization overlays, the compile of the organization tiers, the library recompile of each CLI whose mapping declares
// something), all in a temporary directory that is removed afterwards. It prints none of the lines those checks print on
// success, and on failure it names the offending file and shows the standard error the check produced (R12).

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { Io } from "../../build-components/types.ts";
import { escapeControl } from "../../escape-control.ts";
import { CLIS, type Cli } from "../../setup/context.ts";
import { preflightFindings } from "../../setup/org-preflight.ts";
import { isDirectory, stagingGate } from "../../setup/tier-build.ts";
import { unreadableSourceProblems } from "../../setup/tier-components.ts";
import {
  compileOrganization,
  loadVendoredYaml,
  recompileLibrary,
  temporaryDirectory,
} from "../compile.ts";
import { checkOrgDir } from "../org-dir.ts";
import { IndexError, pinProblem, readComponentIndex } from "./index-file.ts";
import { buildModel } from "./model.ts";
import { renderComponents } from "./render.ts";
import { parseComponentsArguments } from "../command-args.ts";

/** The file the command writes, at the root of the organization directory (R1). */
export const COMPONENTS_FILE = "CREWRIG-COMPONENTS.md";

export type ListResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problems: readonly string[] };

export interface ListRequest {
  readonly versionRoot: string;
  readonly orgDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}

/** An Io that keeps every line, so a check's output is shown only on failure. */
interface Captured {
  readonly io: Io;
  readonly lines: string[];
}

function captured(): Captured {
  const lines: string[] = [];
  const io: Io = {
    out: (line) => void lines.push(line),
    err: (line) => void lines.push(line),
    errRaw: (text) => void lines.push(text),
  };
  return { io, lines };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(problems: readonly string[]): ListResult {
  return { ok: false, problems };
}

/**
 * The list of `orgDir` under the pinned version `versionRoot`, or the problems that stop it. Writes nothing outside its
 * temporary directory, which is removed before it returns.
 */
export async function computeList(request: ListRequest): Promise<ListResult> {
  const { versionRoot, orgDir, env, platform } = request;
  let index: ReturnType<typeof readComponentIndex>;
  try {
    index = readComponentIndex(versionRoot);
  } catch (error) {
    if (!(error instanceof IndexError)) throw error;
    return fail([error.message]);
  }
  const pin = pinProblem(orgDir, index.version);
  if (pin !== undefined) return fail([pin]);
  const missing = CLIS.filter((cli) => !isDirectory(stagingGate(versionRoot, cli, "library")));
  if (missing.length > 0)
    return fail([
      `the pinned version lacks its built library tier for ${missing.join(", ")}; install that version again`,
    ]);
  const scratch = temporaryDirectory();
  try {
    const yaml = await loadVendoredYaml(versionRoot);
    const check = captured();
    const found = preflightFindings({
      orgDir,
      command: "setup",
      io: check.io,
      versionRoot,
      yaml,
    });
    if (found.problems.length > 0) return fail(found.problems);
    const unreadable = unreadableSourceProblems(orgDir, yaml);
    if (unreadable.length > 0) return fail(unreadable);
    const compile = captured();
    const compiled = await compileOrganization({
      versionRoot,
      orgDir,
      outDir: scratch,
      io: compile.io,
      env,
      platform,
    });
    if (compiled.status !== 0)
      return fail([
        "the organization components do not compile; nothing was written",
        ...compile.lines,
      ]);
    const libraryRoots = new Map<Cli, string>();
    for (const cli of CLIS) {
      const outDir = path.join(scratch, `library-${cli}`);
      fs.mkdirSync(outDir, { recursive: true });
      const recompile = captured();
      const status = await recompileLibrary({
        versionRoot,
        orgDir,
        outDir,
        io: recompile.io,
        env,
        platform,
        cli,
      });
      if (status === "failed") return fail(recompile.lines);
      libraryRoots.set(cli, status === "recompiled" ? outDir : versionRoot);
    }
    const model = buildModel({
      versionRoot,
      orgDir,
      index,
      yaml,
      libraryRoot: (cli) => libraryRoots.get(cli) ?? versionRoot,
      organizationRoot: scratch,
    });
    return { ok: true, text: renderComponents(model) };
  } catch (error) {
    return fail([reason(error)]);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Write `text` as `COMPONENTS_FILE` in `orgDir`, through a temporary file and a rename, and only when the bytes differ.
 * Refuses a target that is a link or not a regular file, naming it. Returns whether the file was written.
 */
export function writeComponentsFile(orgDir: string, text: string): "written" | "unchanged" {
  const target = path.join(orgDir, COMPONENTS_FILE);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat !== undefined) {
    if (stat.isSymbolicLink() || !stat.isFile())
      throw new Error(
        `${COMPONENTS_FILE} is a link or not a regular file; remove it and run the command again`,
      );
    if (fs.readFileSync(target).equals(Buffer.from(text, "utf8"))) return "unchanged";
  }
  // Mode 0666 before the umask, as the files the scaffold writes: the atomic writer's 0600 is for private data.
  const temp = path.join(orgDir, `.${COMPONENTS_FILE}.tmp-${randomBytes(6).toString("hex")}`);
  fs.writeFileSync(temp, text, { flag: "wx", mode: 0o666 });
  try {
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  return "written";
}

export interface ComponentsRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: Io;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}

/** `node crewrig components [--org-dir <path>]` (spec 0331 R11, R12): exit 0 on success, 2 on a usage error, 1 otherwise. */
export async function runComponents(request: ComponentsRequest): Promise<number> {
  const { io } = request;
  const parsed = parseComponentsArguments(request.argv);
  if (!parsed.ok) {
    io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "components", parsed.orgDir);
  if (!org.ok) {
    io.err(org.message);
    return 1;
  }
  const result = await computeList({
    versionRoot: request.versionRoot,
    orgDir: org.dir,
    env: request.env,
    platform: request.platform,
  });
  if (!result.ok) {
    for (const problem of result.problems) io.err(escapeControl(`crewrig components: ${problem}`));
    io.err(
      `crewrig components: ${COMPONENTS_FILE} was not written; the existing file, if any, is unchanged.`,
    );
    return 1;
  }
  try {
    const outcome = writeComponentsFile(org.dir, result.text);
    io.out(
      `crewrig components: ${outcome === "written" ? "wrote" : "already up to date:"} ${path.join(org.dir, COMPONENTS_FILE)}.`,
    );
    return 0;
  } catch (error) {
    io.err(escapeControl(`crewrig components: ${reason(error)}`));
    return 1;
  }
}
