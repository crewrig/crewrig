// field-inventory.ts — the source fields `build` reads or validates, with their paths and the types the
// organization format reference documents (spec 0320 R6, R22 (e); delta-01 R22 (e)).
//
// The readers take their field paths from these constants: tiers.ts, provenance.ts, agent-tools.ts,
// resolve-arm.ts, emit-skills.ts, emit-commands.ts, emit-agents.ts and model-resolve/profile.ts (which
// imports this module from outside build-components). The generated reference is checked against
// FIELD_INVENTORY by scripts/lib/format-reference/divergence.ts. This module imports nothing, so loading
// it pulls in no other module and creates no import cycle.
//
// `type` is not here: no reader takes it, and the reference documents it as not read by `build`.
// profile.ts reads every entry of `metadata.model.tuning` generically, whatever its key; the five keys
// below are the ones the format admits and the reference documents, not a filter the build applies.

/** One source field: its dotted path, the path's segments, its last key and the documented type. */
export interface Field {
  /** The dotted path the reference writes, such as `metadata.model.intelligence`. */
  readonly path: string;
  /** The path split at its dots: the form the frontmatter readers take. */
  readonly segments: readonly string[];
  /** The last segment: the key of the field inside its mapping. */
  readonly key: string;
  /** The type the reference documents: `string`, `string[]`, `boolean`, `integer`, `number` or `mapping`. */
  readonly type: string;
}

function field(path: string, type: string): Field {
  const segments = path.split(".");
  return { path, segments, key: segments[segments.length - 1], type };
}

/** The mapping that holds the fields of `field`: its path without the last segment. */
function parentOf(of: Field): readonly string[] {
  return of.segments.slice(0, -1);
}

export const NAME = field("name", "string");
export const DESCRIPTION = field("description", "string");
export const METADATA = field("metadata", "mapping");
export const LICENSE = field("license", "string");
export const COMPATIBILITY = field("compatibility", "string");

export const CLAUDE_ALLOWED_TOOLS = field("claude.allowed-tools", "string[]");
export const CLAUDE_USER_INVOCABLE = field("claude.user-invocable", "boolean");
export const CLAUDE_DISABLE_MODEL_INVOCATION = field("claude.disable-model-invocation", "boolean");
export const CLAUDE_CONTEXT = field("claude.context", "string");
export const CLAUDE_AGENT = field("claude.agent", "string");

export const PROVENANCE_VERSION = field("metadata.provenance.version", "string");
export const PROVENANCE_CANONICAL = field("metadata.provenance.canonical", "string");
export const PROVENANCE_FEEDBACK = field("metadata.provenance.feedback", "string");

export const TOOLS = field("metadata.tools", "string[]");

export const MODEL_INTELLIGENCE = field("metadata.model.intelligence", "string");
export const MODEL_REASONING = field("metadata.model.reasoning", "string");
export const MODEL_SPECIALIZATION = field("metadata.model.specialization", "string");
export const MODEL_CONTEXT = field("metadata.model.context", "integer");
export const MODEL_SPEED = field("metadata.model.speed", "string");
export const MODEL_MODALITIES = field("metadata.model.modalities", "string[]");
export const MODEL_LOCALITY = field("metadata.model.locality", "string");
export const MODEL_TUNING = field("metadata.model.tuning", "mapping");
export const TUNING_TEMPERATURE = field("metadata.model.tuning.temperature", "number");
export const TUNING_TOP_P = field("metadata.model.tuning.top-p", "number");
export const TUNING_TOP_K = field("metadata.model.tuning.top-k", "integer");
export const TUNING_MAX_OUTPUT_TOKENS = field("metadata.model.tuning.max-output-tokens", "integer");
export const TUNING_MAX_TURNS = field("metadata.model.tuning.max-turns", "integer");

/** The mapping `metadata.provenance`, whose entries the build checks as a whole. Not an inventory entry. */
export const PROVENANCE_MAPPING: readonly string[] = parentOf(PROVENANCE_VERSION);

/** The mapping `metadata.model`, whose presence selects the capability profile. Not an inventory entry. */
export const MODEL_MAPPING: readonly string[] = parentOf(MODEL_INTELLIGENCE);

/** Every field `build` reads or validates, in the order the reference lists them. */
export const FIELD_INVENTORY: readonly Field[] = [
  NAME,
  DESCRIPTION,
  METADATA,
  LICENSE,
  COMPATIBILITY,
  CLAUDE_ALLOWED_TOOLS,
  CLAUDE_USER_INVOCABLE,
  CLAUDE_DISABLE_MODEL_INVOCATION,
  CLAUDE_CONTEXT,
  CLAUDE_AGENT,
  PROVENANCE_VERSION,
  PROVENANCE_CANONICAL,
  PROVENANCE_FEEDBACK,
  TOOLS,
  MODEL_INTELLIGENCE,
  MODEL_REASONING,
  MODEL_SPECIALIZATION,
  MODEL_CONTEXT,
  MODEL_SPEED,
  MODEL_MODALITIES,
  MODEL_LOCALITY,
  MODEL_TUNING,
  TUNING_TEMPERATURE,
  TUNING_TOP_P,
  TUNING_TOP_K,
  TUNING_MAX_OUTPUT_TOKENS,
  TUNING_MAX_TURNS,
];
