// forge-tools.ts — the forge seam of `author publish` (spec 0333 R3, R4, R6). A forge is reached through its own command-line tool
// (gh, glab or tea), one argument vector per call: no shell, stdin closed, prompts off, and a new empty directory as the working
// directory, so that a name in an argument is never read as a path and no program of the repository runs. A refused call names the
// tool and the operation, then its stderr, bounded and redacted: the values of the token variables and the user part of a URL are
// replaced. tea exits 0 after an HTTP error, so each of its API calls is accepted only with a 2xx status line, which `-i` writes to
// stderr. Every operation is one call of the tool except the tea release list, which reads page by page.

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

const OUTPUT_LIMIT = 64 * 1024 * 1024;
const DETAIL_LIMIT = 800;
const PAGE_LIMIT = 1000;
/**
 * The names of the variables whose values are secrets, by class rather than by list (spec 0333 R4): every name that says it holds a
 * token, a password, a secret, a credential or a key. The forge tools read such names of their own (gh: GH_TOKEN, GITHUB_TOKEN,
 * GH_ENTERPRISE_TOKEN, GITHUB_ENTERPRISE_TOKEN; glab: GITLAB_TOKEN, GITLAB_ACCESS_TOKEN, OAUTH_TOKEN, CI_JOB_TOKEN; tea: GITEA_TOKEN),
 * and a name added later falls under the same class.
 */
const SECRET_NAME = /TOKEN|PASSWORD|PASSWD|SECRET|CREDENTIAL|(^|_)KEY$|(^|_)PASS$/i;

type Json = Record<string, unknown>;

/** Whether `host` is github.com, a subdomain of ghe.com or github.localhost: the hosts that gh reads the cloud token for (spec 0333 R4). */
export function isGithubCloud(host: string): boolean {
  const name = host.toLowerCase().split(":")[0] ?? "";
  return name === "github.com" || name === "github.localhost" || name.endsWith(".ghe.com");
}

/**
 * The token of a forge at `host`, from the variables that the forge's tool reads, in the order glab and gh apply them (spec 0333 R4):
 * gh reads GH_TOKEN or GITHUB_TOKEN for github.com and GH_ENTERPRISE_TOKEN or GITHUB_ENTERPRISE_TOKEN for any other host; glab reads
 * GITLAB_TOKEN or OAUTH_TOKEN, and GITLAB_ACCESS_TOKEN and OAUTH_TOKEN in the order glab 1.141.0 applies them (probed); tea reads GITEA_TOKEN. git's push reads the same one.
 */
