// evals.ts — `node crewrig author evals <skill> [--mock] [--out <dir>] [--org-dir <path>]` (spec 0320 R1, R2, R13): the
// evals of one skill of the organization, tier `org` or `community`, run with the runner of fork mode. Exit 0 when the
// runner exits 0, 1 for a blocking outcome or a failed precondition (the runner's 1 and 3; its text is printed escaped),
// 2 for a usage error, an unknown skill or an ambiguous one (no I/O). Nothing is written outside `dist/` of the
// organization directory: the output is `dist/evals/<skill>/` unless `--out` names a directory inside `dist/`, the
// runner's results file is not written, and the runner gets a fixed argument vector with no secret in it.
//
// The runner is called on the organization directory, so it finds the skills of that directory alone (never the version
// root's). The organization directory must be a git work tree with a commit: the runner's git calls read it, under the
// `safeGitConfigEnv` of this command. The runner takes its merge-base from `--base`; an organization has no CrewRig base
// branch, so the fixed `--base HEAD` makes the regression baseline the results committed at HEAD. Its environment is an
// allowlist (`childBaseEnv` of the runner, spec 0290 R42): no CREWRIG_* variable, no credential and no runner test seam
// reaches it.
//
// Only `--mock` runs (spec 0320 R24): a real run is refused once the evals file is known to exist and before the skill
// folder is scanned or any file of it is read, so no model is called, no usage is declared and no script of the
// organization runs. A `--mock` run refuses a link, an entry that is not a regular file and a file over 1 MiB in the
// skill folder, and the one check that runs a script, `exit_code`, before the runner starts.

import fs from "node:fs";
import path from "node:path";

import type { Io } from "../../build-components/types.ts";
import { scrubGitEnv } from "../../git-env.ts";
import { runGit } from "../../governance/git-run.ts";
import { ORGANIZATION_TIERS } from "../../setup/org-roots.ts";
import { childBaseEnv } from "../../skill-evals/claude-child.ts";
import { main as runSkillEvals, type CliIo } from "../../skill-evals/cli.ts";
import { checkOrgDir } from "../org-dir.ts";
import { componentFindings, type Component } from "./components.ts";
import { escapeOutput } from "./output.ts";
import { safeGitConfigEnv } from "./versions.ts";

export interface AuthorEvalsRequest {
  readonly argv: readonly string[];
  readonly cwd: string;
  /** The pinned version root. The runner's modules are loaded from it by import; nothing else is read from it. */
  readonly versionRoot: string;
  readonly io: Io;
}

const USAGE = "usage: node crewrig author evals <skill> [--mock] [--out <dir>] [--org-dir <path>]";

/** A skill directory name: one path segment, never `.` or `..`, never a leading `-`. */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

interface EvalsArguments {
  readonly skill: string;
  readonly mock: boolean;
  readonly out: string | undefined;
  readonly orgDir: string | undefined;
}

type EvalsParse =
  | ({ readonly ok: true } & EvalsArguments)
  | { readonly ok: false; readonly message: string };

function refuse(reason: string): EvalsParse {
  return { ok: false, message: `crewrig author evals: ${reason} ${USAGE}` };
}

/** Parse the arguments that follow `author evals`; a refusal writes nothing (code 2). */
export function parseEvalsArguments(argv: readonly string[]): EvalsParse {
  const names: string[] = [];
  let mock = false;
  let out: string | undefined;
  let orgDir: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--mock") {
      if (mock) return refuse("--mock is given twice.");
      mock = true;
    } else if (arg === "--out" || arg === "--org-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "" || value.startsWith("-")) {
        return refuse(`${arg} needs a value.`);
      }
      if (arg === "--out" ? out !== undefined : orgDir !== undefined) {
        return refuse(`${arg} is given twice.`);
      }
      if (arg === "--out") out = value;
      else orgDir = value;
      index += 1;
    } else if (arg.startsWith("-")) {
      return refuse("unknown option.");
    } else {
      names.push(arg);
    }
  }
  if (names.length === 0) return refuse("a skill is required.");
  if (names.length > 1) return refuse("give exactly one skill.");
  return { ok: true, skill: names[0] ?? "", mock, out, orgDir };
}

/**
 * `node crewrig author evals` (spec 0320 R13): the arguments are parsed first (code 2, nothing written), then the
 * organization directory is checked (0315 R4, code 1), then the skill, its evals file and the output directory are
 * resolved and checked, and only then is the runner called. An unexpected failure is one escaped line and code 1.
 */
