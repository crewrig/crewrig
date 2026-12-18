// org-mapping-safety.ts — what the preflight refuses in an organization mapping beyond the checker of spec 0199
// (spec 0315 delta-04 R17, R22; security pass on PR #2271, findings S1 and S3). The checker accepts a mapping file on
// its own; these checks hold what a two-root build then does with it:
//   - the file is read by the build as YAML with no duplicate key (the checker reads it with duplicates overriding, the
//     build reads it as unparseable and silently falls back to the framework mapping);
//   - a frontmatter item keeps the native key the framework's mapping declares for it, so an organization cannot make
//     the build write another frontmatter key (`permissionMode`, `tools`, `hooks`) into a compiled agent;
//   - every key and value the build writes as a frontmatter line (`<key>: <value>`), that is each frontmatter key, each
//     domain value, each projection value and each offering's native value, is one plain YAML scalar on one line that
//     reads back as itself. A bare `:` stays allowed, since real model ids such as `anthropic.claude-v1:0` hold one.
// Every function takes the js-yaml namespace the command loaded; none reads anything but the two mapping files.

import fs from "node:fs";
import path from "node:path";

import { toYamlLib } from "../yaml-text.ts";
import type { YamlLib } from "../yaml-text.ts";

/** A frontmatter key: a letter, then letters, digits, `_` and `-`. */
const KEY = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** C0, DEL, C1 and the two Unicode line separators: none may reach a frontmatter line. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** A first character that makes YAML read something other than a plain scalar. */
const INDICATOR = /^(?:['"#&*!|>%@`{}[\],]|[-?:](?:\s|$))/;

/**
 * Why `value` cannot be written as the value (or, with `key`, the key) of one frontmatter line, or undefined when it
 * can. The final test writes `<key>: <value>` and reads it back with the FAILSAFE schema of `lib`.
 */
export function unsafeScalar(lib: YamlLib, value: string, key = false): string | undefined {
  if (CONTROL.test(value)) return "holds a control character or a line break";
  if (value !== value.trim()) return "starts or ends with a space";
  if (key && !KEY.test(value))
    return "is not a frontmatter key (a letter, then letters, digits, _ and -)";
  if (value.includes(": ") || value.includes(" #")) return "holds ': ' or ' #'";
  if (INDICATOR.test(value)) return "starts with a YAML indicator";
  if (value.endsWith(":")) return "ends with ':'";
  const line = key ? `${value}: x\n` : `k: ${value}\n`;
  let read: unknown;
  try {
    read = lib.load(line, { schema: lib.FAILSAFE_SCHEMA });
  } catch {
    return "is not one YAML scalar";
  }
  const want = key ? { [value]: "x" } : { k: value };
  return JSON.stringify(read) === JSON.stringify(want) ? undefined : "does not read back as itself";
}

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** The frontmatter items of a mapping document read with the FAILSAFE schema. */
function frontmatterItems(doc: unknown): Node[] {
  if (!isNode(doc)) return [];
  return listOf(doc["surfaces"])
    .filter((surface): surface is Node => isNode(surface) && surface["kind"] === "frontmatter")
    .flatMap((surface) => listOf(surface["items"]).filter(isNode));
}

/** The document of `text` with every scalar as its written text; throws on a duplicate key or invalid YAML. */
function loadStrict(lib: YamlLib, text: string): unknown {
  return lib.load(text, { schema: lib.FAILSAFE_SCHEMA });
}

/** item name to native key, from the framework's mapping of the target; empty when it is absent or unreadable. */
function coreKeys(lib: YamlLib, coreFile: string): Map<string, string> {
  const keys = new Map<string, string>();
  let doc: unknown;
  try {
    doc = loadStrict(lib, fs.readFileSync(coreFile, "utf8"));
  } catch {
    return keys;
  }
  for (const item of frontmatterItems(doc)) {
    const name = textOf(item["item"]);
    const key = textOf(item["key"]);
    if (name !== undefined && key !== undefined) keys.set(name, key);
  }
  return keys;
}

export interface MappingSafetyInput {
  /** The js-yaml namespace the command loaded. */
  readonly yaml: unknown;
  /** The organization file, its name as printed, and its target. */
  readonly file: string;
  readonly rel: string;
  readonly target: string;
  /** The version root, whose `model-mappings/<target>.yml` is the framework's mapping. */
  readonly versionRoot: string;
}

/** The reasons the organization mapping is malformed beyond the checker (each prefixed with its name); none when safe. */
export function mappingSafetyProblems(input: MappingSafetyInput): string[] {
  const lib = toYamlLib(input.yaml);
  const { rel, target } = input;
  let doc: unknown;
  try {
    doc = loadStrict(lib, fs.readFileSync(input.file, "utf8"));
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    return [`${rel}: the build cannot read it as YAML: ${reason}`];
  }
  const problems: string[] = [];
  const scalar = (where: string, value: unknown, key = false): void => {
    const text = textOf(value);
    if (text === undefined || text === "") return;
    const why = unsafeScalar(lib, text, key);
    if (why !== undefined) problems.push(`${rel}: ${where} ${JSON.stringify(text)} ${why}`);
  };
  const framework = coreKeys(lib, path.join(input.versionRoot, "model-mappings", `${target}.yml`));
  for (const item of frontmatterItems(doc)) {
    const name = textOf(item["item"]) ?? "";
    const key = textOf(item["key"]);
    scalar(`the key of the frontmatter item ${name}`, key, true);
    const expected = framework.get(name);
    if (expected === undefined) {
      problems.push(
        `${rel}: the frontmatter item ${name} is not one the framework mapping of ${target} declares, so an organization mapping cannot give it a key`,
      );
    } else if (key !== undefined && key !== expected) {
      problems.push(
        `${rel}: the frontmatter item ${name} uses the key ${JSON.stringify(key)}; the framework mapping of ${target} uses ${JSON.stringify(expected)}, which an organization mapping cannot change`,
      );
    }
    const domain = item["domain"];
    if (isNode(domain))
      for (const value of listOf(domain["values"])) scalar(`a domain value of ${name}`, value);
    const projection = item["projection"];
    if (isNode(projection))
      for (const [rung, value] of Object.entries(projection))
        scalar(`the projection of ${name} for ${rung}`, value);
  }
  if (isNode(doc))
    for (const offering of listOf(doc["offerings"]).filter(isNode))
      scalar(
        `the native-value of offering ${textOf(offering["id"]) ?? ""}`,
        offering["native-value"],
      );
  return problems;
}
