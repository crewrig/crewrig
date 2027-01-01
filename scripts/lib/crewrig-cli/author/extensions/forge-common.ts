// forge-common.ts — the types, the environment and the helpers of the forge seam (spec 0333 R3, R4, R6; spec 0334 R6, R12). A forge
// is reached through its own command-line tool (gh, glab, tea or gt), one argument vector per call: no shell, stdin closed, prompts off,
// and a new empty directory as the working directory, so that a name in an argument is never read as a path and no program of the
// repository runs. A refused call names the tool and the operation, then its stderr, bounded and redacted: the values of the token
// variables and the user part of a URL are replaced. The clients of each forge live beside this file (forge-github.ts, forge-gitlab.ts,
// forge-gitea-tea.ts, forge-gitea-gt.ts); forge-tools.ts dispatches among them.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { hostMatches, remoteLocation } from "../../forge.ts";
import { escapeOutput } from "../output.ts";

/** The forges of spec 0332 R1. */
export type Forge = "github" | "gitlab" | "gitea";

/** The publication place reached through a forge's tool: the forge, the host (with its port when written) and the repository. */
export interface ForgeTarget {
  readonly forge: Forge;
  readonly host: string;
  readonly repository: string;
}

/** What one run of a tool gave back. `missing` is set when the tool is not on PATH. */
export interface ToolRun {
  readonly missing: boolean;
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** The seam of the tool calls: `spawnTool` in production, a stand-in in the tests. `env` is the environment the tool receives. */
export type ToolRunner = (tool: string, args: readonly string[], env: NodeJS.ProcessEnv) => ToolRun;

/** The result of an operation: its value, or a message that names the tool and the operation. */
export type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** An asset of a release. `complete` is false while the forge reports the upload unfinished; `url` is its download address when the forge gives one. */
export interface ForgeAsset {
  readonly name: string;
  readonly complete: boolean;
  readonly url: string | undefined;
}

/** A release of the publication place, as the forge lists it. */
export interface ForgeRelease {
  readonly tag: string;
  readonly draft: boolean;
  readonly assets: readonly ForgeAsset[];
}

/** The operations of spec 0333 R3 to R6, each one a forge call or a short sequence of them. */
export interface ForgeClient {
  readonly forge: Forge;
  /** The command-line tool of the client, named in the messages of its operations (spec 0334 R6). */
  readonly tool: string;
  /** Every release of the publication place, drafts included. */
  listReleases(): Outcome<ForgeRelease[]>;
  /** A release under `tag` with `file` attached; the forge publishes it (no release marked as the latest). */
  createRelease(tag: string, file: string): Outcome<void>;
  /** The file attached to the existing release under `tag`. */
  attachAsset(tag: string, file: string): Outcome<void>;
  /** The draft release under `tag` published. A forge without drafts has nothing to do. */
  completeRelease(tag: string): Outcome<void>;
  /** The asset downloaded into `dir`; returns the path of the file, which the caller checks. */
  download(tag: string, asset: ForgeAsset, dir: string): Outcome<string>;
  /** The number of open requests from `branch` into the default branch of the repository. */
  countOpenRequests(branch: string, base: string): Outcome<number>;
  /** A request from `branch` into `base`, with a fixed title and body. */
  createRequest(branch: string, base: string, title: string, body: string): Outcome<void>;
}

/** The context of the operations: the target, the runner and the environment the tools receive. */
export interface ClientContext {
  readonly target: ForgeTarget;
  readonly run: ToolRunner;
  readonly env: NodeJS.ProcessEnv;
}

export const OUTPUT_LIMIT = 64 * 1024 * 1024;
export const PAGE_LIMIT = 1000;
const DETAIL_LIMIT = 800;
/**
 * The names of the variables whose values are secrets, by class rather than by list (spec 0333 R4): every name that says it holds a
 * token, a password, a secret, a credential or a key. The forge tools read such names of their own (gh: GH_TOKEN, GITHUB_TOKEN,
 * GH_ENTERPRISE_TOKEN, GITHUB_ENTERPRISE_TOKEN; glab: GITLAB_TOKEN, GITLAB_ACCESS_TOKEN, OAUTH_TOKEN, CI_JOB_TOKEN; tea: GITEA_TOKEN;
 * gt: GITEA_TOKEN), and a name added later falls under the same class.
 */
const SECRET_NAME = /TOKEN|PASSWORD|PASSWD|SECRET|CREDENTIAL|(^|_)KEY$|(^|_)PASS$/i;

export type Json = Record<string, unknown>;

/** Whether `host` is github.com, a subdomain of ghe.com or github.localhost: the hosts that gh reads the cloud token for (spec 0333 R4). */
export function isGithubCloud(host: string): boolean {
  const name = host.toLowerCase().split(":")[0] ?? "";
  return name === "github.com" || name === "github.localhost" || name.endsWith(".ghe.com");
}

/**
 * The token of a forge at `host`, from the variables that the forge's tool reads, in the order glab and gh apply them (spec 0333 R4):
 * gh reads GH_TOKEN or GITHUB_TOKEN for github.com and GH_ENTERPRISE_TOKEN or GITHUB_ENTERPRISE_TOKEN for any other host; glab reads
 * GITLAB_TOKEN or OAUTH_TOKEN, and GITLAB_ACCESS_TOKEN and OAUTH_TOKEN in the order glab 1.141.0 applies them (probed); tea and gt read
 * GITEA_TOKEN. git's push reads the same one.
 */
/** The token variables that the tool of `forge` reads for `host`, in the order it applies them (spec 0333 R4). */
export function tokenNamesFor(forge: Forge, host: string): readonly string[] {
  if (forge === "github") {
    return isGithubCloud(host)
      ? ["GH_TOKEN", "GITHUB_TOKEN"]
      : ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"];
  }
  return forge === "gitlab"
    ? ["GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN"]
    : ["GITEA_TOKEN"];
}

/** Every token variable of `forge`, whatever its host: the ones a tool must not receive unless the token is granted. */
export function everyTokenName(forge: Forge): readonly string[] {
  return [...tokenNamesFor(forge, "github.com"), ...tokenNamesFor(forge, "ghe.invalid")].filter(
    (name, index, all) => all.indexOf(name) === index,
  );
}

/** The first token variable of `forge` that `host` reads and `env` holds, or undefined. */
export function tokenNameFor(
  forge: Forge,
  host: string,
  env: NodeJS.ProcessEnv,
): string | undefined {
  return tokenNamesFor(forge, host).find((name) => (env[name] ?? "") !== "");
}

export function tokenFor(forge: Forge, host: string, env: NodeJS.ProcessEnv): string | undefined {
  const name = tokenNameFor(forge, host, env);
  return name === undefined ? undefined : env[name];
}

/** The variable that names the host of a forge's tool; a refused token names it (spec 0333 R4, amended by spec 0334 R14). */
export const HOST_VARIABLE: Readonly<Record<Forge, string>> = {
  github: "GH_HOST",
  gitlab: "GITLAB_HOST",
  gitea: "GITEA_INSTANCE_URL",
};

/** The variables that designate a host for a forge's tools: the user's own environment and the CI's own server (spec 0333 R4). */
const DESIGNATING: Readonly<Record<Forge, readonly string[]>> = {
  github: ["GH_HOST", "GITHUB_SERVER_URL"],
  gitlab: ["GITLAB_HOST", "CI_SERVER_HOST", "CI_SERVER_URL"],
  gitea: ["GITEA_INSTANCE_URL"],
};

/** The cloud host that is recognised without a designation, for its own token variables only (spec 0333 R4). */
const DEFAULT_HOST: Readonly<Partial<Record<Forge, string>>> = {
  github: "github.com",
  gitlab: "gitlab.com",
};

/** The `host[:port]` that a variable names, from a host or a URL; empty when it names none. */
function hostNamed(value: string): string {
  const text = value.trim();
  if (text === "") return "";
  const location = remoteLocation(text.includes("://") ? text : `https://${text}`);
  if (location === undefined) return "";
  const port = location.port === undefined ? "" : `:${location.port}`;
  return `${location.host}${port}`.toLowerCase();
}

/**
 * Whether the user's own environment or the CI's server designates `host` for the tools of `forge` (spec 0333 R4). The declarations never
 * do: they name the publication place, not the host a token may reach.
 */
export function designatedHost(forge: Forge, host: string, env: NodeJS.ProcessEnv): boolean {
  const wanted = host.toLowerCase();
  if (DEFAULT_HOST[forge] === wanted) return true;
  return DESIGNATING[forge].some((name) => hostNamed(env[name] ?? "") === wanted);
}

/** Every token variable of `forge` removed from `env`: the environment of a login check, which must not carry a token. */
export function withoutTokens(forge: Forge, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const name of everyTokenName(forge)) delete out[name];
  return out;
}

