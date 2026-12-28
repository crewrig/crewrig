// ci-push-dedupe.ts: the push dedupe of .github/workflows/build.yml (spec 0287 R34, issue #2424).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-push-dedupe.ts
// On a push to refs/heads/main it looks for a green merge_group run of build.yml whose head commit has the
// tree SHA of HEAD (the tree is the identity, never the commit SHA), among the newest PER_PAGE runs: one page,
// a match beyond it is a miss. Any other ref makes no API call. Reads GITHUB_REF, GITHUB_REPOSITORY,
// GITHUB_TOKEN, GITHUB_API_URL, GITHUB_OUTPUT and GITHUB_STEP_SUMMARY.
// The job summary is written first; `deduped=<true|false>` and `run-id=<id or empty>` are appended to
// GITHUB_OUTPUT once, as the last act. Fail open: every error is deduped=false with the cause on stderr.
// decide() is pure. Exit: always 0.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/** The runs requested and examined: the newest page of this size only (R34's bound). */
export const PER_PAGE = 50;
/** The pages examined: one. The request carries no `page`, so it is the newest page. */
export const MAX_PAGES = 1;

const MAIN_REF = "refs/heads/main";
const WORKFLOW_PATH = ".github/workflows/build.yml";
const API_TIMEOUT_MS = 20_000;

export interface Decision {
  deduped: boolean;
  runId: string;
  reason: string;
}

export interface Deps {
  readTree(): string;
  fetchJson(url: string): Promise<unknown>;
  appendFile(path: string, text: string): void;
}

/** The API path of the runs to examine, relative to the API root. */
export function runsUrl(repo: string): string {
  return `/repos/${repo}/actions/workflows/build.yml/runs?event=merge_group&status=success&per_page=${PER_PAGE}`;
}

function notDeduped(reason: string): Decision {
  return { deduped: false, runId: "", reason };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A usable run id: a positive integer, as a number or as its digits. Anything else is undefined. */
function runIdText(id: unknown): string | undefined {
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return String(id);
  if (typeof id === "string" && /^[0-9]+$/.test(id) && Number(id) > 0) return id;
  return undefined;
}

/**
 * The first run of `runs.workflow_runs` that is a successful merge_group run of build.yml whose head
 * commit has `tree`. Entries that are not records or do not match are skipped; a match without a usable
 * id is not-deduplicated, because a skip needs a non-empty run-id (spec 0287 R34).
 */
export function decide(input: { ref: string; tree: string | null; runs: unknown }): Decision {
  if (input.ref !== MAIN_REF)
    return notDeduped(`ref '${input.ref}' is not ${MAIN_REF}: a full run`);
  const tree = input.tree;
  if (tree === null || tree.trim() === "") return notDeduped("the tree SHA is unreadable");
  if (!isRecord(input.runs) || !Array.isArray(input.runs["workflow_runs"]))
    return notDeduped("the runs response is malformed");
  const scanned = `the newest ${PER_PAGE * MAX_PAGES} runs`;
  for (const run of input.runs["workflow_runs"]) {
    if (!isRecord(run)) continue;
    if (run["event"] !== "merge_group" || run["conclusion"] !== "success") continue;
    if (run["path"] !== WORKFLOW_PATH) continue;
    const head = run["head_commit"];
    if (!isRecord(head) || head["tree_id"] !== tree) continue;
    const runId = runIdText(run["id"]);
    if (runId === undefined) return notDeduped("the matching merge_group run has no usable id");
    return { deduped: true, runId, reason: `tree ${tree} passed merge_group run ${runId}` };
  }
  return notDeduped(`no successful merge_group run of tree ${tree} among ${scanned}`);
}

/** The default dependencies: git for the tree, the REST API with the job token for the runs. */
export function defaultDeps(env: NodeJS.ProcessEnv): Deps {
  return {
    readTree: () =>
      execFileSync("git", ["rev-parse", "HEAD^{tree}"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim(),
    fetchJson: async (url) => {
      const token = env["GITHUB_TOKEN"] ?? "";
      if (token === "") throw new Error("GITHUB_TOKEN is not set");
      const root = env["GITHUB_API_URL"] || "https://api.github.com";
      const res = await fetch(`${root}${url}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`the runs request answered HTTP ${res.status}`);
      return res.json();
    },
    appendFile: (path, text) => fs.appendFileSync(path, text),
  };
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The decision of this run. Only a push to main reads the tree and asks the API. */
async function lookup(
  env: NodeJS.ProcessEnv,
  deps: Deps,
): Promise<{ decision: Decision; tree: string }> {
  const ref = env["GITHUB_REF"] ?? "";
  if (ref !== MAIN_REF) return { decision: decide({ ref, tree: null, runs: null }), tree: "" };
  const repo = env["GITHUB_REPOSITORY"] ?? "";
  if (repo === "") throw new Error("GITHUB_REPOSITORY is not set");
  const tree = deps.readTree();
  const runs = await deps.fetchJson(runsUrl(repo));
  return { decision: decide({ ref, tree, runs }), tree };
}

function summaryText(decision: Decision, tree: string): string {
  if (decision.deduped)
    return `### Push dedupe\n\nDeduplicated: tree \`${tree}\` already passed merge queue run \`${decision.runId}\` (spec 0287 R34). gate and windows are skipped.\n`;
  return `### Push dedupe\n\nNot deduplicated: ${decision.reason}. Every job runs.\n`;
}

/**
 * Runs the decision and writes its outputs. Returns the exit code, which is always 0: a failure of any
 * step is a `deduped=false` with the cause on stderr, never a failed job.
 */
export async function main(env: NodeJS.ProcessEnv, deps: Deps = defaultDeps(env)): Promise<number> {
  let decision: Decision;
  let tree = "";
  try {
    ({ decision, tree } = await lookup(env, deps));
  } catch (e) {
    decision = notDeduped(`the lookup failed: ${errorText(e)}`);
    process.stderr.write(`ci-push-dedupe: ${errorText(e)}\n`);
  }
  // The summary is cosmetic: a failed write never discards a decision.
  try {
    const summary = env["GITHUB_STEP_SUMMARY"];
    if (summary !== undefined && summary !== "")
      deps.appendFile(summary, summaryText(decision, tree));
  } catch (e) {
    process.stderr.write(`ci-push-dedupe: ${errorText(e)}\n`);
  }
  process.stdout.write(`ci-push-dedupe: deduped=${decision.deduped}: ${decision.reason}\n`);
  const out = env["GITHUB_OUTPUT"];
  if (out === undefined || out === "") {
    process.stderr.write("ci-push-dedupe: GITHUB_OUTPUT is not set, no output written\n");
    return 0;
  }
  try {
    deps.appendFile(
      out,
      `deduped=${decision.deduped ? "true" : "false"}\nrun-id=${decision.runId}\n`,
    );
  } catch (e) {
    process.stderr.write(`ci-push-dedupe: ${errorText(e)}\n`);
  }
  return 0;
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(fs.realpathSync(invokedPath)).href
) {
  main(process.env).then((code) => {
    process.exitCode = code;
  });
}
