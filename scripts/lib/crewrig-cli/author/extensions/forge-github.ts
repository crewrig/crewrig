// forge-github.ts — the GitHub client of the forge seam (spec 0333 R3 to R6): one `gh` call per operation. The host reaches gh through
// GH_HOST, which toolEnvironment sets, and `-R` takes the host with its port.

import path from "node:path";

import {
  type ClientContext,
  type ForgeClient,
  type Outcome,
  downloaded,
  invoke,
  isRecord,
  itemsOf,
  jsonOf,
  listOf,
  textOf,
} from "./forge-common.ts";

export function githubClient(ctx: ClientContext): ForgeClient {
  const { host, repository } = ctx.target;
  // `-R` takes the host with its port (checked against gh 2.108.0); `api` takes the host from GH_HOST, which the environment sets.
  const repo = `${host}/${repository}`;
  const gh = (args: readonly string[], operation: string): Outcome<string> =>
    invoke(ctx, "gh", args, operation);
  return {
    forge: "github",
    tool: "gh",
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
