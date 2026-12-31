// pack.ts — `node crewrig author pack [<name>...]` (spec 0332 R10, R12, R13): writes one artifact `<name>-<version>.tgz` beneath
// `dist/extensions/` of the organization directory for each named organization extension, or for every one when none is named. The
// archive holds the files of the extension that the list of spec 0321 R8, the launched files and the files they load name (R10), in
// byte order, with no wrapper directory. Every artifact is built in memory first; nothing is written when any extension is refused,
// and each artifact is published through a temporary file and a rename. Exit 0 when written (or when there is nothing to package), 1
// when refused, 2 on a usage error. No code of the extension runs (R9).

import path from "node:path";

import { buildTar, gzipTar } from "../../packaging/tar-writer.ts";
import { fileEntries } from "../../packaging/tree-walk.ts";
import { checkOrgDir } from "../org-dir.ts";
import { escapeOutput, formatFinding, type Finding } from "./output.ts";
import { parseExtensionArguments } from "./extensions/args.ts";
import { blockingFindings, judge } from "./extensions/judge.ts";
import type { ExtensionReport } from "./extensions/findings.ts";
import { listExtensions, type OrgExtension } from "./extensions/model.ts";
import { artifactDir, writeAtomically } from "./extensions/publish.ts";

export interface AuthorPackRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: { out: (line: string) => void; err: (line: string) => void };
}

/** The archive file name of an extension at a version (spec 0332 R10). */
export function artifactName(name: string, version: string): string {
  return `${name}-${version}.tgz`;
}

/** An artifact built in memory: its file name, its bytes and the number of files it holds. */
export interface Archive {
  readonly file: string;
  readonly bytes: Buffer;
  readonly files: number;
}

/** The archive of an extension from its report (spec 0332 R10), built in memory; undefined when the report holds no file list. */
export function archiveOf(ext: OrgExtension, report: ExtensionReport): Archive | undefined {
  if (report.files === undefined || report.version === undefined) return undefined;
  return {
    file: artifactName(report.name, report.version),
    bytes: gzipTar(buildTar(fileEntries(ext.dir, report.files))),
    files: report.files.length,
  };
}

/** The findings that refuse the run, printed as the check prints them, with the one line that says nothing was written. */
function refuse(request: AuthorPackRequest, findings: readonly Finding[]): 1 {
  for (const finding of findings) request.io.out(formatFinding(finding));
  request.io.err("crewrig author pack: refused; nothing was written.");
  return 1;
}

async function pack(
  request: AuthorPackRequest,
  names: readonly string[],
  orgDir: string,
): Promise<0 | 1 | 2> {
  const known = listExtensions(orgDir).extensions.map((ext) => ext.name);
  const unknown = names.find((name) => !known.includes(name));
  if (unknown !== undefined) {
    request.io.err(
      `crewrig author pack: no organization extension is named ${escapeOutput(unknown)}.`,
    );
    return 2;
  }
  const judgement = await judge(
    orgDir,
    request.versionRoot,
    names.length > 0 ? names : undefined,
    true,
  );
  const blocking = blockingFindings(judgement);
  if (blocking.length > 0) return refuse(request, blocking);
  if (judgement.reports.length === 0) {
    request.io.out("author pack: no organization extension to package; nothing is written.");
    return 0;
  }
  // Every archive is built before the first write: one refusal leaves none written.
  const archives: Archive[] = [];
  for (const report of judgement.reports) {
    const ext = judgement.model.extensions.find((item) => item.name === report.name);
    const archive = ext === undefined ? undefined : archiveOf(ext, report);
    if (archive === undefined) return refuse(request, report.findings);
    archives.push(archive);
  }
  // The warnings of the check are printed here too: an author or a CI that runs pack alone sees them (spec 0332 R11).
  for (const report of judgement.reports) {
    for (const finding of report.findings) request.io.out(formatFinding(finding));
  }
  const dir = artifactDir(orgDir, true);
  if (!dir.ok) {
    request.io.err(dir.message);
    return 1;
  }
  for (const archive of archives) {
    writeAtomically(path.join(dir.dir, archive.file), archive.bytes);
    request.io.out(
      `author pack: wrote ${escapeOutput(path.join("dist", "extensions", archive.file))} (${archive.files} files)`,
    );
  }
  return 0;
}

/** `node crewrig author pack` (spec 0332 R13): the arguments first (code 2 writes nothing), then the organization directory, then the run. */
export async function runAuthorPack(request: AuthorPackRequest): Promise<0 | 1 | 2> {
  const parsed = parseExtensionArguments("pack", request.argv);
  if (!parsed.ok) {
    request.io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "author pack", parsed.orgDir);
  if (!org.ok) {
    request.io.err(escapeOutput(org.message));
    return 1;
  }
  try {
    return await pack(request, parsed.names, org.dir);
  } catch (error) {
    request.io.err(
      `crewrig author pack: ${escapeOutput(error instanceof Error ? error.message : String(error))}`,
    );
    return 1;
  }
}
