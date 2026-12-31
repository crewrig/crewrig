// check.ts — `node crewrig author check` (spec 0320 R1, R11, R12): the six checks on the components of the organization
// directory, or on the named ones, printed as findings and a summary. Exit 0 when no finding is an error, 1 when one is,
// 2 for a usage error (no I/O). `--strict` makes each warning an error, and each version check that did not run (its
// `versions: skipped` notice) a `versions-skipped` error. Nothing is written in the organization directory
// (R2). Framework data comes from the version root alone: the vendored YAML library and the shared references.
//
// The checks: (a) the description cap of an agent or a command, and of each compiled output (dist/); (b) the skill
// quality lint of fork mode, run without the bundled scripts; (c) the version bump of a modified source whose base carries
// a provenance version; (d) the agent's metadata.model profile and the SemVer of metadata.provenance.version; (e) the
// mapping files; (f) the `name` that `build` reads, so that a component `build` skips is a `not-built` error. Every
// string that comes from outside is escaped when it is printed (output.ts).
// `checkComponents` runs the checks on an explicit list of components; `author promote` runs them on its one component
// through the same function (spec 0320 R15 (b)), so the two commands print the same findings in the same format.
// In the run without names, the list file CREWRIG-COMPONENTS.md is checked too (spec 0331 R13): see check-list.ts.
// The organization extensions of `extensions/org/` (spec 0332 R8) are checked by extensions/judge.ts when any exists, and their
// version comparison by extensions/versions.ts; with none, the run reports nothing about them.

import fs from "node:fs";
import path from "node:path";

import { createFrontmatter } from "../../build-components/frontmatter.ts";
import type { Io } from "../../build-components/types.ts";
import { parseSkill } from "../../skill-quality/frontmatter.ts";
import { lintSkills } from "../../skill-quality/run.ts";
import type { SkillDir, YamlNamespace } from "../../skill-quality/types.ts";
import { ORGANIZATION_TIERS } from "../../setup/org-roots.ts";
import { loadVendoredYaml } from "../compile.ts";
import { checkOrgDir } from "../org-dir.ts";
import { parseCheckArguments, type CheckArguments } from "./check-args.ts";
import { listFile } from "./check-list.ts";
import { componentFindings, listComponents, MAX_COMPONENTS, type Component } from "./components.ts";
import { outputFindings, type OutputScope } from "./dist.ts";
import { frontFindings, notBuiltFindings, provenanceVersion } from "./metadata.ts";
import { mappingFindings } from "./mappings.ts";
import { escapeOutput, formatFinding, jsonFinding, type Finding } from "./output.ts";
import { judge, wholeFindings, type Judgement } from "./extensions/judge.ts";
import { extensionVersionFindings } from "./extensions/versions.ts";
import { EXTENSIONS_DIR } from "./extensions/model.ts";
import { modifiedFiles, resolveBase, versionFindings, type VersionSource } from "./versions.ts";

export interface AuthorCheckRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: Io;
}

/** The result of one run of the checks, before it is printed. */
export interface Report {
  readonly findings: readonly Finding[];
  readonly components: number;
  readonly notices: readonly string[];
  readonly base: string | undefined;
  /** The organization extensions checked, when the organization has any extension, declarations or lock (spec 0332 R8). */
  readonly extensions?: number;
}

/**
 * What one run of the checks covers (spec 0320 R11, R12, R15): the components that (a) to (d) and (f) read, the compiled
 * outputs of (a), and the mapping files of (e).
 */
export interface CheckScope {
  readonly components: readonly Component[];
  readonly outputs: OutputScope;
  /** `author check` checks the mapping files; a promotion does not, since it judges its one component (R15 (b)). */
  readonly mappings: boolean;
}

/** The options of one run: the strictness of the lint, and the base of the versions check (`--base`, else the upstream). */
export interface CheckOptions {
  readonly strict: boolean;
  readonly base: string | undefined;
}

