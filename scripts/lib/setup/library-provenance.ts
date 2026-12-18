// library-provenance.ts — the configuration a recompile of the shipped `library` tier is built with (spec 0315 R22;
// plan of issue #2234, step 19a). A two-root `setup` recompiles `library` from the `artifacts/library/` sources of the
// version root when the organization mapping declares something, and that recompile must keep the provenance the
// framework built the tier with: the organization's `crewrig.config.toml` is never read for `library` (it would
// reroute CrewRig's feedback to the organization), and the archive ships no configuration of its own.
//
// The keys are the framework's configuration names (ADR-0022 surface 3), `CANONICAL_REPO` and `FEEDBACK_REPO`. Each
// `${KEY}` of a library source takes the value that the same provenance field holds in the source's compiled
// counterpart in the version root's `dist/library` for the selected CLI. The recovery fails closed, before any
// install: a key used outside a provenance field, a field that is not a whole placeholder, a value that cannot be
// recovered, or two values for one key, each raise `LibraryProvenanceError` naming the key and the file. Any other
// `${...}` (a template literal of a script) is not a key and is left alone.

import fs from "node:fs";
import path from "node:path";

import type { Config, Placeholder } from "../build-components/types.ts";
import { escapeControl } from "../escape-control.ts";
import type { YamlText } from "../yaml-text.ts";
import type { Cli } from "./context.ts";
import { stagingRoot } from "./tier-build.ts";

/** The framework's configuration names, upper-cased as `loadConfig` registers them. */
export const LIBRARY_CONFIG_KEYS: readonly string[] = ["CANONICAL_REPO", "FEEDBACK_REPO"];

/** The authored provenance fields a placeholder may fill (`provenance.ts` of the build resolves exactly these). */
const FIELDS = ["version", "canonical", "feedback"] as const;
type Field = (typeof FIELDS)[number];

const PROVENANCE = ["metadata", "provenance"] as const;

/** A refusal of the recovery; the message names the key and the file. */
export class LibraryProvenanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibraryProvenanceError";
  }
}

/** Every regular file under `root`, as sorted forward-slash paths relative to it. */
function filesUnder(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, rel), {
    withFileTypes: true,
  })) {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesUnder(root, child));
    else if (entry.isFile()) out.push(child);
  }
  return out.sort();
}

/** The leading frontmatter text (between the first two `---` lines), or undefined. */
function frontmatterOf(text: string): string | undefined {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return undefined;
  const close = lines.indexOf("---", 1);
  return close < 0 ? undefined : lines.slice(1, close).join("\n");
}

const occurrences = (text: string, key: string): number => text.split(`\${${key}}`).length - 1;

/** The compiled counterpart of a component source, relative to the CLI's `dist/library` root; undefined otherwise. */
export function counterpartOf(rel: string): string | undefined {
  const skill = /^skills\/([^/]+)\/SKILL\.md$/.exec(rel);
  if (skill !== null) return `skills/${skill[1]}/SKILL.md`;
  const agent = /^agents\/([^/]+)\/AGENT\.md$/.exec(rel);
  if (agent !== null) return `agents/${agent[1]}.md`;
  return undefined;
}

/** The provenance fields of a compiled file: its YAML carrier, else its one-line comment marker. */
function compiledFields(yaml: YamlText, text: string): Partial<Record<Field, string>> {
  const fields: Partial<Record<Field, string>> = {};
  const fm = frontmatterOf(text);
  const doc = fm === undefined ? null : yaml.parse(`${fm}\n`);
  if (yaml.has(doc, [...PROVENANCE])) {
    for (const field of FIELDS) {
      if (yaml.has(doc, [...PROVENANCE, field]))
        fields[field] = yaml.alt(doc, [...PROVENANCE, field]);
    }
    return fields;
  }
  const marker = /crewrig-provenance:([^\n]*)/.exec(text);
  for (const match of (marker?.[1] ?? "").matchAll(/([a-z]+)="([^"]*)"/g)) {
    const field = FIELDS.find((name) => name === match[1]);
    if (field !== undefined) fields[field] = match[2] ?? "";
  }
  return fields;
}

/** One provenance field of a library source that holds a key. */
export interface KeyUse {
  readonly key: string;
  readonly field: Field;
  readonly source: string;
}

/** The uses of the keys in one source file; throws when a key sits anywhere else than a whole provenance value. */
export function keyUsesOf(yaml: YamlText, rel: string, text: string): KeyUse[] {
  const shown = `artifacts/library/${rel}`;
  const uses: KeyUse[] = [];
  const fm = counterpartOf(rel) === undefined ? undefined : frontmatterOf(text);
  const doc = fm === undefined ? null : yaml.parse(`${fm}\n`);
  for (const key of LIBRARY_CONFIG_KEYS) {
    const total = occurrences(text, key);
    if (total === 0) continue;
    let inFields = 0;
    for (const field of FIELDS) {
      const value = yaml.alt(doc, [...PROVENANCE, field]);
      const count = occurrences(value, key);
      if (count === 0) continue;
      if (value !== `\${${key}}`) {
        throw new LibraryProvenanceError(
          `metadata.provenance.${field} of ${shown} is not the whole placeholder \${${key}}, so its value cannot be recovered`,
        );
      }
      inFields += count;
      uses.push({ key, field, source: rel });
    }
    if (inFields !== total) {
      throw new LibraryProvenanceError(
        `\${${key}} appears in ${shown} outside a metadata.provenance field, so its value cannot be recovered`,
      );
    }
  }
  return uses;
}

/**
 * The configuration of a recompile of `library` for `cli`: one placeholder per key that a library source uses, with
 * the value recovered from the version root's compiled tier. `yaml` reads the frontmatters.
 *
 * @throws LibraryProvenanceError naming the key and the file when a value cannot be recovered or is ambiguous.
 */
export function libraryConfig(versionRoot: string, cli: Cli, yaml: YamlText): Config {
  const sources = path.join(versionRoot, "artifacts", "library");
  const compiled = stagingRoot(versionRoot, cli, "library");
  const values = new Map<string, Set<string>>();
  for (const rel of fs.existsSync(sources) ? filesUnder(sources) : []) {
    for (const use of keyUsesOf(yaml, rel, fs.readFileSync(path.join(sources, rel), "utf8"))) {
      const counterpart = path.join(compiled, ...(counterpartOf(use.source) ?? "").split("/"));
      const text = fs.existsSync(counterpart) ? fs.readFileSync(counterpart, "utf8") : "";
      const value = compiledFields(yaml, text)[use.field] ?? "";
      if (value === "") {
        throw new LibraryProvenanceError(
          `\${${use.key}} of artifacts/library/${use.source} (metadata.provenance.${use.field}) has no value in its compiled counterpart ${escapeControl(counterpart)}`,
        );
      }
      values.set(use.key, (values.get(use.key) ?? new Set()).add(value));
    }
  }
  const placeholders: Placeholder[] = [];
  for (const key of LIBRARY_CONFIG_KEYS) {
    const found = [...(values.get(key) ?? [])];
    if (found.length > 1) {
      throw new LibraryProvenanceError(
        `\${${key}} has two values in the compiled library tier (${found.map(escapeControl).join(", ")})`,
      );
    }
    if (found.length === 1) placeholders.push({ key, value: found[0] ?? "" });
  }
  const canonical = placeholders.find((p) => p.key === "CANONICAL_REPO");
  return { placeholders, canonicalRepo: canonical?.value ?? "" };
}
