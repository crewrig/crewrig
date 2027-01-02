// declarations.ts — the declarations of the organization extensions (spec 0332 R1 to R4): the file `extensions/org/crewrig-extensions.json`
// that says where the organization publishes its extensions, which assistants they support, which are forced on colleagues and
// what a workstation does with an extension that the lock no longer holds. The declarations are required once the organization
// holds an organization extension. Every finding here is a finding about the file as a whole, so it blocks `pack` and `lock`.

import fs from "node:fs";
import path from "node:path";

import { parseJson } from "../../../extension/json-ordered.ts";
import type { JsonValue } from "../../../extension/types.ts";
import { linkOn, symlinkFinding } from "../components.ts";
import type { Finding } from "../output.ts";
import { DECLARATIONS_FILE, regularFileAt } from "./model.ts";

/** The assistants of spec 0332 R2, the default list when the declarations name none. */
export const ASSISTANTS: readonly string[] = ["claude", "gemini", "copilot", "antigravity"];
/** The forges that the publication place may name (spec 0332 R1). */
const FORGES: readonly string[] = ["github", "gitlab", "gitea"];
/** The removal policies (spec 0332 R4). */
const POLICIES: readonly string[] = ["report", "ask", "auto"];
/** The members of the declarations (spec 0332 R1). */
const MEMBERS: readonly string[] = [
  "schemaVersion",
  "publication",
  "assistants",
  "forced",
  "removal",
];
/** The members of the publication place (spec 0332 R1). */
const PUBLICATION: readonly string[] = ["forge", "host", "repository"];
/** The members of the removal policy (spec 0332 R4). */
const REMOVAL: readonly string[] = ["default", "byName"];
/** A host name, with an optional port. */
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/i;

export interface Declarations {
  /** Whether the file exists (a link at its place is a finding, not a file). */
  readonly present: boolean;
  readonly findings: readonly Finding[];
}

/** Whether a parsed value is a JSON object (a Map, which keeps the member order). */
function isObjectValue(value: JsonValue | undefined): value is Map<string, JsonValue> {
  return value instanceof Map;
}

/** The error of one member of the declarations. */
function fail(message: string): Finding {
  return { severity: "error", file: DECLARATIONS_FILE, rule: "declarations", message };
}

/** An array of distinct strings from `allowed`, or the reason it is not one. */
function listOf(value: JsonValue, allowed: readonly string[], what: string): string | undefined {
  if (!Array.isArray(value) || value.length === 0) return `${what} must be a non-empty list`;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !allowed.includes(item)) {
      return `${what} holds a value that is not one of ${allowed.join(", ")}`;
    }
    if (seen.has(item)) return `${what} repeats ${item}`;
    seen.add(item);
  }
  return undefined;
}

/** The publication place: forge, host and repository, with two path segments on GitHub and Gitea and at least two on GitLab. */
function publicationFindings(value: JsonValue | undefined): Finding[] {
  if (!isObjectValue(value))
    return [fail("publication must be an object holding forge, host and repository")];
  const out: Finding[] = [];
  const extra = [...value.keys()].filter((key) => !PUBLICATION.includes(key));
  if (extra.length > 0)
    out.push(fail(`publication holds ${extra.join(", ")}, which the spec does not name`));
  const forge = value.get("forge");
  if (typeof forge !== "string" || !FORGES.includes(forge)) {
    out.push(fail(`publication.forge must be one of ${FORGES.join(", ")}`));
  }
  const host = value.get("host");
  if (typeof host !== "string" || !HOST.test(host))
    out.push(fail("publication.host must be a host name"));
  const repository = value.get("repository");
  if (typeof repository !== "string") {
    out.push(fail("publication.repository must be the repository path on the host"));
  } else {
    const segments = repository.split("/");
    const clean =
      segments.every((part) => part !== "" && part !== "." && part !== "..") &&
      !repository.includes("\\");
    if (!clean)
      out.push(
        fail("publication.repository must hold path segments and no empty, dot or backslash part"),
      );
    else if (forge === "gitlab" && segments.length < 2)
      out.push(fail("publication.repository must hold at least two segments on GitLab"));
    else if ((forge === "github" || forge === "gitea") && segments.length !== 2) {
      out.push(fail(`publication.repository must hold exactly two segments on ${forge}`));
    }
  }
  return out;
}

/** The removal policy: `default` and `byName`, each a policy of POLICIES (spec 0332 R4). */
function removalFindings(value: JsonValue | undefined): Finding[] {
  if (value === undefined) return [];
  if (!isObjectValue(value)) return [fail("removal must be an object")];
  const out: Finding[] = [];
  const extra = [...value.keys()].filter((key) => !REMOVAL.includes(key));
  if (extra.length > 0)
    out.push(fail(`removal holds ${extra.join(", ")}, which the spec does not name`));
  const dflt = value.get("default");
  if (dflt !== undefined && (typeof dflt !== "string" || !POLICIES.includes(dflt))) {
    out.push(fail(`removal.default must be one of ${POLICIES.join(", ")}`));
  }
  const byName = value.get("byName");
  if (byName !== undefined) {
    if (!isObjectValue(byName))
      out.push(fail("removal.byName must be an object from name to policy"));
    else {
      for (const [name, policy] of byName) {
        if (typeof policy !== "string" || !POLICIES.includes(policy)) {
          out.push(fail(`removal.byName.${name} must be one of ${POLICIES.join(", ")}`));
        }
      }
    }
  }
  return out;
}

