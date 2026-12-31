// publication-rig.ts — the organization repository of the `author publish` suites (spec 0333). Git is real: the organization
// directory is a repository whose `origin` is stored under its forge URL and rewritten by `url.<bare>.insteadOf` to a local
// bare repository, so nothing leaves the machine and the command still reads the forge's host from the remote.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { runAuthorPublish } from "../../lib/crewrig-cli/author/publish.ts";
import type { ToolRunner } from "../../lib/crewrig-cli/author/extensions/forge-tools.ts";
import { commitAll, git, makeOrg, makeSandbox, put, type Sandbox } from "./author-rig.ts";
import {
  DECLARATIONS,
  LOCK,
  declarations,
  extension,
  json,
  versionRoot,
} from "./author-extension-rig.ts";
import { answer, emptyForge, type FakeForge } from "./fake-publication-forge.ts";

export const BRANCH = "crewrig/extension-lock";

export const PLACES = {
  github: { forge: "github", host: "github.com", repository: "acme/extensions" },
  gitlab: { forge: "gitlab", host: "gitlab.com", repository: "acme/group/extensions" },
  gitea: { forge: "gitea", host: "git.example.com", repository: "acme/extensions" },
} as const;

export type ForgeName = keyof typeof PLACES;

export interface World {
  readonly sb: Sandbox;
  readonly org: string;
  /** The root of the organization repository (the organization directory, or its parent). */
  readonly repo: string;
  readonly bare: string;
  readonly forge: FakeForge;
}

export interface WorldOptions {
  readonly place?: ForgeName;
  /** The stored URL of `origin`; default: `acme/org` on the publication host. */
  readonly origin?: string;
  /** Extension names, each built, at 1.0.0 (default `["audit"]`). */
  readonly extensions?: readonly string[];
  /** Extra files of the organization directory. */
  readonly files?: Record<string, string>;
  readonly declared?: boolean;
  /** The organization directory below the repository root. */
  readonly subdirectory?: string;
}

export function makeWorld(options: WorldOptions = {}): World {
  const sb = makeSandbox();
  const place = PLACES[options.place ?? "github"];
  const files: Record<string, string> = {};
  for (const name of options.extensions ?? ["audit"]) Object.assign(files, extension(name));
  if (options.declared !== false) Object.assign(files, declarations({ publication: place }));
  else delete files[DECLARATIONS];
  Object.assign(files, options.files);

  let org: string;
  let repo: string;
  if (options.subdirectory === undefined) {
    org = repo = makeOrg(sb, files);
  } else {
    repo = sb.dir("repo");
    org = path.join(repo, options.subdirectory);
    const made = makeOrg(sb, files);
    fs.cpSync(made, org, { recursive: true });
  }
  commitAll(sb, repo);
  const bare = sb.dir("bare");
  git(sb, bare, ["init", "-q", "--bare", "-b", "main"]);
  const origin = options.origin ?? `https://${place.host}/acme/org.git`;
  git(sb, repo, ["config", `url.${bare.replaceAll("\\", "/")}.insteadOf`, origin]);
  git(sb, repo, ["remote", "add", "origin", origin]);
  git(sb, repo, ["push", "-q", "origin", "main"]);
  return { sb, org, repo, bare, forge: emptyForge() };
}

export interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly all: string;
}

export interface PublishOptions {
  readonly env?: Record<string, string>;
  readonly run?: ToolRunner;
}

/** Run the command in this process, with the fake forge as its tools and the sandbox as the home of git. */
export async function publish(
  world: World,
  argv: readonly string[] = [],
  options: PublishOptions = {},
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const names = ["HOME", "USERPROFILE", "XDG_CONFIG_HOME"];
  const before = names.map((name) => [name, process.env[name]] as const);
  for (const name of names) process.env[name] = world.sb.home;
  try {
    const code = await runAuthorPublish({
      argv,
      cwd: world.org,
      versionRoot: versionRoot(),
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      run: options.run ?? ((tool, args) => answer(world.forge, tool, args)),
      env: options.env ?? {},
    });
    const text = (lines: string[]) => lines.join("\n");
    return { code, out: text(out), err: text(err), all: text([...out, ...err]) };
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

export const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** The digest of the asset the forge stores for `name` at `version`. */
export function assetDigest(world: World, name: string, version = "1.0.0"): string {
  const held = world.forge.releases.find((item) => item.tag === `${name}-v${version}`);
  const asset = held?.assets.find((item) => item.name === `${name}-${version}.tgz`);
  if (asset === undefined) throw new Error(`no asset for ${name} ${version}`);
  return sha256(Buffer.from(asset.data, "base64"));
}

export function lockDigests(text: string): Record<string, string> {
  const doc = JSON.parse(text) as { extensions: Record<string, { sha256: string }> };
  return Object.fromEntries(
    Object.entries(doc.extensions).map(([name, entry]) => [name, entry.sha256]),
  );
}

export const readLock = (world: World): string =>
  fs.readFileSync(path.join(world.org, LOCK), "utf8");

export const hasLock = (world: World): boolean => fs.existsSync(path.join(world.org, LOCK));

/** The tip of a branch of the bare remote, or "" when it has none. */
export function remoteTip(world: World, branch: string): string {
  return git(world.sb, world.bare, [
    "for-each-ref",
    "--format=%(objectname)",
    `refs/heads/${branch}`,
  ]);
}

/** The lock that the dedicated branch of the remote holds. */
export function branchLock(world: World, prefix = ""): string {
  return git(world.sb, world.bare, ["show", `${BRANCH}:${prefix}${LOCK}`]);
}

/** Commit `text` as the lock of the dedicated branch of the remote, leaving the work tree and `main` as they are. */
export function seedBranch(world: World, extensions: Record<string, unknown>): void {
  git(world.sb, world.repo, ["checkout", "-q", "-b", "seed"]);
  put(world.org, LOCK, json({ schemaVersion: 1, extensions }));
  git(world.sb, world.repo, ["add", "-A"]);
  git(world.sb, world.repo, ["commit", "-q", "-m", "seed"]);
  git(world.sb, world.repo, ["push", "-q", "origin", `seed:${BRANCH}`]);
  git(world.sb, world.repo, ["checkout", "-q", "main"]);
  git(world.sb, world.repo, ["branch", "-q", "-D", "seed"]);
  git(world.sb, world.repo, ["update-ref", "-d", `refs/remotes/origin/${BRANCH}`]);
}

/** Merge the request: `main` of the remote and of the work tree take the dedicated branch. */
export function mergeRequest(world: World): void {
  git(world.sb, world.repo, ["fetch", "-q", "origin", BRANCH]);
  git(world.sb, world.repo, ["checkout", "-q", "--", "."]);
  git(world.sb, world.repo, ["clean", "-qfd", "-e", "dist"]);
  git(world.sb, world.repo, ["merge", "-q", "--ff-only", "FETCH_HEAD"]);
  git(world.sb, world.repo, ["push", "-q", "origin", "main"]);
  world.forge.requests.length = 0;
}
