// guard.ts — the governance check of spec 0325 R3, R20, and the R4 warnings (checkTestSelect). It fails on: an
// undeclared opaque site (`import(<arg>)` or `require(<arg>)` whose argument is not one string literal, with no
// `test-select: loads` on its line or the line before), an undeclared wide site (a template whose expansion names 50
// files or more, with no declaration; a shell or Python one has no declaration syntax), a wide declaration (a glob of 50
// files or more on a wide site), a relative import that names no tracked file, a `loads` marker that declares no site
// (misplaced, from the graph facts), a declared glob (`loads`, `reads`, `scans`, or a capability `select.reads`) that
// matches no tracked file or is not a supported glob, a saturated capability closure (R20, saturation.ts), and a source
// file that cannot be read. It reads the same scanner and graph as the shadow decision (graph.ts, scan.ts), so the
// guard and the shadow cannot disagree about what a file reaches. It warns, never fails, on a literal path of a
// test file that names an existing repository path under a non-code tree while no `reads` glob covers it (R4).

import fs from "node:fs";
import path from "node:path";

import { globToRegExp } from "../glob-engine.ts";
import {
  readCapabilities,
  readReference,
  ReferenceNotFoundError,
} from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import { buildGraph } from "./graph.ts";
import { inSourceTree } from "./resolve.ts";
import { saturationFindings } from "./saturation.ts";
import { scanSource, type OpaqueSite, type Scan } from "./scan.ts";

