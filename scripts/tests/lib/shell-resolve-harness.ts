// shell-resolve-harness.ts — the side-by-side of the model-resolve conformance suites (spec 0250
// R21): the stored shell outcomes (replayed from the goldens, spec 0262 R17) and the TypeScript twins
// over the same cases. The shell libraries are retired in row I2; the goldens stand for their output,
// and model-resolve-golden-regen.ts reconciles them against the twins.
//
// The retired shell is no longer run, so only the organisation suite needs `yq` (parityGate). Records
// are parsed into the `Outcome` the twin produces, and the stored shell runs under `LC_ALL=C`, as R17
// pins its sort.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as modelResolve from "../../lib/model-resolve.ts";
import { extractFrontmatter } from "../../lib/render-command.ts";
import { scrubPath } from "./path-scrub.ts";
import { replay } from "./model-resolve-golden.ts";
import { yamlText } from "./yaml-lib.ts";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const probe = (cmd: string): string => {
  const r = spawnSync(cmd, ["--version"], { encoding: "utf8" });
  return `${r.stdout}${r.stderr}`;
};

/** The gate of the organisation suite, which loads the merged documents with `yq`. */
export function parityGate(): string | undefined {
  const optIn =
    process.platform === "linux" ||
    (process.platform !== "win32" && process.env["CREWRIG_SHELL_PARITY"] === "1");
  if (!optIn) return "skipped: needs Linux (or CREWRIG_SHELL_PARITY=1) with bash and mikefarah yq";
  if (!probe("yq").includes("mikefarah") || probe("bash") === "")
    return "skipped: needs bash and mikefarah yq";
  return undefined;
}

/** The twin's entry points; a suite may pass a mutated copy of them. */
export type Twin = Pick<
  typeof modelResolve,
  "createResolveContext" | "mappingInForce" | "mappingMergeCleanup" | "resolveAgent"
>;
export const realTwin: Twin = modelResolve;

/** One (agent, target) resolution, as the shell suite performs it. */
export interface ResolveCase {
  readonly label: string;
  readonly repoDir: string;
  readonly agent: string;
  readonly source: string;
  readonly target: string;
  /** `MAPPING_MERGE_DIR`, unset when absent. */
  readonly mergeDir?: string;
  /** `TMPDIR`, unset when absent: a derived merge root lives under it. */
  readonly tmpDir?: string;
  /** Call `mapping_merge_cleanup` / `mappingMergeCleanup` after the resolution. */
  readonly cleanup?: boolean;
}

/** Everything compared per case. */
export interface Outcome {
  offeringId: string;
  nativeValue: string;
  fmLines: string[];
  prose: string;
  diagLines: string[];
  /** `mapping_in_force`, called again after the resolution as the Bash suite does. */
  handle: string;
  /** The `mapping-merge*` lines (and anything else) written to standard error, in order. */
  stderr: string[];
  derivedBefore: number;
  derivedAfter: number;
}

/** A case's own merge and temporary directories and the shell's PID are not behaviour. */
const scrub =
  (c: ResolveCase) =>
  (text: string): string => {
    let out = text;
    if (c.mergeDir !== undefined) out = out.replaceAll(c.mergeDir, "<MERGE>");
    if (c.tmpDir !== undefined) out = out.replaceAll(c.tmpDir, "<TMP>");
    out = out.replaceAll(c.source, "<SOURCE>").replaceAll(c.repoDir, "<REPO_DIR>");
    out = scrubPath(out, REPO, "<REPO>");
    out = out.replace(/\.compose\.[A-Za-z0-9]{6}/g, ".compose.XXXXXX");
    // The shell names its root `crewrig-mapping-<pid>`; the twin's `mkdtemp` root adds `-XXXXXX` (issue #2273).
    return out.replace(/\/crewrig-mapping-\d+(-[A-Za-z0-9]{6})?(?=\/|$)/g, "/crewrig-mapping-PID");
  };
const derived = (tmp: string | undefined): number =>
  tmp === undefined || !fs.existsSync(tmp)
    ? 0
    : fs.readdirSync(tmp).filter((n) => n.startsWith("crewrig-mapping-")).length;

/** Run async tasks at most `n` at a time, results in task order. */
export async function limited<T>(tasks: readonly (() => Promise<T>)[], n = 6): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < tasks.length; i = next++)
      results[i] = await (tasks[i] as () => Promise<T>)();
  };
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  return results;
}

/**
 * The shell side of a case group, REPLAYED from the goldens (spec 0262 R17); `id` is `<file>/<group>`.
 * In reconcile mode a missing group or case replays as a stub that no twin outcome equals.
 */
export async function runShellResolve(
  cases: readonly ResolveCase[],
  id: string,
): Promise<Outcome[]> {
  return replay(cases, id);
}

/** The twin side: `resolveAgent` then `mappingInForce` per case, `Twin` swappable for a mutant. */
export function runTwinResolve(cases: readonly ResolveCase[], twin: Twin = realTwin): Outcome[] {
  return cases.map((c) => {
    const [clean, stderr, env] = [scrub(c), [] as string[], {} as Record<string, string>];
    if (c.mergeDir !== undefined) env["MAPPING_MERGE_DIR"] = c.mergeDir;
    if (c.tmpDir !== undefined) env["TMPDIR"] = c.tmpDir;
    const ctx = twin.createResolveContext({
      repoDir: c.repoDir,
      yaml: yamlText,
      extractFrontmatter,
      env,
      stderr: (l) => void stderr.push(clean(l)),
    });
    const r = twin.resolveAgent(ctx, c.agent, c.source, c.target);
    const handle = clean(twin.mappingInForce(ctx, c.target));
    const derivedBefore = derived(c.tmpDir);
    if (c.cleanup) twin.mappingMergeCleanup(ctx);
    const { offeringId, nativeValue, prose } = r;
    const [fmLines, diagLines] = [[...r.fmLines], [...r.diagLines]];
    return {
      offeringId,
      nativeValue,
      fmLines,
      prose,
      diagLines,
      handle,
      stderr,
      derivedBefore,
      derivedAfter: derived(c.tmpDir),
    };
  });
}

export {
  bashIntegerOnly,
  checkCase,
  differing,
  diffOutcomes,
  oneCarrierBoth,
  oneCarrierOnly,
  type Documented,
} from "./shell-resolve-compare.ts";
