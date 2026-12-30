// metadata.ts — the front matter rules of `author check` for one component source (spec 0320 R12 (a), (d) and (f)): the
// description cap of an agent or a command (a skill's cap is the lint's, spec 0293 R3, run by the quality check), the
// `metadata.model` profile of an agent (the fork-mode checker of spec 0195 R23 to R25, handed the source text and no
// file), the SemVer MAJOR.MINOR.PATCH of `metadata.provenance.version`, for every type when the key is present, and the
// `not-built` error of a component that `build` skips for want of a name (the question that `build` asks, tiers.ts).

import { checkSource } from "../../governance/agent-profiles.ts";
import { AgentProfilesError } from "../../governance/agent-profiles-yq.ts";
import { MAX_DESCRIPTION_CHARS, readDescription } from "../../governance/description-length.ts";
import { firstLine } from "../../first-line.ts";
import { hasNoName } from "../../build-components/tiers.ts";
import type { SourceDoc } from "../../build-components/types.ts";
import type { YamlNamespace } from "../../skill-quality/types.ts";
import type { Component } from "./components.ts";
import type { Finding } from "./output.ts";

export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const NOT_BUILT_MESSAGE =
  "build skips this component because it reads no name in it; give it a non-empty name in a closed front matter block (between two --- lines) that parses as YAML.";

/** The object at `key` of `parent`, or undefined when it is absent or not an object. */
function objectAt(parent: unknown, key: string): Record<string, unknown> | undefined {
  if (typeof parent !== "object" || parent === null) return undefined;
  const value = (parent as Record<string, unknown>)[key];
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

/** `metadata.provenance.version` of a parsed front matter, or undefined when a level is absent. */
export function provenanceVersion(front: Record<string, unknown> | null): unknown {
  return objectAt(objectAt(front, "metadata"), "provenance")?.["version"];
}

function error(file: string, rule: string, message: string): Finding {
  return { severity: "error", file, rule, message };
}

/**
 * The `not-built` finding of a component whose source `build` reads no name in (spec 0320 R12 (f)), or none. `source` is
 * read by the build's reader, so the question is the one `build` asks; the finding is beside the other findings.
 */
export function notBuiltFindings(component: Component, source: SourceDoc): Finding[] {
  return hasNoName(source) ? [error(component.file, "not-built", NOT_BUILT_MESSAGE)] : [];
}

/** The front matter findings of one component source whose text is `text` and whose parsed front matter is `front`. */
export function frontFindings(
  component: Component,
  text: string,
  front: Record<string, unknown> | null,
  yaml: YamlNamespace,
): Finding[] {
  const file = component.file;
  const out: Finding[] = [];
  if (component.type !== "skill") {
    const description = readDescription(text, yaml);
    const length = description === null ? 0 : [...description.trim()].length;
    if (length > MAX_DESCRIPTION_CHARS) {
      out.push(
        error(
          file,
          "description-length",
          `description is ${length} characters; the cap is ${MAX_DESCRIPTION_CHARS}`,
        ),
      );
    }
  }
  if (component.type === "agent") {
    const fail = (id: string, message: string): void => {
      out.push(error(file, "metadata-model", `${id} ${message}`));
    };
    try {
      checkSource(file, text, fail);
    } catch (caught) {
      if (!(caught instanceof AgentProfilesError)) throw caught;
      out.push(error(file, "metadata-model", firstLine(caught.message)));
    }
  }
  const version = provenanceVersion(front);
  if (version !== undefined && (typeof version !== "string" || !SEMVER.test(version))) {
    out.push(
      error(
        file,
        "provenance-version",
        typeof version === "string"
          ? `metadata.provenance.version "${version}" is not a SemVer MAJOR.MINOR.PATCH`
          : "metadata.provenance.version is not a string holding a SemVer MAJOR.MINOR.PATCH",
      ),
    );
  }
  return out;
}
