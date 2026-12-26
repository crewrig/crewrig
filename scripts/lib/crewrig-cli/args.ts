// args.ts — the arguments of `crewrig init` (spec 0314 R14). The usage is decided before any I/O. A
// message never echoes an argument, so a rejected value cannot reach the output.

import type { Forge } from "./forge.ts";
import { isRepositoryUrl, normalizeRepo } from "./plain-url.ts";

export type InitArguments =
  | { ok: true; feedbackRepo: string | undefined; ci: Forge | undefined }
  | { ok: false; message: string };

const USAGE = "usage: node crewrig init [--feedback-repo <url>] [--ci <github|gitlab|none>]";

function isCiValue(text: string): text is Forge {
  return text === "github" || text === "gitlab" || text === "none";
}

/**
 * Parse `[--feedback-repo <url>] [--ci <github|gitlab|none>]`: the feedback value is normalised and must be a
 * repository URL; the `--ci` value must be one of the three forges, given once.
 */
export function parseInitArguments(
  argv: readonly string[],
  gitlabHosts: ReadonlySet<string>,
): InitArguments {
  let feedbackRepo: string | undefined;
  let ci: Forge | undefined;
  let ciGiven = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--ci") {
      if (ciGiven) {
        return { ok: false, message: `crewrig init: --ci is given twice. ${USAGE}` };
      }
      ciGiven = true;
      const value = argv[index + 1];
      if (value === undefined) {
        return { ok: false, message: `crewrig init: --ci needs a value. ${USAGE}` };
      }
      if (!isCiValue(value)) {
        return {
          ok: false,
          message: `crewrig init: --ci must be github, gitlab or none. ${USAGE}`,
        };
      }
      ci = value;
      index += 1;
    } else if (argv[index] === "--feedback-repo") {
      if (feedbackRepo !== undefined) {
        return { ok: false, message: `crewrig init: --feedback-repo is given twice. ${USAGE}` };
      }
      const value = argv[index + 1];
      if (value === undefined) {
        return { ok: false, message: `crewrig init: --feedback-repo needs a value. ${USAGE}` };
      }
      const normalised = normalizeRepo(value);
      if (!isRepositoryUrl(normalised, gitlabHosts)) {
        return {
          ok: false,
          message:
            "crewrig init: --feedback-repo must be a repository URL https://<host>/<owner>/<repo>. A path deeper than <owner>/<repo> is accepted on a GitLab host only: gitlab.com, a host named gitlab.*, or a host that CREWRIG_GITLAB_HOSTS lists.",
        };
      }
      feedbackRepo = normalised;
      index += 1;
    } else {
      return { ok: false, message: `crewrig init: unknown option or argument. ${USAGE}` };
    }
  }
  return { ok: true, feedbackRepo, ci };
}