/** Each finding once: a link found on the way to several components is reported one time. */
function unique(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = `${finding.severity}\0${finding.file}\0${finding.line ?? ""}\0${finding.rule}\0${finding.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Print the report, as text or as the `--json` object, and return the exit status (0 or 1). */
export function printReport(io: Io, json: boolean, strict: boolean, report: Report): 0 | 1 {
  const findings = unique(report.findings).map((finding) =>
    strict && finding.severity === "warning" ? { ...finding, severity: "error" as const } : finding,
  );
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;
  // A notice that two checks print alike (the same skipped version check) is printed once.
  const notices = [...new Set(report.notices)].map((notice) => escapeOutput(notice));
  const counted =
    report.extensions === undefined
      ? `${report.components} component(s)`
      : `${report.components} component(s) and ${report.extensions} extension(s)`;
  const summary = `author check: ${counted} checked: ${errors} error(s), ${warnings} warning(s).`;
  const text = [...notices, ...findings.map(formatFinding), summary].join("\n");
  if (json) {
    io.out(
      JSON.stringify({
        ok: errors === 0,
        data: {
          components: report.components,
          ...(report.extensions === undefined ? {} : { extensions: report.extensions }),
          errors,
          warnings,
          base: report.base ?? null,
          notices,
        },
        findings: findings.map(jsonFinding),
      }),
    );
    io.err(text);
  } else {
    io.out(text);
  }
  return errors === 0 ? 0 : 1;
}

/** The notice of a version check that did not run (spec 0320 R12 (c)): one line, no finding. */
function skipped(reason: string): string {
  return `versions: skipped (${reason})`;
}

/**
 * The six checks of R12 on the components of `scope`: the front matter checks of each component, the `not-built` check
 * beside them (f), then the skill lint and the others, which keep their order. Nothing is printed and nothing is written:
 * `printReport` prints the result, so that `author check` and `author promote` print one format.
 */
export async function checkComponents(
  request: AuthorCheckRequest,
  orgDir: string,
  scope: CheckScope,
  options: CheckOptions,
): Promise<Report> {
  const yaml = (await loadVendoredYaml(request.versionRoot)) as YamlNamespace;
  const frontmatter = createFrontmatter(yaml);

  const findings: Finding[] = [];
  const notices: string[] = [];
  const skills: SkillDir[] = [];
  const versions: VersionSource[] = [];
  for (const component of scope.components) {
    const blocked = componentFindings(orgDir, component);
    if (blocked.length > 0) {
      findings.push(...blocked);
      continue;
    }
    const text = fs.readFileSync(path.join(orgDir, component.file), "utf8");
    const front = parseSkill(text, yaml).front;
    findings.push(...frontFindings(component, text, front, yaml));
    findings.push(
      ...notBuiltFindings(component, frontmatter.open(path.join(orgDir, component.file))),
    );
    versions.push({ file: component.file, version: provenanceVersion(front) });
    if (component.type === "skill") {
      skills.push({
        name: component.name,
        dir: path.join(orgDir, component.root),
        rel: component.root,
      });
    }
  }

  if (skills.length > 0) {
    const lint = lintSkills(orgDir, yaml, skills, options.strict, {
      sharedRoot: path.join(request.versionRoot, "artifacts", "core", "shared", "references"),
      runScripts: false,
    });
    findings.push(...lint.findings);
  }

  // A version check that did not run: its notice, and under --strict an error too, so that the exit status shows it.
  const skipVersions = (reason: string): void => {
    notices.push(skipped(reason));
    if (options.strict) {
      findings.push({
        severity: "error",
        file: "artifacts",
        rule: "versions-skipped",
        message: `the version check did not run (${reason}); --strict makes that an error`,
      });
    }
  };
  let base: string | undefined;
  if (scope.components.length > 0) {
    const resolved = resolveBase(orgDir, options.base);
    if (!resolved.ok) {
      skipVersions(resolved.reason);
    } else {
      const modified = modifiedFiles(orgDir, resolved.sha);
      if (!modified.ok) {
        skipVersions(modified.reason);
      } else {
        base = resolved.sha;
        findings.push(...versionFindings(orgDir, resolved.sha, modified.files, versions, yaml));
      }
    }
  }

  findings.push(...outputFindings(orgDir, yaml, scope.outputs));
  if (scope.mappings) findings.push(...mappingFindings(orgDir, request.versionRoot, yaml));

  return { findings, components: scope.components.length, notices, base };
}

async function check(
  request: AuthorCheckRequest,
  args: CheckArguments,
  orgDir: string,
): Promise<0 | 1 | 2> {
  const listing = listComponents(orgDir);
  const named = args.names.length > 0;
  const judgement = await judge(orgDir, request.versionRoot, named ? args.names : undefined, false);
  if (listing.candidates.length > MAX_COMPONENTS) {
    const tooMany: Finding = {
      severity: "error",
      file: "artifacts",
      rule: "too-many",
      message: `the organization holds ${listing.candidates.length} components; author check reads at most ${MAX_COMPONENTS}, so none is read`,
    };
    return printReport(request.io, args.json, args.strict, {
      findings: [...listing.findings, tooMany],
      components: 0,
      notices: [],
      base: undefined,
    });
  }
  // A name may be a component, an organization extension or a lock entry, or two of them (spec 0332 R8).
  const unknown = args.names.find(
    (name) =>
      !listing.candidates.some((component) => component.name === name) &&
      !judgement.names.has(name),
  );
  if (unknown !== undefined) {
    request.io.err(
      `crewrig author check: no component of the organization is named ${escapeOutput(unknown)}.`,
    );
    return 2;
  }
  const selected: readonly Component[] = named
    ? listing.candidates.filter((component) => args.names.includes(component.name))
    : listing.candidates;
  const notices: string[] = [];
  if (!named && selected.length === 0 && listing.findings.length === 0) {
    notices.push("author check: the organization defines no component.");
  }
  const report = await checkComponents(
    request,
    orgDir,
    {
      components: selected,
      outputs: {
        tiers: ORGANIZATION_TIERS,
        wants: (_type, name) => !named || args.names.includes(name),
      },
      mappings: true,
    },
    { strict: args.strict, base: args.base },
  );
  // The list file is read only in the run without names: a named run and `author promote` leave it alone (R13).
  const list = named ? undefined : await listFile(request.versionRoot, orgDir);
  const extension = extensionFindings(orgDir, args, judgement);
  return printReport(request.io, args.json, args.strict, {
    findings: [
      ...listing.findings,
      ...report.findings,
      ...extension.findings,
      ...(list?.findings ?? []),
    ],
    components: report.components,
    notices: [...notices, ...report.notices, ...extension.notices, ...(list?.notices ?? [])],
    base: report.base,
    ...(judgement.present ? { extensions: judgement.reports.length } : {}),
  });
}

/**
 * The findings of the organization extensions (spec 0332 R8): the whole-run findings of extensions/judge.ts, and the version
 * comparison of the selected extensions against the base, skipped with one notice (and a `versions-skipped` error under --strict)
 * when the base cannot be read, as the component comparison is.
 */
function extensionFindings(
  orgDir: string,
  args: CheckArguments,
  judgement: Judgement,
): { findings: Finding[]; notices: string[] } {
  if (!judgement.present) return { findings: [], notices: [] };
  const findings: Finding[] = [...wholeFindings(judgement)];
  const notices: string[] = [];
  const skip = (reason: string): void => {
    notices.push(skipped(reason));
    if (args.strict) {
      findings.push({
        severity: "error",
        file: "artifacts",
        rule: "versions-skipped",
        message: `the version check did not run (${reason}); --strict makes that an error`,
      });
    }
  };
  const judged = judgement.reports
    .filter((report) => report.version !== undefined)
    .map((report) => ({
      name: report.name,
      rel: `${EXTENSIONS_DIR}/${report.name}`,
      version: report.version,
    }));
  if (judged.length > 0) {
    const resolved = resolveBase(orgDir, args.base);
    if (!resolved.ok) skip(resolved.reason);
    else {
      const versions = extensionVersionFindings(orgDir, resolved.sha, judged);
      if (!versions.ok) skip(versions.reason);
      else findings.push(...versions.findings);
    }
  }
  return { findings, notices };
}

/**
 * `node crewrig author check` (spec 0320 R11): the arguments are parsed first (code 2 writes nothing), then the
 * organization directory is checked (0315 R4, code 1), then the components are checked. An unexpected failure is one
 * escaped line and code 1, never a launcher code.
 */
export async function runAuthorCheck(request: AuthorCheckRequest): Promise<0 | 1 | 2> {
  const parsed = parseCheckArguments(request.argv);
  if (!parsed.ok) {
    request.io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "author check", parsed.orgDir);
  if (!org.ok) {
    request.io.err(escapeOutput(org.message));
    return 1;
  }
  try {
    return await check(request, parsed, org.dir);
  } catch (error) {
    request.io.err(
      `crewrig author check: ${escapeOutput(error instanceof Error ? error.message : String(error))}`,
    );
    return 1;
  }
}
