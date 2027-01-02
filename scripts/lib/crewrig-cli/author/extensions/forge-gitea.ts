// forge-gitea.ts — the Gitea seam: one of two command-line tools serves a Gitea publication place (spec 0334 R12, which amends spec 0333
// R4). The choice is made once per client, before its first operation: gt when it is the Gitea tool of 2.3.0 or later and holds a login
// for the host, else tea when it holds one. The choice then holds for the whole run, in particular after a write. When neither serves,
// every operation fails with a message that names both tools and what each lacks.

import { type ClientContext, type ForgeClient, type Outcome, fail } from "./forge-common.ts";
import { giteaGtClient, gtContext } from "./forge-gitea-gt.ts";
import { giteaTeaClient, teaLogin } from "./forge-gitea-tea.ts";

/** The tool chosen for this client, or the reason neither serves (spec 0334 R12). */
export function chooseGitea(ctx: ClientContext): Outcome<ForgeClient> {
  const gt = gtContext(ctx);
  if (gt.ok) return { ok: true, value: giteaGtClient(gt.value) };
  const tea = teaLogin(ctx);
  if (tea.ok) return { ok: true, value: giteaTeaClient(ctx) };
  return fail(
    `neither gt nor tea serves the Gitea publication place ${ctx.target.host}: gt: ${gt.message}; tea: ${tea.message}`,
  );
}

/** A Gitea client whose operations run on the tool chosen at the first of them. */
export function giteaClient(ctx: ClientContext): ForgeClient {
  let chosen: Outcome<ForgeClient> | undefined;
  const client = (): Outcome<ForgeClient> => {
    chosen ??= chooseGitea(ctx);
    return chosen;
  };
  const via = <T>(act: (forge: ForgeClient) => Outcome<T>): Outcome<T> => {
    const picked = client();
    return picked.ok ? act(picked.value) : fail(picked.message);
  };
  return {
    forge: "gitea",
    // The tool chosen at the first operation; when neither serves, that operation fails and names both (spec 0334 R12).
    get tool() {
      const picked = client();
      return picked.ok ? picked.value.tool : "gt or tea";
    },
    listReleases: () => via((forge) => forge.listReleases()),
    createRelease: (tag, file) => via((forge) => forge.createRelease(tag, file)),
    attachAsset: (tag, file) => via((forge) => forge.attachAsset(tag, file)),
    completeRelease: (tag) => via((forge) => forge.completeRelease(tag)),
    download: (tag, asset, dir) => via((forge) => forge.download(tag, asset, dir)),
    countOpenRequests: (branch, base) => via((forge) => forge.countOpenRequests(branch, base)),
    createRequest: (branch, base, title, body) =>
      via((forge) => forge.createRequest(branch, base, title, body)),
  };
}