/**
 * The options of the check. `forcedUnheld: "ignore"` leaves out the one finding that a forced name nothing holds: the install reads the
 * lock and the directories, which a forced name of the lock may not have yet (spec 0334 R5). `author` keeps every finding.
 */
export interface DeclarationOptions {
  readonly forcedUnheld?: "report" | "ignore";
}

/**
 * The findings of the declarations file (spec 0332 R1 to R4). `extensionNames` holds the names of every organization extension:
 * a forced name that none holds is an error. `extensionsExist` says whether the declarations are required.
 */
export function declarationFindings(
  orgDir: string,
  extensionNames: ReadonlySet<string>,
  extensionsExist: boolean,
  options: DeclarationOptions = {},
): Declarations {
  const link = linkOn(orgDir, DECLARATIONS_FILE);
  if (link !== undefined) return { present: false, findings: [symlinkFinding(link)] };
  if (!regularFileAt(orgDir, DECLARATIONS_FILE)) {
    return {
      present: false,
      findings: extensionsExist
        ? [fail("is required once the organization holds an extension, and is missing")]
        : [],
    };
  }
  let doc: JsonValue;
  try {
    doc = parseJson(
      fs.readFileSync(path.join(orgDir, DECLARATIONS_FILE), "utf8"),
      DECLARATIONS_FILE,
    );
  } catch (error) {
    return {
      present: true,
      findings: [
        fail(`is not valid JSON: ${error instanceof Error ? error.message : String(error)}`),
      ],
    };
  }
  if (!isObjectValue(doc)) return { present: true, findings: [fail("must be a JSON object")] };
  const findings: Finding[] = [];
  const extra = [...doc.keys()].filter((key) => !MEMBERS.includes(key));
  if (extra.length > 0)
    findings.push(fail(`holds ${extra.join(", ")}, which the spec does not name`));
  if (doc.get("schemaVersion") !== 1) findings.push(fail("schemaVersion must be the number 1"));
  findings.push(...publicationFindings(doc.get("publication")));
  const assistants = doc.get("assistants");
  if (assistants !== undefined) {
    const reason = listOf(assistants, ASSISTANTS, "assistants");
    if (reason !== undefined) findings.push(fail(reason));
  }
  const forced = doc.get("forced");
  if (forced !== undefined) {
    if (!Array.isArray(forced)) findings.push(fail("forced must be a list of extension names"));
    else {
      for (const name of forced) {
        if (
          typeof name === "string" &&
          options.forcedUnheld === "ignore" &&
          !extensionNames.has(name)
        ) {
          continue;
        }
        if (typeof name !== "string" || !extensionNames.has(name)) {
          findings.push(
            fail(`forced names ${JSON.stringify(name)}, which no organization extension holds`),
          );
        }
      }
    }
  }
  findings.push(...removalFindings(doc.get("removal")));
  return { present: true, findings };
}

/** The publication place of the declarations (spec 0332 R1): the forge, the host (with its port when written) and the repository. */
export interface PublicationPlace {
  readonly forge: "github" | "gitlab" | "gitea";
  readonly host: string;
  readonly repository: string;
}

/**
 * The assistants the declarations name (spec 0332 R2), or undefined when the file names none, is absent, a link or unreadable.
 * Read only after `declarationFindings` has passed the file.
 */
export function readDeclaredAssistants(orgDir: string): readonly string[] | undefined {
  const doc = readDeclarationsDoc(orgDir);
  const list = doc?.get("assistants");
  if (!Array.isArray(list)) return undefined;
  return list.filter((item): item is string => typeof item === "string");
}

/**
 * The names the declarations force on colleagues (spec 0332 R3), or an empty list when the file names none, is absent, a link or unreadable.
 * Read only after `declarationFindings` has passed the file.
 */
export function readForcedNames(orgDir: string): readonly string[] {
  const list = readDeclarationsDoc(orgDir)?.get("forced");
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is string => typeof item === "string");
}

/** The parsed declarations of `orgDir`, or undefined when the file is absent, a link, unreadable or not an object. */
function readDeclarationsDoc(orgDir: string): Map<string, JsonValue> | undefined {
  if (linkOn(orgDir, DECLARATIONS_FILE) !== undefined) return undefined;
  if (!regularFileAt(orgDir, DECLARATIONS_FILE)) return undefined;
  try {
    const doc = parseJson(
      fs.readFileSync(path.join(orgDir, DECLARATIONS_FILE), "utf8"),
      DECLARATIONS_FILE,
    );
    return isObjectValue(doc) ? doc : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The publication place of the declarations of `orgDir`, or undefined when the file is absent, a link or unreadable. `publish` calls it
 * only after `declarationFindings` has passed the file, so the values it returns are the checked ones.
 */
export function readPublicationPlace(orgDir: string): PublicationPlace | undefined {
  if (linkOn(orgDir, DECLARATIONS_FILE) !== undefined) return undefined;
  if (!regularFileAt(orgDir, DECLARATIONS_FILE)) return undefined;
  let doc: JsonValue;
  try {
    doc = parseJson(
      fs.readFileSync(path.join(orgDir, DECLARATIONS_FILE), "utf8"),
      DECLARATIONS_FILE,
    );
  } catch {
    return undefined;
  }
  const place = isObjectValue(doc) ? doc.get("publication") : undefined;
  if (!isObjectValue(place)) return undefined;
  const forge = place.get("forge");
  const host = place.get("host");
  const repository = place.get("repository");
  if (
    typeof forge !== "string" ||
    !FORGES.includes(forge) ||
    typeof host !== "string" ||
    typeof repository !== "string"
  ) {
    return undefined;
  }
  return { forge: forge as PublicationPlace["forge"], host, repository };
}