export function tokenFor(forge: Forge, host: string, env: NodeJS.ProcessEnv): string | undefined {
  const names =
    forge === "github"
      ? isGithubCloud(host)
        ? ["GH_TOKEN", "GITHUB_TOKEN"]
        : ["GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"]
      : forge === "gitlab"
        ? ["GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN"]
        : ["GITEA_TOKEN"];
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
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
 * flag, so a port reaches the tool, and the token of the host by the variable it reads for that host.
 */
export function toolEnvironment(target: ForgeTarget, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, LC_ALL: "C", ...QUIET[target.forge] };
  const token = tokenFor(target.forge, target.host, env);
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
  } else if (target.forge === "gitlab") {
    out.GITLAB_HOST = target.host;
    if (token !== undefined) out.GITLAB_TOKEN = token;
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

function fail<T>(message: string): Outcome<T> {
  return { ok: false, message };
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The items of a list of pages: a page that is itself an array contributes its items. */
function itemsOf(value: unknown): unknown[] {
  const items: unknown[] = [];
  for (const item of listOf(value)) {
    if (Array.isArray(item)) items.push(...(item as unknown[]));
    else items.push(item);
  }
  return items;
}

/** The JSON of a tool's output: an empty output is an empty list, and a text that does not parse refuses the operation, never throws. */
function jsonOf(text: string, operation: string): Outcome<unknown> {
  if (text.trim() === "") return { ok: true, value: [] };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return fail(`the output of ${operation} is not JSON`);
  }
}

function refused(tool: string, operation: string, run: ToolRun, env: NodeJS.ProcessEnv): string {
  const detail = run.stderr.trim() === "" ? "" : `: ${redact(run.stderr, env)}`;
  return `${tool} ${operation} was refused${detail}`;
}

function missingTool(tool: string, operation: string): string {
  return `the tool ${tool} is not installed or not on PATH, and ${operation} needs it`;
}

/** One call of `tool` whose exit status is its result. */
function invoke(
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

/** The last HTTP status line of a `tea api -i` output (written to stderr), or undefined when none is there. */
function lastStatus(stderr: string): number | undefined {
  let status: number | undefined;
  for (const match of stderr.matchAll(/^HTTP\/\S+\s+(\d{3})/gm)) status = Number(match[1]);
  return status;
}

/** One API call of tea: the login is passed when one is chosen, and the body is accepted only with a 2xx status. */
function teaApi(
  ctx: ClientContext,
  login: string | undefined,
  endpoint: readonly string[],
  operation: string,
): Outcome<string> {
  const args = ["api", "-i", ...endpoint, ...(login === undefined ? [] : ["--login", login])];
  const run = ctx.run("tea", args, ctx.env);
  if (run.missing) return fail(missingTool("tea", operation));
  const status = lastStatus(run.stderr);
  if (run.status !== 0 || status === undefined || status < 200 || status > 299) {
    const code = status === undefined ? "no status line" : `HTTP ${status}`;
    return fail(`${refused("tea", operation, run, ctx.env)} (${code})`);
  }
  return { ok: true, value: run.stdout };
}

/** A tea command that is not an API call: its exit status is its result. */
function teaCommand(
  ctx: ClientContext,
  login: string | undefined,
  args: readonly string[],
  operation: string,
): Outcome<string> {
  const withLogin = login === undefined ? args : [...args, "--login", login];
  return invoke(ctx, "tea", withLogin, operation);
}

/**
 * The login tea uses for the publication place: none when `GITEA_INSTANCE_URL` and `GITEA_TOKEN` reach its host (tea reads them), else
 * the first login of `tea logins list` whose URL reaches the host. Neither is a missing authentication (spec 0333 R4).
 */
function teaLogin(ctx: ClientContext): Outcome<string | undefined> {
  const { host } = ctx.target;
  const url = ctx.env.GITEA_INSTANCE_URL;
  if (url !== undefined && url !== "" && (ctx.env.GITEA_TOKEN ?? "") !== "") {
    const location = remoteLocation(url);
    if (location !== undefined && hostMatches(host, location))
      return { ok: true, value: undefined };
  }
  const run = ctx.run("tea", ["logins", "list", "--output", "json"], ctx.env);
  if (run.missing) return fail(missingTool("tea", "its login"));
  if (run.status !== 0) return fail(refused("tea", "logins list", run, ctx.env));
  let logins: unknown;
  try {
    logins = JSON.parse(run.stdout);
  } catch {
    return fail("tea logins list gave no JSON");
  }
  for (const item of listOf(logins)) {
    if (!isRecord(item)) continue;
    const location = remoteLocation(textOf(item.url));
    if (location !== undefined && hostMatches(host, location) && textOf(item.name) !== "") {
      return { ok: true, value: textOf(item.name) };
    }
  }
  return fail(
    `missing authentication: no Gitea login reaches ${escapeOutput(host)}; set GITEA_INSTANCE_URL and GITEA_TOKEN, or log in with tea`,
  );
}

/** A file that a download left behind: it must exist as a regular file, since a tool can exit 0 with no match. */
function downloaded(file: string, tool: string, operation: string): Outcome<string> {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isFile())
    return fail(`${tool} ${operation} left no file: nothing was downloaded`);
  return { ok: true, value: file };
}

function githubClient(ctx: ClientContext): ForgeClient {
  const { host, repository } = ctx.target;
  // `-R` takes the host with its port (checked against gh 2.108.0); `api` takes the host from GH_HOST, which the environment sets.
  const repo = `${host}/${repository}`;
  const gh = (args: readonly string[], operation: string): Outcome<string> =>
    invoke(ctx, "gh", args, operation);
  return {
    forge: "github",
    listReleases() {
      const out = gh(
        ["api", "--paginate", "--slurp", `repos/${repository}/releases?per_page=100`],
        "listing the releases",
      );
      if (!out.ok) return out;
      const doc = jsonOf(out.value, "listing the releases");
      if (!doc.ok) return doc;
      const releases = itemsOf(doc.value)
        .filter(isRecord)
        .map((item) => ({
          tag: textOf(item.tag_name),
          draft: item.draft === true,
          assets: listOf(item.assets)
            .filter(isRecord)
            .map((asset) => ({
              name: textOf(asset.name),
              complete: asset.state === "uploaded",
              url: textOf(asset.browser_download_url) || undefined,
            })),
        }));
      return { ok: true, value: releases };
    },
    createRelease(tag, file) {
      const out = gh(
        [
          "release",
          "create",
          tag,
          file,
          "-R",
          repo,
          "--title",
          tag,
          "--notes",
          tag,
          "--latest=false",
        ],
        `creating the release ${tag}`,
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
    attachAsset(tag, file) {
      const out = gh(["release", "upload", tag, file, "-R", repo], `attaching to ${tag}`);
      return out.ok ? { ok: true, value: undefined } : out;
    },
    completeRelease(tag) {
      const out = gh(
        ["release", "edit", tag, "-R", repo, "--draft=false", "--latest=false"],
        `publishing ${tag}`,
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
    download(tag, asset, dir) {
      const out = gh(
        ["release", "download", tag, "-R", repo, "-p", asset.name, "-D", dir],
        `downloading ${asset.name}`,
      );
      if (!out.ok) return out;
      return downloaded(path.join(dir, asset.name), "gh", `downloading ${asset.name}`);
    },
    countOpenRequests(branch, base) {
      const out = gh(
        [
          "pr",
          "list",
          "-R",
          repo,
          "--head",
          branch,
          "--base",
          base,
          "--state",
          "open",
          "--json",
          "number",
        ],
        "listing the requests",
      );
      if (!out.ok) return out;
      const doc = jsonOf(out.value, "listing the requests");
      return doc.ok ? { ok: true, value: listOf(doc.value).length } : doc;
    },
    createRequest(branch, base, title, body) {
      const out = gh(
        [
          "pr",
          "create",
          "-R",
          repo,
          "--head",
          branch,
          "--base",
          base,
          "--title",
          title,
          "--body",
          body,
        ],
        "opening the request",
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
  };
}

function gitlabClient(ctx: ClientContext): ForgeClient {
  const { host, repository } = ctx.target;
  const repo = `https://${host}/${repository}`;
  const project = encodeURIComponent(repository);
  const glab = (args: readonly string[], operation: string): Outcome<string> =>
    invoke(ctx, "glab", args, operation);
  return {
    forge: "gitlab",
    listReleases() {
      // `--output ndjson` writes one item per line, so the pages of the API never run together.
      const out = glab(
        ["api", "--paginate", "--output", "ndjson", `projects/${project}/releases?per_page=100`],
        "listing the releases",
      );
      if (!out.ok) return out;
      const releases: ForgeRelease[] = [];
      for (const line of out.value.split("\n")) {
        if (line.trim() === "") continue;
        const doc = jsonOf(line, "listing the releases");
        if (!doc.ok) return doc;
        for (const item of itemsOf([doc.value])) {
          if (!isRecord(item)) continue;
          const links = isRecord(item.assets) ? listOf(item.assets.links) : [];
          releases.push({
            tag: textOf(item.tag_name),
            draft: false,
            // A GitLab link exists only once its upload has finished, so every link is complete.
            assets: links.filter(isRecord).map((link) => ({
              name: textOf(link.name),
              complete: true,
              url: textOf(link.url) || undefined,
            })),
          });
        }
      }
      return { ok: true, value: releases };
    },
    createRelease(tag, file) {
      const out = glab(
        ["release", "create", tag, file, "-R", repo, "--name", tag, "--notes", tag, "--no-update"],
        `creating the release ${tag}`,
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
    attachAsset(tag, file) {
      const out = glab(["release", "upload", tag, file, "-R", repo], `attaching to ${tag}`);
      return out.ok ? { ok: true, value: undefined } : out;
    },
    completeRelease() {
      return { ok: true, value: undefined };
    },
    download(tag, asset, dir) {
      const out = glab(
        ["release", "download", tag, "-R", repo, "-n", asset.name, "-D", dir],
        `downloading ${asset.name}`,
      );
      if (!out.ok) return out;
      return downloaded(path.join(dir, asset.name), "glab", `downloading ${asset.name}`);
    },
    countOpenRequests(branch) {
      const out = glab(
        ["mr", "list", "-R", repo, "--source-branch", branch, "-F", "json"],
        "listing the requests",
      );
      if (!out.ok) return out;
      const doc = jsonOf(out.value, "listing the requests");
      return doc.ok ? { ok: true, value: listOf(doc.value).length } : doc;
    },
    createRequest(branch, base, title, body) {
      const out = glab(
        [
          "mr",
          "create",
          "-R",
          repo,
          "--source-branch",
          branch,
          "--target-branch",
          base,
          "--title",
          title,
          "--description",
          body,
          "--yes",
        ],
        "opening the request",
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
  };
}

function giteaClient(ctx: ClientContext): ForgeClient {
  const { repository } = ctx.target;
  const repo = repository;
  /** The login of the publication place, resolved for each operation: none is a failure of that operation. */
  const withLogin = <T>(
    operation: string,
    act: (login: string | undefined) => Outcome<T>,
  ): Outcome<T> => {
    const login = teaLogin(ctx);
    return login.ok ? act(login.value) : fail(`${operation}: ${login.message}`);
  };
  /** Every page of a Gitea list, read until an empty page (the API pages by `limit` and `page`). */
  const pages = (
    login: string | undefined,
    path: string,
    operation: string,
  ): Outcome<unknown[]> => {
    const items: unknown[] = [];
    for (let page = 1; page <= PAGE_LIMIT; page += 1) {
      const sep = path.includes("?") ? "&" : "?";
      const out = teaApi(ctx, login, [`${path}${sep}limit=50&page=${page}`], operation);
      if (!out.ok) return out;
      const doc = jsonOf(out.value, operation);
      if (!doc.ok) return doc;
      const batch = listOf(doc.value);
      if (batch.length === 0) return { ok: true, value: items };
      items.push(...batch);
    }
    return fail(`${operation}: more than ${PAGE_LIMIT} pages were listed`);
  };
  return {
    forge: "gitea",
    listReleases() {
      return withLogin("listing the releases", (login) => {
        const listed = pages(login, `repos/${repo}/releases`, "listing the releases");
        if (!listed.ok) return listed;
        const releases = listed.value.filter(isRecord).map((item) => ({
          tag: textOf(item.tag_name),
          draft: item.draft === true,
          assets: listOf(item.assets)
            .filter(isRecord)
            .map((asset) => ({
              name: textOf(asset.name),
              complete: true,
              url: textOf(asset.browser_download_url) || undefined,
            })),
        }));
        return { ok: true, value: releases };
      });
    },
    createRelease(tag, file) {
      return withLogin(`creating the release ${tag}`, (login) => {
        const out = teaCommand(
          ctx,
          login,
          [
            "releases",
            "create",
            "--repo",
            repo,
            "--tag",
            tag,
            "--title",
            tag,
            "--note",
            tag,
            "--asset",
            file,
          ],
          `creating the release ${tag}`,
        );
        return out.ok ? { ok: true, value: undefined } : out;
      });
    },
    attachAsset(tag, file) {
      return withLogin(`attaching to ${tag}`, (login) => {
        const out = teaCommand(
          ctx,
          login,
          ["releases", "assets", "create", "--repo", repo, tag, file],
          `attaching to ${tag}`,
        );
        return out.ok ? { ok: true, value: undefined } : out;
      });
    },
    completeRelease(tag) {
      return withLogin(`publishing ${tag}`, (login) => {
        const out = teaCommand(
          ctx,
          login,
          ["releases", "edit", tag, "--repo", repo, "--draft", "false"],
          `publishing ${tag}`,
        );
        return out.ok ? { ok: true, value: undefined } : out;
      });
    },
    download(tag, asset, dir) {
      return withLogin(`downloading ${asset.name}`, (login) => {
        if (asset.url === undefined)
          return fail(`the forge gave no address for ${escapeOutput(asset.name)}`);
        const file = path.join(dir, asset.name);
        const out = teaApi(ctx, login, ["-o", file, asset.url], `downloading ${asset.name}`);
        if (!out.ok) return out;
        return downloaded(file, "tea", `downloading ${asset.name}`);
      });
    },
    countOpenRequests(branch, base) {
      return withLogin("listing the requests", (login) => {
        const listed = pages(login, `repos/${repo}/pulls?state=open`, "listing the requests");
        if (!listed.ok) return listed;
        const count = listed.value.filter(
          (item) =>
            isRecord(item) &&
            isRecord(item.head) &&
            item.head.ref === branch &&
            isRecord(item.base) &&
            item.base.ref === base,
        ).length;
        return { ok: true, value: count };
      });
    },
    createRequest(branch, base, title, body) {
      return withLogin("opening the request", (login) => {
        const out = teaCommand(
          ctx,
          login,
          [
            "pulls",
            "create",
            "--repo",
            repo,
            "--head",
            branch,
            "--base",
            base,
            "--title",
            title,
            "--description",
            body,
          ],
          "opening the request",
        );
        return out.ok ? { ok: true, value: undefined } : out;
      });
    },
  };
}

/** The client of the publication place's forge. */
export function forgeClient(request: ClientContext): ForgeClient {
  // Every call of the client runs with the environment of its target: the host, the token, the C locale and the quiet switches.
  const ctx: ClientContext = { ...request, env: toolEnvironment(request.target, request.env) };
  if (ctx.target.forge === "github") return githubClient(ctx);
  if (ctx.target.forge === "gitlab") return gitlabClient(ctx);
  return giteaClient(ctx);
}
