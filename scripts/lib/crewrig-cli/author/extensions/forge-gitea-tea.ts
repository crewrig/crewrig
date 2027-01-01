// forge-gitea-tea.ts — the Gitea client over `tea` (spec 0333 R3 to R6; spec 0334 R12). tea exits 0 after an HTTP error, so each of its
// API calls is accepted only with a 2xx status line, which `-i` writes to stderr. The login is read from GITEA_INSTANCE_URL and
// GITEA_TOKEN when they reach the host, else from `tea logins list`.

import path from "node:path";

import { escapeOutput } from "../output.ts";
import {
  type ClientContext,
  type ForgeClient,
  type ForgeRelease,
  fail,
  downloaded,
  invoke,
  isRecord,
  jsonOf,
  listOf,
  missingTool,
  type Outcome,
  PAGE_LIMIT,
  refused,
  reachesHost,
  textOf,
} from "./forge-common.ts";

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
export function teaLogin(ctx: ClientContext): Outcome<string | undefined> {
  const { host } = ctx.target;
  const url = ctx.env.GITEA_INSTANCE_URL;
  if (url !== undefined && url !== "" && (ctx.env.GITEA_TOKEN ?? "") !== "") {
    if (reachesHost(host, url)) return { ok: true, value: undefined };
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
    if (reachesHost(host, textOf(item.url)) && textOf(item.name) !== "") {
      return { ok: true, value: textOf(item.name) };
    }
  }
  return fail(
    `missing authentication: no Gitea login reaches ${escapeOutput(host)}; set GITEA_INSTANCE_URL and GITEA_TOKEN, or log in with tea`,
  );
}

/** The client over `tea`: the login is resolved for each operation, and none is a failure of that operation. */
export function giteaTeaClient(ctx: ClientContext): ForgeClient {
  const { repository } = ctx.target;
  const repo = repository;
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
    tool: "tea",
    listReleases() {
      return withLogin("listing the releases", (login) => {
        const listed = pages(login, `repos/${repo}/releases`, "listing the releases");
        if (!listed.ok) return listed;
        const releases: ForgeRelease[] = listed.value.filter(isRecord).map((item) => ({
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