export async function runAuthorEvals(request: AuthorEvalsRequest): Promise<0 | 1 | 2> {
  const parsed = parseEvalsArguments(request.argv);
  if (!parsed.ok) {
    request.io.err(parsed.message);
    return 2;
  }
  const org = checkOrgDir(request.cwd, "author evals", parsed.orgDir);
  if (!org.ok) {
    request.io.err(escapeOutput(org.message));
    return 1;
  }
  try {
    return await withSafeGit(() => evaluate(request, parsed, fs.realpathSync(org.dir)));
  } catch (error) {
    request.io.err(
      `crewrig author evals: ${escapeOutput(error instanceof Error ? error.message : String(error))}`,
    );
    return 1;
  }
}

/**
 * Run `run` in this process with the git environment of `safeGitConfigEnv` and without any other GIT_* variable of the
 * caller (a caller's GIT_DIR would steer the runner's git calls to another repository): `runGit` reads the process
 * environment when it is given none. The variables are restored after. The runner's fork-mode code is unchanged; only
 * this command's process sets them.
 */
async function withSafeGit<T>(run: () => Promise<T>): Promise<T> {
  const safe = safeGitConfigEnv();
  const kept = scrubGitEnv(process.env);
  const removed = Object.keys(process.env).filter((name) => !Object.hasOwn(kept, name));
  const names = [...new Set([...removed, ...Object.keys(safe)])];
  const previous = names.map((name) => [name, process.env[name]] as const);
  for (const name of removed) delete process.env[name];
  Object.assign(process.env, safe);
  try {
    return await run();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** The skill directories of `name` in the tiers of the organization: a directory or a link named so, in tier order. */
function skillRoots(orgDir: string, name: string): string[] {
  if (!SKILL_NAME.test(name)) return [];
  const roots: string[] = [];
  for (const tier of ORGANIZATION_TIERS) {
    const root = `artifacts/${tier}/skills/${name}`;
    const stat = fs.lstatSync(path.join(orgDir, root), { throwIfNoEntry: false });
    if (stat !== undefined && (stat.isDirectory() || stat.isSymbolicLink())) roots.push(root);
  }
  return roots;
}

/** True when `child` is strictly inside `parent`, both being real paths. */
function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * The real path of `target`: every segment that exists is resolved, the missing ones are appended. Undefined when an
 * existing segment cannot be resolved (a dangling link is judged as refused, never as a missing directory).
 */
function realOf(target: string): string | undefined {
  const missing: string[] = [];
  let existing = target;
  for (;;) {
    if (fs.lstatSync(existing, { throwIfNoEntry: false }) !== undefined) {
      try {
        return path.join(fs.realpathSync(existing), ...missing.reverse());
      } catch {
        return undefined;
      }
    }
    const parent = path.dirname(existing);
    if (parent === existing) return undefined;
    missing.push(path.basename(existing));
    existing = parent;
  }
}

/** `dist/` of the organization directory and the output root: both resolved, the root inside `dist/`, nothing written. */
function outputPlan(
  orgDir: string,
  cwd: string,
  out: string | undefined,
): { ok: true; dist: string; root: string } | { ok: false; message: string } {
  const distPath = path.join(orgDir, "dist");
  const dist = realOf(distPath);
  const linked = fs.lstatSync(distPath, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  if (linked || dist === undefined || !isInside(dist, orgDir)) {
    return {
      ok: false,
      message:
        "refused: dist/ of the organization directory is a symbolic link or leaves it; nothing was written.",
    };
  }
  const root = realOf(out === undefined ? path.join(dist, "evals") : path.resolve(cwd, out));
  if (root === undefined || !isInside(root, dist)) {
    return { ok: false, message: "refused: --out must be inside dist/; nothing was written." };
  }
  return { ok: true, dist, root };
}

/**
 * Create `<root>/<skill>` beneath `dist`, one segment at a time: each new directory is made with mkdir and its real path
 * is checked to lie inside `dist` before the next segment (spec 0320 R2, TOCTOU). Returns the real `<root>`.
 */
function createOutput(
  orgDir: string,
  dist: string,
  root: string,
  skill: string,
): { ok: true; dir: string } | { ok: false; message: string } {
  const refusedLink = "refused: --out must be inside dist/; a link leaves it.";
  if (fs.lstatSync(dist, { throwIfNoEntry: false }) === undefined) fs.mkdirSync(dist);
  const realDist = fs.realpathSync(dist);
  if (!isInside(realDist, orgDir)) return { ok: false, message: refusedLink };
  let current = realDist;
  const segments = [...path.relative(realDist, root).split(path.sep), skill];
  for (const segment of segments) {
    if (segment === "") continue;
    current = path.join(current, segment);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat === undefined) fs.mkdirSync(current);
    else if (stat.isSymbolicLink() || !stat.isDirectory())
      return { ok: false, message: refusedLink };
    current = fs.realpathSync(current);
    if (!isInside(current, realDist)) return { ok: false, message: refusedLink };
  }
  return { ok: true, dir: path.dirname(current) };
}

/** True when `dir` is a git work tree with a commit: the runner reads the skill from the git index. */
function isGitWorkTreeWithCommit(dir: string): boolean {
  const inside = runGit(["rev-parse", "--is-inside-work-tree"], { cwd: dir });
  if (inside.status !== 0 || inside.stdout.toString("utf8").trim() !== "true") return false;
  return runGit(["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: dir }).status === 0;
}

/**
 * True when the evals file holds an `exit_code` check, the one check that runs a script of the skill. A file that does not
 * parse is not judged here: the runner reports it before it runs any check.
 */
function hasScriptCheck(file: string): boolean {
  let doc: unknown;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return false;
  }
  const cases =
    typeof doc === "object" && doc !== null ? (doc as { evals?: unknown }).evals : undefined;
  if (!Array.isArray(cases)) return false;
  return cases.some((evalCase: unknown) => {
    const checks =
      typeof evalCase === "object" && evalCase !== null
        ? (evalCase as { checks?: unknown }).checks
        : undefined;
    return (
      Array.isArray(checks) &&
      checks.some(
        (check: unknown) =>
          typeof check === "object" &&
          check !== null &&
          (check as { type?: unknown }).type === "exit_code",
      )
    );
  });
}

/** The runner's text, one escaped line per line of it, on the command's own stream (the trailing newline is the stream's). */
function escapedWriter(write: (line: string) => void): (text: string) => void {
  return (text) => {
    const body = text.endsWith("\n") ? text.slice(0, -1) : text;
    if (body !== "") write(body.split("\n").map(escapeOutput).join("\n"));
  };
}

async function evaluate(
  request: AuthorEvalsRequest,
  args: EvalsArguments,
  orgDir: string,
): Promise<0 | 1 | 2> {
  const { io } = request;
  const roots = skillRoots(orgDir, args.skill);
  if (roots.length === 0) {
    io.err(
      `crewrig author evals: no skill named ${escapeOutput(args.skill)} in the organization directory (artifacts/org/skills or artifacts/community/skills).`,
    );
    return 2;
  }
  if (roots.length > 1) {
    io.err(
      `crewrig author evals: skill ${escapeOutput(args.skill)} is ambiguous: ${roots.join(" and ")}.`,
    );
    return 2;
  }
  const root = roots[0] ?? "";
  const plan = outputPlan(orgDir, request.cwd, args.out);
  if (!plan.ok) {
    io.err(`crewrig author evals: ${plan.message}`);
    return 1;
  }
  const evals = `${root}/evals/evals.json`;
  const stat = fs.lstatSync(path.join(orgDir, evals), { throwIfNoEntry: false });
  if (stat === undefined) {
    io.err(`crewrig author evals: no evals file: ${evals} is missing.`);
    return 1;
  }
  if (!args.mock) {
    io.err(
      "crewrig author evals: a real evals run is not offered from an organization repository in this version; --mock checks the wiring offline.",
    );
    return 1;
  }
  if (!stat.isFile() && !stat.isSymbolicLink()) {
    io.err(`crewrig author evals: ${evals} is not a regular file.`);
    return 1;
  }
  const skill: Component = {
    type: "skill",
    tier: root.split("/")[1] ?? "",
    name: args.skill,
    root,
    file: `${root}/SKILL.md`,
  };
  const found = componentFindings(orgDir, skill)[0];
  if (found !== undefined) {
    const reason =
      found.rule === "symlink"
        ? "is a symbolic link or a junction; author evals does not follow a link."
        : found.rule === "not-regular"
          ? "is not a regular file; author evals does not open it."
          : "is larger than 1 MiB; author evals does not read a file that large.";
    io.err(`crewrig author evals: ${escapeOutput(found.file)} ${reason}`);
    return 1;
  }
  if (hasScriptCheck(path.join(orgDir, evals))) {
    io.err(
      `crewrig author evals: ${evals} has an exit_code check, which runs a script of the skill; --mock does not run it in this version.`,
    );
    return 1;
  }
  if (!isGitWorkTreeWithCommit(orgDir)) {
    io.err(
      "crewrig author evals: the organization directory is not a git work tree with a commit; the runner reads the skill from the git index. Commit it first.",
    );
    return 1;
  }
  const output = createOutput(orgDir, plan.dist, plan.root, args.skill);
  if (!output.ok) {
    io.err(`crewrig author evals: ${output.message}`);
    return 1;
  }
  const cli: CliIo = {
    stdout: escapedWriter((line) => io.out(line)),
    stderr: escapedWriter((line) => io.err(line)),
  };
  const argv = [args.skill, "--out", output.dir, "--base", "HEAD", "--mock"];
  const code = await runSkillEvals(argv, childBaseEnv(process.env), orgDir, cli, {
    recordResults: false,
  });
  if (code === 0) return 0;
  return code === 2 ? 2 : 1;
}
