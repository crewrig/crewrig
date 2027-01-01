// forge-token.ts — the token of a forge's tool reaches only a host that the user designates (spec 0333 R4, amended by spec 0334 R14). A
// token held in a variable goes to the tool for its host only when the user's own environment or the CI's own server names that host, or
// when the tool holds a login for it: `gh auth status` and `glab auth status`, or the Gitea login of gt or tea. The declarations never name
// it. Any other token is refused before the first call, naming the variable to set, and no tool receives it.

import {
  type ClientContext,
  type Forge,
  type ForgeClient,
  type ForgeTarget,
  type Outcome,
  type ToolRunner,
  designatedHost,
  fail,
  HOST_VARIABLE,
  toolEnvironment,
  tokenNameFor,
  withoutTokens,
} from "./forge-common.ts";
import { gtContext } from "./forge-gitea-gt.ts";
import { teaLogin } from "./forge-gitea-tea.ts";
import { giteaClient } from "./forge-gitea.ts";
import { githubClient } from "./forge-github.ts";
import { gitlabClient } from "./forge-gitlab.ts";

/** The tool of each forge, named in the refusals of its token. */
const TOOL: Readonly<Record<Forge, string>> = { github: "gh", gitlab: "glab", gitea: "gt or tea" };

/** Whether the tool of the target's forge holds a login for its host; a Gitea login is read by the Gitea clients (spec 0334 R12). */
function loggedIn(target: ForgeTarget, env: NodeJS.ProcessEnv, run: ToolRunner): boolean {
  if (target.forge === "gitea") {
    const ctx: ClientContext = { target, env, run };
    return gtContext(ctx).ok || teaLogin(ctx).ok;
  }
  const tool = target.forge === "github" ? "gh" : "glab";
  const status = run(
    tool,
    ["auth", "status", "--hostname", target.host],
    withoutTokens(target.forge, env),
  );
  return !status.missing && status.status === 0;
}

/**
 * The token to pass to the tool of `target`: undefined when no token variable of its host is held, the held one when the host is designated
 * or logged in, and a refusal naming the variable to set otherwise.
 */
export function tokenGrant(
  target: ForgeTarget,
  env: NodeJS.ProcessEnv,
  run: ToolRunner,
): Outcome<string | undefined> {
  const name = tokenNameFor(target.forge, target.host, env);
  if (name === undefined) return { ok: true, value: undefined };
  if (designatedHost(target.forge, target.host, env) || loggedIn(target, env, run)) {
    return { ok: true, value: env[name] };
  }
  const login =
    target.forge === "gitea"
      ? "log in with gt or tea for that host"
      : `log in with ${TOOL[target.forge]} for that host`;
  return fail(
    `the token variable ${name} is not sent to ${target.host}: set ${HOST_VARIABLE[target.forge]} to ${target.host} in your environment, or ${login}`,
  );
}

function clientOf(forge: Forge, ctx: ClientContext): ForgeClient {
  if (forge === "github") return githubClient(ctx);
  if (forge === "gitlab") return gitlabClient(ctx);
  return giteaClient(ctx);
}

/**
 * The client of a forge's tool, whose operations run on the token decision of the run (spec 0333 R4). A refused decision fails each
 * operation with its message, before any call of the tool.
 */
export function gatedClient(request: ClientContext): ForgeClient {
  const { target } = request;
  let built: Outcome<ForgeClient> | undefined;
  const client = (): Outcome<ForgeClient> => {
    if (built !== undefined) return built;
    const grant = tokenGrant(target, request.env, request.run);
    if (!grant.ok) {
      built = fail(grant.message);
      return built;
    }
    const env = toolEnvironment(target, request.env, grant.value);
    built = { ok: true, value: clientOf(target.forge, { ...request, env }) };
    return built;
  };
  const via = <T>(act: (forge: ForgeClient) => Outcome<T>): Outcome<T> => {
    const picked = client();
    return picked.ok ? act(picked.value) : fail(picked.message);
  };
  return {
    forge: target.forge,
    get tool() {
      const picked = client();
      return picked.ok ? picked.value.tool : TOOL[target.forge];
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
