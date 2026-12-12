// check.ts — `node crewrig author check` (spec 0320 R1, R11, R12): the five checks on the components of the organization
// directory, or on the named ones, printed as findings and a summary. Exit 0 when no finding is an error, 1 when one is,
// 2 for a usage error (no I/O). `--strict` makes each warning an error, and each version check that did not run (its
// `versions: skipped` notice) a `versions-skipped` error. Nothing is written in the organization directory
// (R2). Framework data comes from the version root alone: the vendored YAML library and the shared references.
//
// The checks: (a) the description cap of an agent or a command, and of each compiled output (dist/); (b) the skill
// quality lint of fork mode, run without the bundled scripts; (c) the version bump of a modified source whose base carries
// a provenance version; (d) the agent's metadata.model profile and the SemVer of metadata.provenance.version; (e) the
// mapping files. Every string that comes from outside is escaped when it is printed (output.ts).

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../../build-components/types.ts";
import { parseSkill } from "../../skill-quality/frontmatter.ts";
import { lintSkills } from "../../skill-quality/run.ts";
import type { SkillDir, YamlNamespace } from "../../skill-quality/types.ts";
import { loadVendoredYaml } from "../compile.ts";
import { checkOrgDir } from "../org-dir.ts";
import { parseCheckArguments, type CheckArguments } from "./check-args.ts";
import { componentFindings, listComponents, MAX_COMPONENTS, type Component } from "./components.ts";
import { outputFindings } from "./dist.ts";
import { frontFindings, provenanceVersion } from "./metadata.ts";
import { mappingFindings } from "./mappings.ts";
import { escapeOutput, formatFinding, jsonFinding, type Finding } from "./output.ts";
import { modifiedFiles, resolveBase, versionFindings, type VersionSource } from "./versions.ts";

export interface AuthorCheckRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly versionRoot: string;
  readonly io: Io;
}

interface Report {
  readonly findings: readonly Finding[];
  readonly components: number;
  readonly notices: readonly string[];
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
function emit(io: Io, json: boolean, strict: boolean, report: Report): 0 | 1 {
  const findings = unique(report.findings).map((finding) =>
    strict && finding.severity === "warning" ? { ...finding, severity: "error" as const } : finding,
  );
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;
  const notices = report.notices.map((notice) => escapeOutput(notice));
  const summary = `author check: ${report.components} component(s) checked: ${errors} error(s), ${warnings} warning(s).`;
  const text = [...notices, ...findings.map(formatFinding), summary].join("\n");
  if (json) {
    io.out(
      JSON.stringify({
        ok: errors === 0,
        data: {
          components: report.components,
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

async function check(
  request: AuthorCheckRequest,
  args: CheckArguments,
  orgDir: string,
): Promise<0 | 1 | 2> {
  const listing = listComponents(orgDir);
  const named = args.names.length > 0;
  if (listing.candidates.length > MAX_COMPONENTS) {
    const tooMany: Finding = {
      severity: "error",
      file: "artifacts",
      rule: "too-many",
      message: `the organization holds ${listing.candidates.length} components; author check reads at most ${MAX_COMPONENTS}, so none is read`,
    };
    return emit(request.io, args.json, args.strict, {
      findings: [...listing.findings, tooMany],
      components: 0,
      notices: [],
      base: undefined,
    });
  }
  const unknown = args.names.find(
    (name) => !listing.candidates.some((component) => component.name === name),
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
  const yaml = (await loadVendoredYaml(request.versionRoot)) as YamlNamespace;

  const findings: Finding[] = [...listing.findings];
  const notices: string[] = [];
  if (!named && selected.length === 0 && listing.findings.length === 0) {
    notices.push("author check: the organization defines no component.");
  }
  const skills: SkillDir[] = [];
  const versions: VersionSource[] = [];
  for (const component of selected) {
    const blocked = componentFindings(orgDir, component);
    if (blocked.length > 0) {
      findings.push(...blocked);
      continue;
    }
    const text = fs.readFileSync(path.join(orgDir, component.file), "utf8");
    const front = parseSkill(text, yaml).front;
    findings.push(...frontFindings(component, text, front, yaml));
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
    const lint = lintSkills(orgDir, yaml, skills, args.strict, {
      sharedRoot: path.join(request.versionRoot, "artifacts", "core", "shared", "references"),
      runScripts: false,
    });
    findings.push(...lint.findings);
  }

  // A version check that did not run: its notice, and under --strict an error too, so that the exit status shows it.
  const skipVersions = (reason: string): void => {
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
  let base: string | undefined;
  if (selected.length > 0) {
    const resolved = resolveBase(orgDir, args.base);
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

  findings.push(...outputFindings(orgDir, yaml, (name) => !named || args.names.includes(name)));
  findings.push(...mappingFindings(orgDir, request.versionRoot, yaml));

  return emit(request.io, args.json, args.strict, {
    findings,
    components: selected.length,
    notices,
    base,
  });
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
