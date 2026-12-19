// merge-spec-pr.ts — logic of scripts/merge-spec-pr.ts, the exclusive merge mechanism for spec-PRs
// (spec 0262 R14, routing of issue #2462). Standard library only, plus git and `gh` as spawned tools.
//
// Usage: runMergeSpecPr(args), args = [<pr>] [--repo|-R <repo>] [--match-head-commit <sha>] and the
// other `gh pr merge` flags. One `gh pr view` reads the base, then:
//   - a base listed in ci/queue-protected-bases.txt: enqueue, bound to expectedHeadOid. Only <pr>,
//     --repo/-R and --match-head-commit are accepted; nothing falls back to `gh pr merge`.
//   - any other base: `gh pr merge --squash` with every argument passed through.
// Exit codes: 0 enqueued or merged; 1 refused or failed (fail closed); 127 gh cannot be spawned;
// otherwise gh's status. Finding-line format: not applicable.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { runGit } from "./git-run.ts";
import { fatal, ok } from "./report.ts";

const QUEUE_LIST = "ci/queue-protected-bases.txt"; // spec 0287 R35, from the repository root

/** Enqueue mutation of docs/merge-queue.md, section Enqueue; `jump` is never passed. */
const ENQUEUE_MUTATION =
  "mutation($id:ID!,$oid:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$oid}){mergeQueueEntry{position state}}}";

/** The `gh pr view --json` fields the routing reads. */
interface PullRequest {
  id: string;
  number: number;
  isDraft: boolean;
  baseRefName: string;
  headRefOid: string;
}

/** The argv options; `refused` is the first argument the queue route does not accept. */
interface Options {
  pr?: string;
  repo?: string;
  matchHead?: string;
  refused?: string;
}

/** The parts of the GraphQL response the enqueue reads; every field may be absent. */
interface EnqueueResponse {
  errors?: ({ message?: string } | null)[];
  data?: {
    enqueuePullRequest?: {
      mergeQueueEntry?: { position?: unknown; state?: unknown } | null;
    } | null;
  } | null;
}

/** Hand over to `gh pr merge --squash`, inheriting stdio; returns its exit status. */
function delegate(args: readonly string[]): number {
  const res = spawnSync("gh", ["pr", "merge", "--squash", ...args], {
    stdio: "inherit",
    shell: false,
  });
  if (res.error !== undefined) {
    fatal(`merge-spec-pr: gh: ${res.error.message}`);
    return 127;
  }
  return res.status ?? 1;
}

/** `gh pr merge` flags that take a value, so the value is never read as the pull request. */
const VALUE_FLAGS = new Set([
  "-b",
  "--body",
  "-t",
  "--subject",
  "-F",
  "--body-file",
  "-A",
  "--author-email",
]);

/**
 * The first positional anywhere is the pull request (`-R owner/repo 42` reads 42); `--repo`/`-R` and
 * `--match-head-commit` take a value. Any other argument, a second positional included, is `refused`.
 */
function parseOptions(args: readonly string[]): Options {
  const opts: Options = {};
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i] as string;
    const next = args[i + 1] ?? "";
    const hasValue = next !== "" && !next.startsWith("-");
    if ((a === "--repo" || a === "-R") && hasValue) {
      opts.repo = next;
      i += 1;
    } else if (a.startsWith("--repo=")) {
      opts.repo = a.slice("--repo=".length);
    } else if (a === "--match-head-commit" && hasValue) {
      opts.matchHead = next;
      i += 1;
    } else if (a.startsWith("--match-head-commit=")) {
      opts.matchHead = a.slice("--match-head-commit=".length);
    } else if (!a.startsWith("-") && opts.pr === undefined) {
      opts.pr = a;
    } else {
      if (opts.refused === undefined) opts.refused = a;
      if (VALUE_FLAGS.has(a) && hasValue) i += 1;
    }
  }
  return opts;
}

