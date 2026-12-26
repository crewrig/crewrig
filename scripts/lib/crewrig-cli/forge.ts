// forge.ts — the forge that `init` scaffolds a CI pipeline for, decided from the host of the `origin` remote
// (spec 0314 R21), and the one predicate of a GitLab host that R14 and R21 share. Pure: no I/O, so the rule is
// tested without git; the entry parses CREWRIG_GITLAB_HOSTS once and passes the set down. Only the host is read:
// the path and the credentials of the origin do not decide the forge, so a project in a GitLab subgroup is detected.

/** The forge of a CI pipeline: GitHub, GitLab, or neither (spec 0314 R21). */
export type Forge = "github" | "gitlab" | "none";

/** `[<user>@]<host>:<path>`, the scp-style form of a remote; the path must not be empty. */
const SCP_REMOTE = /^(?:[^@/]+@)?([^/:@]+):.+$/;

/** The hosts that are GitHub, never GitLab, even when CREWRIG_GITLAB_HOSTS lists them (spec 0314 R21). */
const GITHUB_HOSTS: ReadonlySet<string> = new Set(["github.com", "www.github.com"]);

/**
 * The GitLab hosts that CREWRIG_GITLAB_HOSTS lists: comma-separated, each trimmed and lower-cased, empty items
 * dropped. The entry parses it once and passes the set to every function that needs a GitLab host.
 */
export function parseGitlabHosts(raw: string | undefined): ReadonlySet<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host !== ""),
  );
}

/**
 * The one predicate of a GitLab host (spec 0314 R21, spec 0323 R3): `gitlab.com`, a host whose name begins with
 * `gitlab.`, or a host that `listed` holds, compared case-insensitively; never github.com or www.github.com.
 */
export function isGitlabHost(host: string, listed: ReadonlySet<string>): boolean {
  const lower = host.toLowerCase();
  if (GITHUB_HOSTS.has(lower)) return false;
  return lower === "gitlab.com" || lower.startsWith("gitlab.") || listed.has(lower);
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
export function detectForge(
  originOutput: string | undefined,
  gitlabHosts: ReadonlySet<string>,
): Forge {
  if (originOutput === undefined) return "none";
  const host = remoteHost(originOutput.replace(/\r?\n$/, ""));
  if (host === undefined) return "none";
  if (GITHUB_HOSTS.has(host)) return "github";
  return isGitlabHost(host, gitlabHosts) ? "gitlab" : "none";
}
