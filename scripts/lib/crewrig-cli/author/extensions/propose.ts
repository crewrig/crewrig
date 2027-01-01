// propose.ts — the lock request of `author publish --propose` (spec 0333 R6). The lock is committed alone to one dedicated branch of the
// organization repository, always as one commit on top of the fetched default branch, so that the request holds the whole lock. The
// commit is written with git plumbing in a temporary index: the index and the checked-out branch never move. The branch is pushed with
// a lease on the tip it was fetched at, never to the default branch. The forge is the one of the publication place when `origin` is its
// host, else GitHub for github.com, GitLab for gitlab.com or a host beginning with gitlab., else none (spec 0333 R6). Git runs as an
// argument vector with the GIT_* environment scrubbed, prompts off, and the forge token, when one is set, given to the push as an
// HTTP header through the environment (never on a command line), for the forge's URL only.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { JsonValue } from "../../../extension/types.ts";
import { scrubGitEnv } from "../../../git-env.ts";
import { hostMatches, remoteLocation, type RemoteLocation } from "../../forge.ts";
import type { PublicationPlace } from "./declarations.ts";
import { lockEntriesOf, lockText } from "./lock-file.ts";
import { LOCK_FILE } from "./model.ts";
import {
  forgeClient,
  redact,
  spawnTool,
  type Forge,
  type ForgeTarget,
  type Outcome,
  type ToolRunner,
} from "./forge-tools.ts";
import { tokenGrant } from "./forge-token.ts";

/** The dedicated branch of the lock request (spec 0333 R6). */
export const PROPOSAL_BRANCH = "crewrig/extension-lock";
/** The title of the request and the message of its commit, which are fixed, so that an update is a push alone. */
export const PROPOSAL_TITLE = "🔒 Lock the published organization extensions";
/** The body of the request, fixed for the same reason. */
export const PROPOSAL_BODY = [
  "This request was opened by `crewrig author publish --propose`. It proposes the lock that names the organization extension releases published by the last run.",
  "",
  "A colleague receives a published version only once this request is merged. The branch carries one commit on top of the default branch; a later run replaces that commit, so a hand-made commit on the branch is replaced too.",
].join("\n");

const OUTPUT_LIMIT = 64 * 1024 * 1024;

