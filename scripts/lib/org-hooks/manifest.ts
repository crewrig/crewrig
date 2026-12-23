// manifest.ts — the check of the organization hooks of both tiers before `build` or `setup` writes anything (spec 0324
// R1 to R3, R7). The preflight that the two commands share calls it, so a malformed hook ends the run with code 1 and
// the file it names. A hook is read, never run: its script is parsed by `node --check`, which does not execute it.
//
// hook.json is read with JSON.parse, as the runner reads it: build admits exactly the files the runner can read (a byte
// order mark is refused, and a duplicate key takes its last value). This module is not loaded by the runner
// (hooks/org-hook-runner.cjs and scripts/lib/org-hooks/runner.ts), whose closure is kept small on purpose (spec 0324
// R9). The runner keeps its own copy of the two grammars below.

import path from "node:path";

import { ORGANIZATION_TIERS } from "../setup/org-roots.ts";
import {
  DIRECTORY_LIMIT,
  homeEntries,
  hookJsonText,
  scriptProblems,
  treeProblems,
} from "./manifest-files.ts";
import type { NeutralEvent } from "./verdict.ts";

/** A hook name, which is also its directory name (spec 0324 R1). */
const HOOK_NAME = /^[a-z][a-z0-9-]{0,39}$/;
/** A script file name of the hook directory: no path separator, `.mjs` or `.cjs` (R3). */
const SCRIPT_NAME = /^[^/\\]+\.(mjs|cjs)$/;
/** A script refused by its extension, with the reason that names it (R7). */
const REFUSED_SCRIPT = /\.(js|ts)$/;
const DESCRIPTION_LIMIT = 200;
const TIMEOUT_MAX = 60;
const DEFAULT_TIMEOUT = 10;
/** The keys of hook.json (R3): an unknown key is an error. */
const KEYS: readonly string[] = [
  "name",
  "description",
  "event",
  "script",
  "tools",
  "timeout",
  "on-error",
];
const REQUIRED: readonly string[] = ["name", "description", "event", "script"];
/** The keys that only a `pre-tool` hook may carry (R3). */
const PRE_TOOL_ONLY: readonly string[] = ["tools", "on-error"];

/** The keys of a valid hook.json, with the defaults of R3 applied. */
export interface HookManifest {
  readonly name: string;
  readonly description: string;
  readonly event: NeutralEvent;
  readonly script: string;
  readonly tools: "any" | "shell";
  readonly timeout: number;
  readonly onError: "allow" | "deny";
}

/** A valid hook of an organization tier. */
export interface Hook {
  /** `org` or `community`. */
  readonly tier: string;
  /** The hook name, equal to its directory name. */
  readonly name: string;
  /** The hook directory, absolute. */
  readonly dir: string;
  /** The hook directory relative to the organization directory, with forward slashes. */
  readonly rel: string;
  readonly manifest: HookManifest;
}

export interface HookInspection {
  /** The valid hooks of both tiers, in tier order and then by name. */
  readonly hooks: readonly Hook[];
  /** One line per defect, each naming the file relative to the organization directory (R7). */
  readonly problems: readonly string[];
}

interface Candidate {
  readonly tier: string;
  readonly name: string;
  readonly dir: string;
  readonly rel: string;
  readonly problems: string[];
  readonly manifest: HookManifest | undefined;
}

/** A JSON object, as JSON.parse returns one: not an array and not null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasonOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}

/** Whether `value` is a description of one line: text with no control character, at most 200 characters. */
function isOneLine(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !/\p{Cc}/u.test(value) &&
    [...value].length <= DESCRIPTION_LIMIT
  );
}

/** The problems of the keys of hook.json; the manifest when there are none (R3). */
function manifestOf(
  doc: Record<string, unknown>,
  name: string,
  file: string,
  problems: string[],
): HookManifest | undefined {
  const before = problems.length;
  const has = (key: string): boolean => Object.hasOwn(doc, key);
  const get = (key: string): unknown => (has(key) ? doc[key] : undefined);
  for (const key of Object.keys(doc)) {
    if (!KEYS.includes(key)) problems.push(`${file}: unknown key "${key}"`);
  }
  for (const key of REQUIRED) {
    if (!has(key)) problems.push(`${file}: the required key "${key}" is missing`);
  }
  const declared = get("name");
  if (declared !== undefined && declared !== name) {
    problems.push(`${file}: name must equal the directory name "${name}"`);
  }
  const description = get("description");
  if (description !== undefined && !isOneLine(description)) {
    problems.push(
      `${file}: description must be one line of at most ${DESCRIPTION_LIMIT} characters`,
    );
  }
  const event = get("event");
  if (event !== undefined && event !== "pre-tool" && event !== "session-end") {
    problems.push(`${file}: event must be "pre-tool" or "session-end"`);
  }
  if (event === "session-end") {
    for (const key of PRE_TOOL_ONLY) {
      if (has(key)) problems.push(`${file}: ${key} is for pre-tool hooks only`);
    }
  }
  const script = get("script");
  if (script !== undefined) {
    if (typeof script === "string" && REFUSED_SCRIPT.test(script)) {
      problems.push(
        `${file}: script ${script} is refused: a script is .mjs or .cjs, never .js or .ts`,
      );
    } else if (typeof script !== "string" || !SCRIPT_NAME.test(script)) {
      problems.push(
        `${file}: script must be a file name of the hook directory, with no path separator, ending in .mjs or .cjs`,
      );
    }
  }
  // A key that is present is checked even when its value is null: only an absent key takes its default.
  const tools = has("tools") ? get("tools") : "any";
  if (tools !== "any" && tools !== "shell")
    problems.push(`${file}: tools must be "any" or "shell"`);
  const timeout = has("timeout") ? get("timeout") : DEFAULT_TIMEOUT;
  if (
    typeof timeout !== "number" ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > TIMEOUT_MAX
  ) {
    problems.push(`${file}: timeout must be an integer from 1 to ${TIMEOUT_MAX} seconds`);
  }
  const onError = has("on-error") ? get("on-error") : "allow";
  if (onError !== "allow" && onError !== "deny") {
    problems.push(`${file}: on-error must be "allow" or "deny"`);
  }
  if (problems.length > before) return undefined;
  // Every field is checked above; the casts only narrow what the checks established.
  return {
    name,
    description: description as string,
    event: (event ?? "pre-tool") as NeutralEvent,
    script: script as string,
    tools: tools as "any" | "shell",
    timeout: timeout as number,
    onError: onError as "allow" | "deny",
  };
}