/** The pull request from `gh pr view` JSON, or undefined when it is not JSON or a field has the wrong type. */
function parsePullRequest(text: string): PullRequest | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const f = parsed as Partial<Record<keyof PullRequest, unknown>> | null;
  const valid =
    typeof f?.id === "string" &&
    typeof f.number === "number" &&
    typeof f.isDraft === "boolean" &&
    typeof f.baseRefName === "string" &&
    typeof f.headRefOid === "string";
  return valid ? (f as PullRequest) : undefined;
}

/** Read the pull request once. Returns it, or the exit status after a fatal line (127: gh cannot be spawned). */
function readPullRequest(opts: Options): PullRequest | number {
  const view = ["pr", "view", ...(opts.pr === undefined ? [] : [opts.pr])];
  if (opts.repo !== undefined) view.push("--repo", opts.repo);
  view.push("--json", "id,number,isDraft,baseRefName,headRefOid");
  const res = spawnSync("gh", view, { stdio: ["ignore", "pipe", "inherit"], shell: false });
  if (res.error !== undefined) {
    fatal(`merge-spec-pr: gh: ${res.error.message}`);
    return 127;
  }
  if (res.status !== 0) {
    fatal("ERROR: `gh pr view` failed, so the merge route cannot be chosen.");
    return 1;
  }
  const pr = parsePullRequest(res.stdout.toString("utf8"));
  if (pr === undefined) {
    fatal("ERROR: `gh pr view` returned no usable pull request data.");
    return 1;
  }
  return pr;
}

/** The queue-protected bases. A missing file is an empty list; an unreadable file or a `release/`
 * line is refused: undefined after a fatal line. */