interface GitRun {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

/** The state of the organization repository that a run reads: its environment and the refs it fetched or found. */
export interface RemoteView {
  /** The organization directory in its repository, with a trailing slash when it is not the root (forward slashes). */
  readonly prefix: string;
  /** The default branch of `origin`, and its fetched tip; undefined for a read that did not fetch. */
  readonly defaultBranch: string | undefined;
  readonly defaultSha: string | undefined;
  /** The tip of the dedicated branch as known, when it exists. */
  readonly branchSha: string | undefined;
  /** The environment the git commands of this run receive. */
  readonly env: NodeJS.ProcessEnv;
}

/** The forge of the `origin` remote, decided by the rule of spec 0333 R6; undefined when it is not determined. */
export function originForge(
  location: RemoteLocation,
  place: PublicationPlace | undefined,
): Forge | undefined {
  if (place !== undefined && hostMatches(place.host, location)) return place.forge;
  if (location.host === "github.com") return "github";
  if (location.host === "gitlab.com" || location.host.startsWith("gitlab.")) return "gitlab";
  return undefined;
}

/** The host of a location with its port, when one is written. */
function hostWithPort(location: RemoteLocation): string {
  return location.port === undefined ? location.host : `${location.host}:${location.port}`;
}

/**
 * The forge target of the request (spec 0333 R6, i1-F4): the declared host when `origin` is the publication host, with the port the
 * declaration gives; otherwise the host of `origin`, with its port only for an http or https remote, since an ssh port is not a web port.
 */
export function requestTarget(
  location: RemoteLocation,
  forge: Forge,
  place: PublicationPlace | undefined,
): ForgeTarget {
  if (place !== undefined && hostMatches(place.host, location)) {
    return { forge, host: place.host, repository: location.path };
  }
  const web = location.scheme === "http" || location.scheme === "https";
  return { forge, host: web ? hostWithPort(location) : location.host, repository: location.path };
}

function git(cwd: string, env: NodeJS.ProcessEnv, args: readonly string[]): GitRun {
  const result = spawnSync("git", ["-c", "core.fsmonitor=false", ...args], {
    cwd,
    env: { ...env, LC_ALL: "C" },
    encoding: "utf8",
    maxBuffer: OUTPUT_LIMIT,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  return { ok: result.status === 0, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/**
 * The environment of a git command: the GIT_* variables of `base` scrubbed, the C locale (git in another language changes its output),
 * prompts off, and `extra` on top (spec 0333 R4, i1-F1).
 */
export function commandEnvironment(
  base: NodeJS.ProcessEnv,
  extra: Record<string, string>,
): NodeJS.ProcessEnv {
  return { ...scrubGitEnv(base), LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", ...extra };
}

function gitEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  return commandEnvironment(process.env, extra);
}

/**
 * The location of `origin` as it is stored (`remote.origin.url`, read raw: `git remote get-url` would expand an `insteadOf` rewrite and
 * show another host); undefined when there is no origin or its form is not one this module reads (spec 0333 R6).
 */
export function originLocation(orgDir: string): RemoteLocation | undefined {
  const out = git(orgDir, gitEnv({}), ["config", "--get", "remote.origin.url"]);
  return out.ok ? remoteLocation(out.stdout.trim()) : undefined;
}

/**
 * The HTTP header that authenticates git to the forge of `origin`, as environment: nothing when the forge is undetermined, the remote is
 * not http or https, or no token variable of that forge is set (git then uses its own credentials). A token for a host that the user does
 * not designate is refused, naming the variable to set, before git runs (spec 0333 R4, spec 0334 R14).
 */
export function authEnvironment(
  location: RemoteLocation | undefined,
  forge: Forge | undefined,
  env: NodeJS.ProcessEnv,
  run: ToolRunner = spawnTool,
): Outcome<Record<string, string>> {
  if (location === undefined || forge === undefined) return { ok: true, value: {} };
  if (location.scheme !== "http" && location.scheme !== "https") return { ok: true, value: {} };
  // The token of git's push is the one the forge's tool reads for this host, granted only for a host the user designates (i1-F3).
  const grant = tokenGrant({ forge, host: hostWithPort(location), repository: "" }, env, run);
  if (!grant.ok) return grant;
  if (grant.value === undefined) return { ok: true, value: {} };
  const user = forge === "github" ? "x-access-token" : "oauth2";
  const basic = Buffer.from(`${user}:${grant.value}`).toString("base64");
  return {
    ok: true,
    value: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${location.scheme}://${hostWithPort(location)}/.extraheader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
    },
  };
}

function refSha(orgDir: string, env: NodeJS.ProcessEnv, ref: string): string | undefined {
  const out = git(orgDir, env, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return out.ok && out.stdout.trim() !== "" ? out.stdout.trim() : undefined;
}

/** The prefix of the organization directory in its repository, or undefined when it is not in one. */
function prefixOf(orgDir: string, env: NodeJS.ProcessEnv): string | undefined {
  const out = git(orgDir, env, ["rev-parse", "--show-prefix"]);
  return out.ok ? out.stdout.trim() : undefined;
}

/**
 * The view of the repository as last fetched, for a run without `--propose`, which fetches nothing and changes no ref. Outside a
 * repository the branch is absent and the prefix is the root, so no lock is read from git.
 */
export function localView(orgDir: string): RemoteView {
  const env = gitEnv({});
  return {
    prefix: prefixOf(orgDir, env) ?? "",
    defaultBranch: undefined,
    defaultSha: undefined,
    branchSha: refSha(orgDir, env, `refs/remotes/origin/${PROPOSAL_BRANCH}`),
    env,
  };
}

/** What a read-only look at `origin` finds: the default branch, and whether the dedicated branch exists there (nothing is fetched). */
export interface RemoteProbe {
  /** The organization directory in its repository, with a trailing slash when it is not the root. */
  readonly prefix: string;
  readonly defaultBranch: string;
  readonly branchExists: boolean;
  readonly env: NodeJS.ProcessEnv;
}

/**
 * The read-only part of the fetch (spec 0333 R6): the repository and `origin` are read with `ls-remote`, which writes nothing. It runs
 * before any check that reads a file, so a refused access is found first; the fetch itself follows the packing checks.
 */
export function probeRemote(orgDir: string, auth: Record<string, string>): Outcome<RemoteProbe> {
  const env = gitEnv(auth);
  const prefix = prefixOf(orgDir, env);
  if (prefix === undefined)
    return fail("the organization directory is not in a git repository, so --propose cannot run");
  const head = git(orgDir, env, ["ls-remote", "--symref", "origin", "HEAD"]);
  const named = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head.stdout);
  if (!head.ok || named === null)
    return fail("git ls-remote could not read the default branch of origin");
  const listed = git(orgDir, env, [
    "ls-remote",
    "--heads",
    "origin",
    `refs/heads/${PROPOSAL_BRANCH}`,
  ]);
  if (!listed.ok) return fail("git ls-remote could not read the lock branch of origin");
  return {
    ok: true,
    value: {
      prefix,
      defaultBranch: named[1] ?? "",
      branchExists: listed.stdout.trim() !== "",
      env,
    },
  };
}

/**
 * The fetch of spec 0333 R6: the default branch, and the dedicated branch only when the remote holds it. It writes remote-tracking refs
 * and nothing else; `publish` runs it after the packing checks and before the first publication.
 */
export function fetchRemote(orgDir: string, probe: RemoteProbe): Outcome<RemoteView> {
  const { env, defaultBranch } = probe;
  const refspecs = [`+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`];
  if (probe.branchExists)
    refspecs.push(`+refs/heads/${PROPOSAL_BRANCH}:refs/remotes/origin/${PROPOSAL_BRANCH}`);
  const fetched = git(orgDir, env, ["fetch", "--no-tags", "--quiet", "origin", ...refspecs]);
  if (!fetched.ok) return fail(`git fetch could not read origin: ${redact(fetched.stderr, env)}`);
  return {
    ok: true,
    value: {
      prefix: probe.prefix,
      defaultBranch,
      defaultSha: refSha(orgDir, env, `refs/remotes/origin/${defaultBranch}`),
      branchSha: probe.branchExists
        ? refSha(orgDir, env, `refs/remotes/origin/${PROPOSAL_BRANCH}`)
        : undefined,
      env,
    },
  };
}

/** The lock entries held at `ref` (a commit), or undefined when the ref or the lock is absent or not a lock. */
export function lockAt(
  orgDir: string,
  view: RemoteView,
  ref: string | undefined,
): Map<string, JsonValue> | undefined {
  if (ref === undefined) return undefined;
  const out = git(orgDir, view.env, ["show", `${ref}:${view.prefix}${LOCK_FILE}`]);
  return out.ok ? lockEntriesOf(out.stdout) : undefined;
}

/** Whether two sets of lock entries name the same lock (the canonical text of each is compared). */
export function sameLock(
  a: ReadonlyMap<string, JsonValue>,
  b: ReadonlyMap<string, JsonValue>,
): boolean {
  return lockText(a) === lockText(b);
}

function fail<T>(message: string): Outcome<T> {
  return { ok: false, message };
}

/** The commit of the lock request: the default branch's tree with the lock replaced, on top of the default branch's tip. */
function buildCommit(
  orgDir: string,
  view: RemoteView,
  text: string,
  defaultSha: string,
): Outcome<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-lock-"));
  try {
    const file = path.join(tmp, "lock.json");
    fs.writeFileSync(file, text, "utf8");
    const blob = git(orgDir, view.env, ["hash-object", "-w", file]);
    if (!blob.ok) return fail("git hash-object could not store the lock");
    const indexed = { ...view.env, GIT_INDEX_FILE: path.join(tmp, "index") };
    const lockPath = `${view.prefix}${LOCK_FILE}`;
    const steps: readonly (readonly string[])[] = [
      ["read-tree", defaultSha],
      ["update-index", "--add", "--cacheinfo", `100644,${blob.stdout.trim()},${lockPath}`],
    ];
    for (const step of steps) {
      if (!git(orgDir, indexed, step).ok)
        return fail(`git ${step[0]} could not build the lock commit`);
    }
    const tree = git(orgDir, indexed, ["write-tree"]);
    if (!tree.ok) return fail("git write-tree could not build the lock commit");
    const identity = ["user.name", "user.email"].every(
      (key) => git(orgDir, view.env, ["config", "--get", key]).stdout.trim() !== "",
    );
    const author = identity
      ? {}
      : {
          GIT_AUTHOR_NAME: "crewrig-publish",
          GIT_AUTHOR_EMAIL: "crewrig-publish@invalid",
          GIT_COMMITTER_NAME: "crewrig-publish",
          GIT_COMMITTER_EMAIL: "crewrig-publish@invalid",
        };
    const commit = git(orgDir, { ...indexed, ...author }, [
      "commit-tree",
      tree.stdout.trim(),
      "-p",
      defaultSha,
      "-m",
      PROPOSAL_TITLE,
    ]);
    if (!commit.ok) return fail("git commit-tree could not write the lock commit");
    return { ok: true, value: commit.stdout.trim() };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Commit the lock to the dedicated branch and push it with a lease on `view.branchSha` (spec 0333 R6). Nothing is pushed when the branch
 * already holds this lock over the default branch's tip. The default branch is never a target.
 */
export function pushLock(
  orgDir: string,
  view: RemoteView,
  text: string,
  lockEntries: ReadonlyMap<string, JsonValue>,
): Outcome<void> {
  const defaultSha = view.defaultSha;
  if (defaultSha === undefined) return fail("the default branch of origin was not fetched");
  if (view.branchSha !== undefined) {
    const parent = git(orgDir, view.env, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${view.branchSha}^`,
    ]);
    const held = lockAt(orgDir, view, view.branchSha);
    if (
      parent.ok &&
      parent.stdout.trim() === defaultSha &&
      held !== undefined &&
      sameLock(held, lockEntries)
    ) {
      return { ok: true, value: undefined };
    }
  }
  const commit = buildCommit(orgDir, view, text, defaultSha);
  if (!commit.ok) return commit;
  const lease = `--force-with-lease=refs/heads/${PROPOSAL_BRANCH}:${view.branchSha ?? ""}`;
  const pushed = git(orgDir, view.env, [
    "push",
    "--no-verify",
    lease,
    "origin",
    `${commit.value}:refs/heads/${PROPOSAL_BRANCH}`,
  ]);
  if (!pushed.ok)
    return fail(`git push could not update ${PROPOSAL_BRANCH}: ${redact(pushed.stderr, view.env)}`);
  return { ok: true, value: undefined };
}

/** Open the request from the dedicated branch when none from it is open, through the forge of `origin` (spec 0333 R6). */
export function openRequest(
  target: ForgeTarget,
  run: ToolRunner,
  env: NodeJS.ProcessEnv,
  defaultBranch: string,
): Outcome<"opened" | "already-open"> {
  const client = forgeClient({ target, run, env });
  const open = client.countOpenRequests(PROPOSAL_BRANCH, defaultBranch);
  if (!open.ok) return open;
  if (open.value > 0) return { ok: true, value: "already-open" };
  const created = client.createRequest(
    PROPOSAL_BRANCH,
    defaultBranch,
    PROPOSAL_TITLE,
    PROPOSAL_BODY,
  );
  return created.ok ? { ok: true, value: "opened" } : created;
}
