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

/** A remote of an http, https or ssh URL, or of an scp-style remote: its scheme, lower-cased host, port (when written) and path. */
export interface RemoteLocation {
  readonly scheme: "http" | "https" | "ssh" | "scp";
  /** The host name, lower-cased, without a port. */
  readonly host: string;
  /** The port as written, undefined when none is written (an scp-style remote has none). */
  readonly port: string | undefined;
  /** The path without its leading slash and without a trailing `.git`. */
  readonly path: string;
}

/** The location of a remote, from the raw output of `git remote get-url`; undefined for any other form. */
export function remoteLocation(text: string): RemoteLocation | undefined {
  if (text.includes("://")) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return undefined;
    }
    const scheme = url.protocol.replace(/:$/, "");
    if (scheme !== "http" && scheme !== "https" && scheme !== "ssh") return undefined;
    return {
      scheme,
      host: url.hostname.toLowerCase(),
      port: url.port === "" ? undefined : url.port,
      path: url.pathname.replace(/^\/+/, "").replace(/\.git$/, ""),
    };
  }
  const scp = SCP_REMOTE.exec(text);
  if (scp === null) return undefined;
  const path = text
    .slice(text.indexOf(":") + 1)
    .replace(/^\/+/, "")
    .replace(/\.git$/, "");
  return { scheme: "scp", host: (scp[1] ?? "").toLowerCase(), port: undefined, path };
}

/** The lower-cased host of an http, https or ssh URL or of an scp-style remote; undefined for any other text. */
function remoteHost(text: string): string | undefined {
  return remoteLocation(text)?.host;
}

/** The default ports of the schemes that carry one. */
const DEFAULT_PORT: Readonly<Record<string, string>> = { http: "80", https: "443" };

/**
 * Whether a declared host, `host` or `host:port` (spec 0332 R1), names the host of `location`. Names compare without case. For an
 * http or https remote an absent port is the default port of its scheme on both sides; for an ssh or scp remote the port is another
 * service's, so only the name compares.
 */
export function hostMatches(declared: string, location: RemoteLocation): boolean {
  const [name = "", port] = declared.toLowerCase().split(":");
  if (name !== location.host) return false;
  if (location.scheme !== "http" && location.scheme !== "https") return true;
  const fallback = DEFAULT_PORT[location.scheme];
  return (port ?? fallback) === (location.port ?? fallback);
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
