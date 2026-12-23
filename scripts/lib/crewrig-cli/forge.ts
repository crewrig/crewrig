// forge.ts — the forge that `init` scaffolds a CI pipeline for, decided from the host of the `origin` remote
// (spec 0314 R21). Pure: no I/O, so the rule is tested without git. Only the host is read: the path and the
// credentials of the origin do not decide the forge, so a project in a GitLab subgroup is detected.

/** The forge of a CI pipeline: GitHub, GitLab, or neither (spec 0314 R21). */
export type Forge = "github" | "gitlab" | "none";

/** `[<user>@]<host>:<path>`, the scp-style form of a remote; the path must not be empty. */
const SCP_REMOTE = /^(?:[^@/]+@)?([^/:@]+):.+$/;

/** `gitlab.com`, or a host whose name begins with `gitlab.`, compared case-insensitively (spec 0314 R21). */
export function isGitlabHost(host: string): boolean {
  const lower = host.toLowerCase();
  return lower === "gitlab.com" || lower.startsWith("gitlab.");
}

/** The lower-cased host of an http, https or ssh URL or of an scp-style remote; undefined for any other text. */
function remoteHost(text: string): string | undefined {
  if (text.includes("://")) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return undefined;
    }
    const scheme = url.protocol;
    if (scheme !== "http:" && scheme !== "https:" && scheme !== "ssh:") return undefined;
    return url.hostname.toLowerCase();
  }
  return SCP_REMOTE.exec(text)?.[1]?.toLowerCase();
}

/**
 * The forge of a CI pipeline, from the raw output of `git remote get-url origin` (undefined when git gave
 * none): `github` for github.com or www.github.com, `gitlab` for a GitLab host, `none` for every other outcome.
 */
export function detectForge(originOutput: string | undefined): Forge {
  if (originOutput === undefined) return "none";
  const host = remoteHost(originOutput.replace(/\r?\n$/, ""));
  if (host === undefined) return "none";
  if (host === "github.com" || host === "www.github.com") return "github";
  return isGitlabHost(host) ? "gitlab" : "none";
}
