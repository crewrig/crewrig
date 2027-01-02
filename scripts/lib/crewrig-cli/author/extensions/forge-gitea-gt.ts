// forge-gitea-gt.ts — the Gitea client over `gt`, the Gitea command-line tool (spec 0333 R4 as amended by 0334 R12). Version 2.3.0 or later
// only: a program named `gt` that does not identify as the Gitea tool is treated as absent and gets no command beyond `--version`. The
// login is read from `gt auth status --json`, never from its exit status. The host is named by GITEA_CLI_HOST, so gt never takes the
// repository's host; the token goes there only when GITEA_INSTANCE_URL names the same host (probed: GITEA_CLI_HOST wins, and a token then
// follows it).

import path from "node:path";

import {
  type ClientContext,
  type ForgeClient,
  type ForgeTarget,
  type Outcome,
  downloaded,
  fail,
  invoke,
  isRecord,
  itemsOf,
  jsonOf,
  listOf,
  reachesHost,
  textOf,
} from "./forge-common.ts";

/** The oldest version of gt that the flow drives (spec 0334 R12). */
const MINIMUM = [2, 3, 0] as const;

/**
 * The environment of one call of gt at `target`: the host named by GITEA_CLI_HOST, the repository and user variables removed, and the
 * token removed unless GITEA_INSTANCE_URL names the publication host (spec 0334 R12, probed). The update notifier and the extensions
 * are off, so gt runs no program of its own beyond itself.
 */
export function gtEnvironment(target: ForgeTarget, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {
    ...env,
    LC_ALL: "C",
    GITEA_CLI_NO_UPDATE_NOTIFIER: "1",
    GITEA_CLI_NO_EXTENSIONS: "1",
  };
  const instance = env.GITEA_INSTANCE_URL ?? "";
  const named = instance !== "" && reachesHost(target.host, instance);
  out.GITEA_CLI_HOST = named ? instance : target.host;
  delete out.GITEA_CLI_USER;
  delete out.GITEA_CLI_REPO;
  if (!named) delete out.GITEA_TOKEN;
  return out;
}

/** Whether the output of `gt --version` identifies the Gitea tool at 2.3.0 or later (spec 0334 R12). */
export function gtVersionOf(stdout: string): "ok" | "old" | "foreign" {
  const match = /^gt version (\d+)\.(\d+)\.(\d+)/m.exec(stdout);
  if (match === null || !stdout.includes("gitea.com/gitea/cli")) return "foreign";
  const found = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let index = 0; index < MINIMUM.length; index += 1) {
    const have = found[index] ?? 0;
    const need = MINIMUM[index] ?? 0;
    if (have !== need) return have > need ? "ok" : "old";
  }
  return "ok";
}

/**
 * The gt context of a run, when gt is the Gitea tool of the minimum version and holds a login for the publication host; otherwise the
 * reason it does not serve. gt is asked `--version` first, and `auth status` only when that names the Gitea tool.
 */
export function gtContext(ctx: ClientContext): Outcome<ClientContext> {
  const env = gtEnvironment(ctx.target, ctx.env);
  const version = ctx.run("gt", ["--version"], env);
  if (version.missing) return fail("gt is not installed or not on PATH");
  if (version.status !== 0) return fail("gt on PATH did not identify itself as the Gitea tool");
  const identity = gtVersionOf(version.stdout);
  if (identity === "foreign") return fail("the gt on PATH is not the Gitea command-line tool");
  if (identity === "old") return fail("gt is older than 2.3.0");
  const status = ctx.run("gt", ["auth", "status", "--json", "host,credential_available"], env);
  if (status.missing) return fail("gt is not installed or not on PATH");
  let accounts: unknown;
  try {
    accounts = JSON.parse(status.stdout);
  } catch {
    return fail("gt auth status gave no JSON");
  }
  const served = listOf(accounts).some(
    (account) =>
      isRecord(account) &&
      account.credential_available === true &&
      reachesHost(ctx.target.host, textOf(account.host)),
  );
  if (!served) return fail(`no gt login reaches ${ctx.target.host}`);
  return { ok: true, value: { ...ctx, env } };
}

/** The client over gt: one `gt` call per operation, each with the repository named as OWNER/REPO (the host comes from the environment). */
export function giteaGtClient(ctx: ClientContext): ForgeClient {
  const { repository } = ctx.target;
  const gt = (args: readonly string[], operation: string): Outcome<string> =>
    invoke(ctx, "gt", args, operation);
  // gt 2.3.0 refuses --latest on a Gitea older than 1.29 before it writes, and that server cannot express the latest release: the same
  // call then runs without the flag. Any other refusal stands (spec 0333 R3, spec 0334 R12).
  const withLatest = (args: readonly string[], operation: string): Outcome<string> => {
    const out = gt([...args, "--latest=false"], operation);
    if (out.ok || !out.message.includes("--latest requires Gitea")) return out;
    return gt(args, operation);
  };
  return {
    forge: "gitea",
    tool: "gt",
    listReleases() {
      const out = gt(
        ["api", "--paginate", "--slurp", `repos/${repository}/releases?limit=50`],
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
              complete: true,
              url: textOf(asset.browser_download_url) || undefined,
            })),
        }));
      return { ok: true, value: releases };
    },
    createRelease(tag, file) {
      const out = withLatest(
        [
          "release",
          "create",
          tag,
          file,
          "-R",
          repository,
          "--title",
          tag,
          "--notes",
          tag,
          "--no-input",
        ],
        `creating the release ${tag}`,
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
    attachAsset(tag, file) {
      const out = gt(["release", "upload", tag, file, "-R", repository], `attaching to ${tag}`);
      return out.ok ? { ok: true, value: undefined } : out;
    },
    completeRelease(tag) {
      const out = withLatest(
        ["release", "edit", tag, "-R", repository, "--draft=false"],
        `publishing ${tag}`,
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
    download(tag, asset, dir) {
      const out = gt(
        ["release", "download", tag, asset.name, "-R", repository, "-D", dir],
        `downloading ${asset.name}`,
      );
      if (!out.ok) return out;
      return downloaded(path.join(dir, asset.name), "gt", `downloading ${asset.name}`);
    },
    countOpenRequests(branch, base) {
      const out = gt(
        [
          "pr",
          "list",
          "-R",
          repository,
          "--head",
          branch,
          "--base",
          base,
          "--json",
          "number",
          "--limit",
          "1000",
        ],
        "listing the requests",
      );
      if (!out.ok) return out;
      const doc = jsonOf(out.value, "listing the requests");
      return doc.ok ? { ok: true, value: listOf(doc.value).length } : doc;
    },
    createRequest(branch, base, title, body) {
      const out = gt(
        [
          "pr",
          "create",
          "-R",
          repository,
          "--head",
          branch,
          "--base",
          base,
          "--title",
          title,
          "--body",
          body,
          "--no-input",
        ],
        "opening the request",
      );
      return out.ok ? { ok: true, value: undefined } : out;
    },
  };
}