function readQueueBases(root: string): string[] | undefined {
  let text: string;
  try {
    text = readFileSync(path.join(root, QUEUE_LIST), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    fatal(`ERROR: ${QUEUE_LIST} cannot be read: ${(e as Error).message}`);
    return undefined;
  }
  const bases = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const release = bases.find((line) => line.startsWith("release/"));
  if (release !== undefined) {
    fatal(`ERROR: ${QUEUE_LIST} lists the release branch ${release}, so the list is unreadable.`);
    return undefined;
  }
  return bases;
}

/** Enqueue bound to `oid` as expectedHeadOid; nothing falls back to `gh pr merge`, --admin or auto-merge. */
function enqueue(pr: PullRequest, oid: string): number {
  const res = spawnSync(
    "gh",
    ["api", "graphql", "-f", `query=${ENQUEUE_MUTATION}`, "-f", `id=${pr.id}`, "-f", `oid=${oid}`],
    { stdio: ["ignore", "pipe", "pipe"], shell: false },
  );
  if (res.error !== undefined) {
    fatal(`merge-spec-pr: gh: ${res.error.message}`);
    return 127;
  }
  let body: EnqueueResponse | null = null;
  try {
    body = JSON.parse(res.stdout.toString("utf8")) as EnqueueResponse | null;
  } catch {
    // not JSON: the trimmed stderr is the reason
  }
  const messages = (body?.errors ?? []).map((e) => e?.message ?? "").filter((m) => m !== "");
  if (res.status !== 0 || messages.length > 0) {
    const stderr = res.stderr.toString("utf8").trim();
    const reason = messages.join("; ") || stderr || `gh exited with status ${res.status ?? 1}`;
    fatal(`ERROR: the merge queue refused the enqueue: ${reason}`);
    return 1;
  }
  const entry = body?.data?.enqueuePullRequest?.mergeQueueEntry;
  if (!entry || typeof entry.position !== "number" || typeof entry.state !== "string") {
    fatal(`ERROR: the merge queue returned no queue entry for PR #${pr.number}.`);
    fatal(`       Check \`gh pr view ${pr.number}\` before retrying.`);
    return 1;
  }
  ok(`Enqueued PR #${pr.number} at position ${entry.position} (${entry.state}), bound to ${oid}.`);
  return 0;
}

/** The spec-file checks of a spec/ branch: true when the spec is `status: draft` (refused). */
function specFileRefused(branch: string): boolean {
  const specFile = path.posix.join("specs", `${branch.slice("spec/".length)}.md`);
  if (!existsSync(specFile) || !statSync(specFile).isFile()) {
    ok(`  WARNING: Spec file ${specFile} not found on branch ${branch}.`);
    return false;
  }
  if (frontmatterStatus(readFileSync(specFile, "latin1")) === "draft") {
    fatal(`ERROR: Spec file ${specFile} has 'status: draft' in its frontmatter.`);
    fatal("       A draft spec cannot be merged. Please approve it first.");
    return true;
  }
  ok(`  Spec file ${specFile} is not draft.`);
  return false;
}

/**
 * The queue route: refuses any argument but <pr>, --repo/-R and --match-head-commit, and on a spec/
 * branch a local HEAD other than the pull request head; then enqueues bound to the expected head.
 */
function queueRoute(opts: Options, pr: PullRequest, branch: string, root: string): number {
  if (opts.refused !== undefined) {
    fatal(
      `ERROR: ${opts.refused} is not accepted on a queue-protected base (${pr.baseRefName}): the merge queue merges the pull request. --admin and --auto are never used.`,
    );
    return 1;
  }
  if (branch.startsWith("spec/")) {
    const local = runGit(["rev-parse", "HEAD"], { cwd: root }).stdout.toString("utf8").trim();
    if (local.toLowerCase() !== pr.headRefOid.toLowerCase()) {
      fatal(`ERROR: local HEAD ${local} is not the pull request head ${pr.headRefOid}.`);
      fatal(
        "       The draft check reads the local spec file, the enqueue merges the remote head.",
      );
      fatal("       Push or pull first, then run again.");
      return 1;
    }
  }
  if (opts.matchHead === undefined) {
    ok(
      `  No --match-head-commit given: binding to the head read from the pull request: ${pr.headRefOid}`,
    );
    return enqueue(pr, pr.headRefOid);
  }
  if (!/^[0-9a-f]{40}$/i.test(opts.matchHead)) {
    fatal(`ERROR: --match-head-commit must be a 40-character commit SHA, got ${opts.matchHead}.`);
    return 1;
  }
  return enqueue(pr, opts.matchHead);
}

/** The frontmatter `status:` value (awk `$2` of the first `status:` line), or "". */
export function frontmatterStatus(text: string): string {
  let fences = 0;
  for (const line of text.split("\n")) {
    if (line === "---") fences += 1;
    if (fences === 1 && line.startsWith("status:")) {
      return line.split(/[ \t]+/).filter((f) => f !== "")[1] ?? "";
    }
  }
  return "";
}

/** Run the whole entry; returns the process exit status. */
export function runMergeSpecPr(args: readonly string[]): number {
  const top = runGit(["rev-parse", "--show-toplevel"], { cwd: process.cwd() });
  if (top.status !== 0) {
    process.stderr.write(top.stderr);
    return top.status;
  }
  const root = top.stdout.toString("utf8").replace(/\n$/, "");
  process.chdir(root);

  const branch = runGit(["branch", "--show-current"], { cwd: root }).stdout.toString("utf8").trim();

  if (branch.startsWith("spec/")) {
    if (specFileRefused(branch)) return 1;
  } else ok("  Not on a spec/ branch. The spec file checks are skipped.");

  const opts = parseOptions(args);
  const pr = readPullRequest(opts);
  if (typeof pr === "number") return pr;

  if (pr.isDraft) {
    fatal("ERROR: This pull request is still a draft.");
    fatal("       Mark it ready first: `gh pr ready` (GitLab: `glab mr update --ready`),");
    fatal("       wait for the post-ready CI run, then merge.");
    return 1;
  }

  const bases = readQueueBases(root);
  if (bases === undefined) return 1;
  if (!bases.includes(pr.baseRefName)) {
    ok(`  Base ${pr.baseRefName} is not queue-protected. Delegating to gh pr merge.`);
    return delegate(args);
  }
  return queueRoute(opts, pr, branch, root);
}
