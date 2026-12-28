// ci-pr-scope.ts — the scope job of .github/workflows/build.yml: `spec-only` (spec 0287 R22) and `tier` (R35).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-pr-scope.ts
// Reads GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_BASE_REF and PR_DRAFT (the draft flag of the pull request, set by
// build.yml as "true" or "false"; empty on other events), and ci/queue-protected-bases.txt relative to the working
// directory, the checkout. Appends `spec-only=<true|false>` and `tier=<draft|ready|queue|push|full>` to $GITHUB_OUTPUT
// in one write, as its last act.
// spec-only: any event other than `pull_request` writes `false` before git is called or the cap applies. For a
// pull request it lists the paths of the merge commit with `git diff --no-renames --name-only -z HEAD^1 HEAD` (a
// rename is a delete of the old path plus an add of the new one, so both count).
// tier: classifyTier() below. Any error while detecting it writes `tier=full`, which every consumer reads as full.
// Exit: 0 written; 1 a git error, 3,000 or more entries, or GITHUB_OUTPUT unset, with nothing written. A failed
// spec-only job leaves both outputs unset, so the windows condition of R23 fails open.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/** The first entry count the classifier refuses to classify: it cannot know the list is complete. */
export const CAP = 3000;

/** The queue-protected bases, relative to the working directory (spec 0287 R35). */
export const QUEUE_FILE = "ci/queue-protected-bases.txt";

/** The tiers a run can take (spec 0287 R35): a closed enum, the only values the `tier` output carries. */
export type Tier = "draft" | "ready" | "queue" | "push" | "full";

export interface TierInput {
  /** GITHUB_EVENT_NAME. */
  readonly event: string;
  /** PR_DRAFT: "true" or "false" on a pull request. Anything else is an unexpected value. */
  readonly draft: string;
  /** GITHUB_BASE_REF: the base branch of a pull request, empty otherwise. */
  readonly baseRef: string;
  /** GITHUB_REF: the ref of a push. */
  readonly ref: string;
  /** The queue-protected bases (readQueueBases), or null when the list cannot be read. */
  readonly queueBases: readonly string[] | null;
}

/**
 * The tier of a run (spec 0287 R35). merge_group is queue. A push to refs/heads/main is push; a push to any other
 * ref (release/**) is full. A pull request is draft or ready only when its base is listed: a draft flag of "true"
 * gives draft, "false" gives ready. Every other pull request is full: a base outside the list, an empty or
 * unreadable list (so a DRAFT pull request too, draft and ready being for listed bases only), or a draft flag
 * that is neither "true" nor "false". workflow_dispatch and every other event are full. Never throws.
 */
export function classifyTier(input: TierInput): Tier {
  if (input.event === "merge_group") return "queue";
  if (input.event === "push") return input.ref === "refs/heads/main" ? "push" : "full";
  if (input.event !== "pull_request") return "full";
  if (input.queueBases === null || !input.queueBases.includes(input.baseRef)) return "full";
  if (input.draft === "true") return "draft";
  if (input.draft === "false") return "ready";
  return "full";
}

/**
 * The queue-protected bases of ci/queue-protected-bases.txt (spec 0287 R35): one branch name per line, blank lines
 * and lines starting with `#` ignored, surrounding whitespace trimmed. Returns null (unreadable) when a line names a
 * release branch, since `release/**` is never listed. A read error is the caller's null too.
 */
export function readQueueBases(text: string): string[] | null {
  const bases: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("release/")) return null;
    bases.push(line);
  }
  return bases;
}

/** "true" only for a pull request of 1 to CAP-1 paths that all start with `specs/`. */
export function classify(event: string, paths: string[]): "true" | "false" {
  if (event !== "pull_request") return "false";
  if (paths.length >= CAP)
    throw new Error(`the pull request lists ${paths.length} paths, the cap is ${CAP - 1}`);
  if (paths.length === 0) return "false";
  return paths.every((p) => p.startsWith("specs/")) ? "true" : "false";
}

/** The tier of this run. Reads the list and the environment; any error reads as `full`, so it never throws. */
function detectTier(env: NodeJS.ProcessEnv): Tier {
  try {
    let queueBases: string[] | null;
    try {
      queueBases = readQueueBases(fs.readFileSync(QUEUE_FILE, "utf8"));
    } catch {
      queueBases = null;
    }
    return classifyTier({
      event: env["GITHUB_EVENT_NAME"] ?? "",
      draft: env["PR_DRAFT"] ?? "",
      baseRef: env["GITHUB_BASE_REF"] ?? "",
      ref: env["GITHUB_REF"] ?? "",
      queueBases,
    });
  } catch {
    return "full";
  }
}

function main(): void {
  const event = process.env["GITHUB_EVENT_NAME"] ?? "";
  const out = process.env["GITHUB_OUTPUT"];
  if (out === undefined || out === "") throw new Error("GITHUB_OUTPUT is not set");
  let value: "true" | "false" = "false";
  if (event === "pull_request") {
    let raw: string;
    try {
      raw = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", "HEAD^1", "HEAD"], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      throw new Error(`git diff failed: ${(e as Error).message}`);
    }
    value = classify(
      event,
      raw.split("\0").filter((p) => p !== ""),
    );
  }
  const tier = detectTier(process.env);
  fs.appendFileSync(out, `spec-only=${value}\ntier=${tier}\n`);
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(fs.realpathSync(invokedPath)).href
) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`ci-pr-scope: ${(e as Error).message}\n`);
    process.exitCode = 1;
  }
}