/** The variables that keep a tool from checking for an update, or from sending telemetry, during a run (spec 0333 R4). */
const QUIET: Readonly<Record<Forge, Readonly<Record<string, string>>>> = {
  github: { GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1" },
  gitlab: { GLAB_CHECK_UPDATE: "false", GLAB_SEND_TELEMETRY: "false" },
  gitea: {},
};

/**
 * The environment of one call of a tool at `target` (spec 0333 R4, plan review of i1-F1 to i1-F3). The locale is C, since a tool or git
 * in another language changes what it says and does. The host is named by the variable the tool reads (GH_HOST, GITLAB_HOST), never by a
 * flag, so a port reaches the tool. `token` is the token granted for this host (tokenGrant): without one, no token variable reaches the tool.
 */
export function toolEnvironment(
  target: ForgeTarget,
  env: NodeJS.ProcessEnv,
  token: string | undefined,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, LC_ALL: "C", ...QUIET[target.forge] };
  if (target.forge === "github") {
    out.GH_HOST = target.host;
    // A token goes to the host it is for: the cloud ones never reach an enterprise host, and the enterprise ones never a cloud host.
    const cloud = isGithubCloud(target.host);
    for (const name of cloud
      ? ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]
      : ["GH_TOKEN", "GITHUB_TOKEN"]) {
      delete out[name];
    }
    if (!cloud && token !== undefined) out.GH_ENTERPRISE_TOKEN = token;
    if (token === undefined) for (const name of everyTokenName("github")) delete out[name];
  } else if (target.forge === "gitlab") {
    out.GITLAB_HOST = target.host;
    if (token !== undefined) out.GITLAB_TOKEN = token;
    else for (const name of everyTokenName("gitlab")) delete out[name];
  }
  return out;
}

