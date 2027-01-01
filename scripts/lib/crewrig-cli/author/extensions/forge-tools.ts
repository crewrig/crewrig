// forge-tools.ts — the forge seam of `author publish` and of the organization install (spec 0333 R3, R4, R6; spec 0334 R6, R12). This
// module is the entry of the seam: it dispatches a publication place to the client of its forge, and re-exports the types and the
// helpers that the callers and the tests use. The clients sit beside it: forge-common.ts (the shared helpers), forge-github.ts,
// forge-gitlab.ts, and the two Gitea tools forge-gitea-tea.ts and forge-gitea-gt.ts, chosen by forge-gitea.ts.

import { type ClientContext, type ForgeClient, toolEnvironment } from "./forge-common.ts";
import { giteaClient } from "./forge-gitea.ts";
import { githubClient } from "./forge-github.ts";
import { gitlabClient } from "./forge-gitlab.ts";

export type {
  ClientContext,
  Forge,
  ForgeAsset,
  ForgeClient,
  ForgeRelease,
  ForgeTarget,
  Outcome,
  ToolRun,
  ToolRunner,
} from "./forge-common.ts";
export {
  isGithubCloud,
  redact,
  scrub,
  spawnTool,
  tokenFor,
  toolEnvironment,
} from "./forge-common.ts";

/** The client of the publication place's forge. */
export function forgeClient(request: ClientContext): ForgeClient {
  // Every call of the client runs with the environment of its target: the host, the token, the C locale and the quiet switches.
  const ctx: ClientContext = { ...request, env: toolEnvironment(request.target, request.env) };
  if (ctx.target.forge === "github") return githubClient(ctx);
  if (ctx.target.forge === "gitlab") return gitlabClient(ctx);
  return giteaClient(ctx);
}