const JS_TS = /\.(?:ts|mts|cts|js|mjs|cjs)$/;
const SHELL_PY = /\.(?:sh|py)$/;
const TEST_FILE = /^scripts\/tests\/.*\.(?:ts|mts|cts|js|mjs|cjs)$/;
/** Literal repository paths under a non-code tree (R4 heuristic): a directory or file that the test may read. */
const DATA_PATH =
  /(?<=["'`])((?:artifacts|config|docs|templates|ci|taskfiles|model-mappings|schemas|tests|hooks|\.github|\.claude|\.agents|\.gemini)\/[^"'`\s$]+)(?=["'`])/g;
/** The fs calls that read a path (R4 heuristic; a file with none of them is not a reader). */
const FS_READ = /\b(?:readFileSync|readdirSync|statSync|existsSync|readFile|readdir|readJson)\b/;

export interface GuardOutcome {
  /** 0 when there is no finding, 1 otherwise. Warnings never change it. */
  code: 0 | 1;
  /** One line per finding: `<file>:<line>: <kind>: <detail>`, in file order. */
  findings: string[];
  /** One line per warning: `<file>:<line>: <kind>: <detail>`. */
  warnings: string[];
  /** The source files (JS and TS under scripts/, hooks/, artifacts/) that were checked. */
  sources: number;
  /** The declared globs (`loads`, `reads`, `scans`, capability `select.reads`) that were checked. */
  declarations: number;
}

const firstLine = (e: unknown): string => String((e as Error).message ?? e).split("\n")[0] ?? "";

function readText(repo: string, file: string): string | undefined {
  try {
    return fs.readFileSync(path.join(repo, file), "utf8");
  } catch {
    return undefined;
  }
}

/** The finding name of an undeclared site, by its kind (R3): a shell or Python wide token has no declaration syntax. */
function siteFinding(file: string, site: OpaqueSite): string {
  if (site.kind === "opaque") return "undeclared-opaque-site";
  if (site.kind === "wide-declaration") return "wide-declaration";
  return SHELL_PY.test(file) ? "wide-site-unsupported" : "undeclared-wide-site";
}

/** The 1-based line of the first line that names `glob` (the declaration's own line), or 1. */
function lineOf(lines: readonly string[], glob: string): number {
  const i = lines.findIndex((l) => l.includes(glob));
  return i < 0 ? 1 : i + 1;
}

/** A glob's problem as a finding detail, or undefined when it is supported and matches a tracked file. */
function globProblem(glob: string, files: readonly string[]): string | undefined {
  let re: RegExp;
  try {
    re = globToRegExp(glob);
  } catch (e) {
    return `unsupported (${firstLine(e)})`;
  }
  return files.some((f) => re.test(f)) ? undefined : "matches-nothing";
}

/** Checks the repository at `repo` whose tracked files are `tracked` (repository-relative, POSIX). */
export function checkTestSelect(repo: string, tracked: readonly string[]): GuardOutcome {
  const files = [...new Set(tracked)].sort();
  const graph = buildGraph(files, (f) => readText(repo, f));
  const findings: string[] = [];
  const warnings: string[] = [];
  const sources = files.filter((f) => inSourceTree(f) && JS_TS.test(f));
  const reads: string[] = [];
  let declarations = 0;
  const declared = (f: string, line: number, role: string, glob: string): void => {
    declarations++;
    const problem = globProblem(glob, files);
    if (problem !== undefined)
      findings.push(`${f}:${line}: declared-glob: ${role} ${problem}: ${glob}`);
  };
  const testReads: { file: string; text: string; scanned: Scan }[] = [];

  for (const f of sources) {
    const text = readText(repo, f);
    if (text === undefined) {
      findings.push(`${f}:1: unreadable-source: the tracked file cannot be read`);
      continue;
    }
    let scanned: Scan;
    try {
      scanned = scanSource(text);
    } catch (e) {
      findings.push(`${f}:1: malformed-declaration: ${firstLine(e)}`);
      continue;
    }
    const lines = text.split("\n");
    const facts = graph.facts(f);
    for (const o of facts.undeclared)
      findings.push(`${f}:${o.line}: ${siteFinding(f, o)}: ${o.text}`);
    for (const u of facts.unresolved)
      findings.push(`${f}:${u.line}: unresolvable-import: ${u.spec}`);
    for (const n of facts.misplaced)
      findings.push(`${f}:${n}: misplaced-loads: no opaque or wide site on this line or the next`);
    for (const g of scanned.loads) declared(f, lineOf(lines, g), "loads", g);
    for (const g of scanned.reads) {
      declared(f, lineOf(lines, g), "reads", g);
      reads.push(g);
    }
    // A `scans` glob is checked like a `reads` glob (R15 (a)): it must be supported and match a tracked file. It is
    // covered for uncovered-read below, so a suite that moves a read to a directive does not start to warn.
    for (const g of scanned.scans) {
      declared(f, lineOf(lines, g), "scans", g);
      reads.push(g);
    }
    if (TEST_FILE.test(f)) testReads.push({ file: f, text, scanned });
  }

  // A shell or Python file has no `loads` syntax, so only its wide tokens are checked, whether or not a closure reaches it.
  for (const f of files.filter((x) => inSourceTree(x) && SHELL_PY.test(x))) {
    for (const o of graph.facts(f).undeclared)
      findings.push(`${f}:${o.line}: ${siteFinding(f, o)}: ${o.text}`);
  }

  const capReads: string[] = [];
  // The capabilities with their reference file, for R20; undefined without a reference (the check is then skipped).
  let satCaps: { id: string; file: string }[] | undefined;
  try {
    const ref = readReference(repo);
    for (const [id, rec] of readSelectFields(ref.doc)) {
      for (const g of rec?.reads ?? []) {
        declared(ref.fileOf.get(id) ?? "ci/capabilities", 1, `select.reads of ${id}`, g);
        capReads.push(g);
      }
    }
    satCaps = readCapabilities(ref.doc).map((c) => ({
      id: c.id,
      file: ref.fileOf.get(c.id) ?? "ci/capabilities",
    }));
  } catch (e) {
    if (!(e instanceof ReferenceNotFoundError))
      findings.push(`ci/capabilities:1: unreadable-reference: ${firstLine(e)}`);
  }
  findings.push(...saturationFindings({ repo, tracked: files, graph, caps: satCaps }));

  const allReads = [...reads, ...capReads];
  const covered = (p: string): boolean =>
    allReads.some((g) => {
      try {
        const re = globToRegExp(g);
        return re.test(p) || re.test(`${p}/x`);
      } catch {
        return false;
      }
    });
  for (const t of testReads) {
    if (!FS_READ.test(t.text)) continue;
    t.text.split("\n").forEach((l, i) => {
      for (const m of l.matchAll(DATA_PATH)) {
        const p = m[1] ?? "";
        const exists = files.some((f) => f === p || f.startsWith(`${p}/`));
        if (exists && !covered(p))
          warnings.push(`${t.file}:${i + 1}: uncovered-read: ${p} has no reads declaration`);
      }
    });
  }

  return {
    code: findings.length > 0 ? 1 : 0,
    findings,
    warnings,
    sources: sources.length,
    declarations,
  };
}