/** The production runner: an argument vector, no shell, stdin closed, and a new empty working directory removed after the call. */
export function spawnTool(tool: string, args: readonly string[], env: NodeJS.ProcessEnv): ToolRun {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-forge-"));
  try {
    const result = spawnSync(tool, [...args], {
      cwd,
      env: { ...env, LC_ALL: "C", GH_PROMPT_DISABLED: "1" },
      encoding: "utf8",
      maxBuffer: OUTPUT_LIMIT,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
    return {
      missing: code === "ENOENT",
      status: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

/**
 * A text with the values of the secret variables and the user part of a URL replaced, and its control characters escaped. It is not
 * bounded: a message keeps the sentence that states the state of the run after its detail (i1-F6).
 */
export function scrub(text: string, env: NodeJS.ProcessEnv): string {
  let out = text;
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || value.length < 4 || !SECRET_NAME.test(name)) continue;
    out = out.split(value).join("<redacted>");
  }
  return escapeOutput(out.replace(/:\/\/[^\s/@]+@/g, "://<redacted>@").trim());
}

/** The detail of a tool or git output for a message: scrubbed and bounded. */
export function redact(text: string, env: NodeJS.ProcessEnv): string {
  const out = scrub(text, env);
  return out.length > DETAIL_LIMIT ? `${out.slice(0, DETAIL_LIMIT)}...` : out;
}

export function fail<T>(message: string): Outcome<T> {
  return { ok: false, message };
}

export function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The items of a list of pages: a page that is itself an array contributes its items. */
export function itemsOf(value: unknown): unknown[] {
  const items: unknown[] = [];
  for (const item of listOf(value)) {
    if (Array.isArray(item)) items.push(...(item as unknown[]));
    else items.push(item);
  }
  return items;
}

/** The JSON of a tool's output: an empty output is an empty list, and a text that does not parse refuses the operation, never throws. */
export function jsonOf(text: string, operation: string): Outcome<unknown> {
  if (text.trim() === "") return { ok: true, value: [] };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return fail(`the output of ${operation} is not JSON`);
  }
}

export function refused(
  tool: string,
  operation: string,
  run: ToolRun,
  env: NodeJS.ProcessEnv,
): string {
  const detail = run.stderr.trim() === "" ? "" : `: ${redact(run.stderr, env)}`;
  return `${tool} ${operation} was refused${detail}`;
}

export function missingTool(tool: string, operation: string): string {
  return `the tool ${tool} is not installed or not on PATH, and ${operation} needs it`;
}

/** One call of `tool` whose exit status is its result. */
export function invoke(
  ctx: ClientContext,
  tool: string,
  args: readonly string[],
  operation: string,
): Outcome<string> {
  const run = ctx.run(tool, args, ctx.env);
  if (run.missing) return fail(missingTool(tool, operation));
  if (run.status !== 0) return fail(refused(tool, operation, run, ctx.env));
  return { ok: true, value: run.stdout };
}

/** A file that a download left behind: it must exist as a regular file, since a tool can exit 0 with no match. */
export function downloaded(file: string, tool: string, operation: string): Outcome<string> {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isFile())
    return fail(`${tool} ${operation} left no file: nothing was downloaded`);
  return { ok: true, value: file };
}

/** The host of a publication place reached through a URL or a bare host, for the login checks of the Gitea tools. */
export function reachesHost(host: string, text: string): boolean {
  const location = remoteLocation(text);
  return location !== undefined && hostMatches(host, location);
}
