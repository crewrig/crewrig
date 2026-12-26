// origin.ts — the `origin` remote of the working directory (spec 0314 R14, R21): the one git read of `init`,
// shared by the feedback repository and the forge. Git runs directly, with no shell. The feedback repository
// is absent for any outcome other than a repository URL that does not designate the canonical repository: no
// repository, no origin, git not installed, a failing command, a value that is not a repository URL, or the
// canonical repository itself.

import { execFile } from "node:child_process";
import { isGitlabHost } from "./forge.ts";
import { designatesCanonical, isRepositoryUrl, normalizeRepo } from "./plain-url.ts";

/** `git@<host>:<path>`, the scp-style form of a remote; its path is checked as a repository URL once converted. */
const SCP_REMOTE = /^git@([^/:@]+):(.+)$/;

function remoteOutput(cwd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["remote", "get-url", "origin"],
      { cwd, encoding: "utf8", maxBuffer: 64 * 1024 },
      (error, stdout) => {
        resolve(error === null ? stdout : undefined);
      },
    );
  });
}

/** Strip one trailing line feed (LF or CRLF) of the git output, and nothing else. */
function withoutLineEnd(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

/**
 * A reader of the raw output of `git remote get-url origin` in `cwd` (undefined when there is none). Git runs
 * at most once: the first call starts it, and every call returns that result.
 */
export function originReader(cwd: string): () => Promise<string | undefined> {
  let read: Promise<string | undefined> | undefined;
  return () => {
    read ??= remoteOutput(cwd);
    return read;
  };
}

/**
 * The feedback repository designated by the raw output of the `origin` remote, or undefined when it is absent
 * (spec 0314 R14). An scp-style `git@github.com:<owner>/<repo>` or `git@<GitLab host>:<path>` is converted, every
 * segment of a GitLab path kept; the converted value must then be a repository URL.
 */
export function feedbackRepository(
  output: string | undefined,
  gitlabHosts: ReadonlySet<string>,
): string | undefined {
  if (output === undefined) return undefined;
  const normalised = normalizeRepo(withoutLineEnd(output));
  const scp = SCP_REMOTE.exec(normalised);
  let candidate = normalised;
  if (scp !== null) {
    const host = scp[1] ?? "";
    if (host !== "github.com" && !isGitlabHost(host, gitlabHosts)) return undefined;
    candidate = `https://${host.toLowerCase()}/${scp[2] ?? ""}`;
  }
  if (!isRepositoryUrl(candidate, gitlabHosts) || designatesCanonical(candidate)) return undefined;
  return candidate;
}
