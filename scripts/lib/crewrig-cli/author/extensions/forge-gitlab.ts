// forge-gitlab.ts — the GitLab client of the forge seam (spec 0333 R3 to R6): one `glab` call per operation, with the repository
// as an HTTPS address, which glab reads for its host.

import path from "node:path";

import {
  type ClientContext,
  type ForgeClient,
  type ForgeRelease,
  downloaded,
  invoke,
  isRecord,
  itemsOf,
  jsonOf,
  listOf,
  type Outcome,
  textOf,
} from "./forge-common.ts";

export function gitlabClient(ctx: ClientContext): ForgeClient {
  const { host, repository } = ctx.target;
  const repo = `https://${host}/${repository}`;
  const project = encodeURIComponent(repository);
  const glab = (args: readonly string[], operation: string): Outcome<string> =>
    invoke(ctx, "glab", args, operation);
  return {
    forge: "gitlab",
    tool: "glab",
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