/** The problems of one hook directory, and its manifest when the directory holds a valid one. */
function checkHook(
  dir: string,
  rel: string,
  name: string,
): Omit<Candidate, "tier" | "name" | "dir" | "rel"> {
  const problems: string[] = [];
  if (!HOOK_NAME.test(name)) {
    problems.push(
      `${rel}: the directory name is not a hook name: a lower-case letter, then lower-case letters, digits and hyphens, at most 40 characters`,
    );
  }
  const bytes = treeProblems(dir, rel, problems);
  if (bytes > DIRECTORY_LIMIT)
    problems.push(`${rel}: holds ${bytes} bytes of files; a hook holds at most 1 MiB`);
  const file = `${rel}/hook.json`;
  const text = hookJsonText(dir, rel, problems);
  if (text === undefined) return { problems, manifest: undefined };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    problems.push(`${file}: not valid JSON: ${reasonOf(error)}`);
    return { problems, manifest: undefined };
  }
  if (!isRecord(doc)) {
    problems.push(`${file}: the root is not a JSON object`);
    return { problems, manifest: undefined };
  }
  const manifest = manifestOf(doc, name, file, problems);
  if (manifest !== undefined) scriptProblems(dir, rel, manifest.script, problems);
  return { problems, manifest };
}

/** The hook directories of one tier: a file directly in the hooks home is an error, `.gitkeep` aside (R1, R7). */
function candidatesOf(orgDir: string, tier: string, problems: string[]): Candidate[] {
  const home = `artifacts/${tier}/hooks`;
  const found: Candidate[] = [];
  for (const entry of homeEntries(orgDir, tier, problems)) {
    const rel = `${home}/${entry.name}`;
    const dir = path.join(orgDir, home, entry.name);
    if (entry.isFile() && entry.name === ".gitkeep") continue;
    if (entry.isFile()) {
      found.push({
        tier,
        name: entry.name,
        dir,
        rel,
        manifest: undefined,
        problems: [
          `${rel}: a file directly in the hooks home; each hook is a directory ${home}/<name>/ holding hook.json`,
        ],
      });
      continue;
    }
    if (!entry.isDirectory()) {
      found.push({
        tier,
        name: entry.name,
        dir,
        rel,
        manifest: undefined,
        problems: [`${rel}: is not a hook directory; a link is not a hook`],
      });
      continue;
    }
    found.push({ tier, name: entry.name, dir, rel, ...checkHook(dir, rel, entry.name) });
  }
  return found;
}

/**
 * Every hook of both tiers, valid or not (spec 0324 R7). A hook is valid when its directory and its hook.json pass every
 * check and its name is used by no other hook of either tier. Pure of any write; it runs `node --check` on each script.
 */
export function inspectHooks(orgDir: string): HookInspection {
  const problems: string[] = [];
  const candidates = ORGANIZATION_TIERS.flatMap((tier) => candidatesOf(orgDir, tier, problems));
  const holders = new Map<string, string[]>();
  for (const candidate of candidates) {
    holders.set(candidate.name, [...(holders.get(candidate.name) ?? []), candidate.rel]);
  }
  const hooks: Hook[] = [];
  for (const candidate of candidates) {
    const sharing = holders.get(candidate.name) ?? [];
    if (sharing.length > 1) {
      const others = sharing.map((rel) => `${rel}/hook.json`).join(" and ");
      problems.push(
        `${candidate.rel}/hook.json: the name "${candidate.name}" is used twice, by ${others}`,
      );
    }
    problems.push(...candidate.problems);
    if (candidate.problems.length > 0 || sharing.length > 1) continue;
    if (candidate.manifest === undefined) continue;
    hooks.push({
      tier: candidate.tier,
      name: candidate.name,
      dir: candidate.dir,
      rel: candidate.rel,
      manifest: candidate.manifest,
    });
  }
  // A level above both homes (artifacts itself) is reached by each tier: the same line is printed once.
  return { hooks, problems: [...new Set(problems)] };
}

/**
 * Whether either tier's hooks home holds anything but `.gitkeep`, or cannot be read as a home: the case `setup` reports on
 * its interim line. A home that is a problem holds something `build` must check, so it counts.
 */
export function holdsHook(orgDir: string): boolean {
  return ORGANIZATION_TIERS.some((tier) => {
    const problems: string[] = [];
    const entries = homeEntries(orgDir, tier, problems);
    return (
      problems.length > 0 || entries.some((entry) => !(entry.isFile() && entry.name === ".gitkeep"))
    );
  });
}
