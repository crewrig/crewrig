// key.ts — where the copies of an organization's hooks live, `~/.crewrig/org-hooks/<key>/<cli>/<name>/` (spec 0324 R14).
// The key comes from the `feedback_repo` of the organization's crewrig.config.toml, the identity of the organization, so
// it does not change when a clone moves. `hooksKey` is pure; `organizationKey` reads that file.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { CONFIG_FILE } from "../crewrig-cli/org-dir.ts";
import { readOrgConfig } from "../crewrig-cli/toml-read.ts";
import { HOOK_NAME } from "./manifest.ts";
import { isCli, type Cli } from "./verdict.ts";

/** The form of every key, which the install record checks before it trusts a recorded path. */
export const HOOKS_KEY = /^o-[a-z0-9._-]{1,100}-[0-9a-f]{8}$/;

/** The most characters of the identity a key shows before its hash. */
const SHOWN_LIMIT = 100;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * The normalized identity of a repository, `github.com/acme/config`: no scheme, no user information, no trailing `/`, one
 * trailing `.git` stripped, in lower case. Without a scheme, the first `:` after the host is the separator of
 * `git@host:path` and reads as `/`.
 */
export function normalizedIdentity(feedbackRepo: string): string {
  const bare = feedbackRepo.replace(SCHEME, "").replace(/^[^/]*@/, "");
  const text = SCHEME.test(feedbackRepo) ? bare : bare.replace(/^([^/:]+):/, "$1/");
  return text
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/**
 * The key of an organization, or `undefined` when nothing readable is left of `feedback_repo`: setup then installs no hook
 * rather than one under a made-up key. The hash of the whole identity keeps apart two repositories whose shown text is
 * equal once cut and replaced.
 */
export function hooksKey(feedbackRepo: string): string | undefined {
  const identity = normalizedIdentity(feedbackRepo);
  const shown = identity
    .replace(/[^a-z0-9.-]+/g, "_")
    .slice(0, SHOWN_LIMIT)
    .replace(/[._]+$/, "");
  if (shown === "") return undefined;
  const hash = createHash("sha256").update(identity).digest("hex").slice(0, 8);
  return `o-${shown}-${hash}`;
}

/**
 * The key of the organization directory `orgDir`; `undefined` when its crewrig.config.toml cannot be read or its
 * `feedback_repo` is absent, empty or empty after the derivation (R14).
 */
export function organizationKey(orgDir: string): string | undefined {
  try {
    const reading = readOrgConfig(fs.readFileSync(path.join(orgDir, CONFIG_FILE), "utf8"));
    return reading.ok ? hooksKey(reading.config.feedbackRepo) : undefined;
  } catch {
    return undefined;
  }
}

/** The hook that a copy belongs to, read from its path. */
export interface HookCopy {
  readonly key: string;
  readonly cli: Cli;
  readonly name: string;
}

/** The path of a hook copy relative to HOME, with forward slashes. */
export function hookCopyPath(copy: HookCopy): string {
  return `.crewrig/org-hooks/${copy.key}/${copy.cli}/${copy.name}`;
}

/**
 * The hook whose copy a directory is, from the end of its path (absolute or relative to HOME, with forward slashes);
 * `undefined` when it is not a path `hookCopyPath` gives.
 */
export function parseHookCopyPath(dir: string): HookCopy | undefined {
  const match = /(?:^|\/)\.crewrig\/org-hooks\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(dir);
  const [, key = "", cli = "", name = ""] = match ?? [];
  return HOOKS_KEY.test(key) && isCli(cli) && HOOK_NAME.test(name) ? { key, cli, name } : undefined;
}
