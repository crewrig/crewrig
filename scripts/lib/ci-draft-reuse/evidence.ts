// evidence.ts: the draft evidence of .github/workflows/build.yml (spec 0287 R38, issue #2492), its grammars,
// its encoder and its parser.
//
// Imported by scripts/ci-draft-reuse.ts (never run directly). encodeEvidence() builds the one workflow command line
// that the draft run writes, `::notice title=ci-draft-evidence::<json>`. parseEvidence() reads back the message of
// that annotation. The message is data: it is parsed as JSON and each field is checked against its grammar before
// use. Both throw on a refusal; the caller decides what a refusal means (the evidence step fails, or the candidate
// run is skipped).

export const EVIDENCE_TITLE = "ci-draft-evidence";
/** The version of the evidence object (R38): any other value is refused. */
export const EVIDENCE_VERSION = 1;
/** The longest evidence line the encoder writes (R38), in bytes, after the message escapes. */
export const LINE_MAX_BYTES = 4096;

/** A commit or tree SHA: 40 (SHA-1) to 64 (SHA-256) lowercase hexadecimal digits. */
export const SHA_GRAMMAR = /^[0-9a-f]{40,64}$/;
/**
 * The `selected` output of pr-scope (R28): empty, `all`, or a comma-delimited list framed by one leading and one
 * trailing comma, `,<id>,...,`, the ids being `[a-z0-9-]+`. A bare `,` is the list with no id.
 */
export const SELECTED_GRAMMAR = /^(|all|,([a-z0-9-]+,)*)$/;
/** A run id as the API writes it: a positive decimal integer without a leading zero. */
export const RUN_ID_GRAMMAR = /^[1-9][0-9]*$/;

export interface EvidenceFields {
  readonly head: string;
  readonly tree: string;
  readonly selected: string;
}

export interface Evidence extends EvidenceFields {
  readonly v: typeof EVIDENCE_VERSION;
  readonly tier: "draft";
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The field grammars shared by the encoder and the parser. The refusal names the field. */
function checkFields(f: EvidenceFields): void {
  if (!SHA_GRAMMAR.test(f.head)) throw new Error("head is not a 40 to 64 hexadecimal SHA");
  if (!SHA_GRAMMAR.test(f.tree)) throw new Error("tree is not a 40 to 64 hexadecimal SHA");
  if (!SELECTED_GRAMMAR.test(f.selected))
    throw new Error("selected is not the selection grammar of spec 0287 R28");
}

/** The workflow command escapes of a message: `%` first, then CR and LF. */
function escapeMessage(text: string): string {
  return text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

/**
 * The one evidence line of a draft run (spec 0287 R38), without its newline. The object is serialised by
 * JSON.stringify from checked fields, then escaped for a workflow command message. Throws when a field fails its
 * grammar or when the line exceeds LINE_MAX_BYTES, so the evidence step fails and writes nothing.
 */
export function encodeEvidence(fields: EvidenceFields): string {
  checkFields(fields);
  const json = JSON.stringify({
    v: EVIDENCE_VERSION,
    tier: "draft",
    head: fields.head,
    tree: fields.tree,
    selected: fields.selected,
  });
  const line = `::notice title=${EVIDENCE_TITLE}::${escapeMessage(json)}`;
  const bytes = Buffer.byteLength(line, "utf8");
  if (bytes > LINE_MAX_BYTES)
    throw new Error(`the evidence line is ${bytes} bytes, the limit is ${LINE_MAX_BYTES}`);
  return line;
}

/**
 * The evidence object of an annotation message (spec 0287 R38). Exactly the fields v, tier, head, tree and selected;
 * v 1; tier draft; head, tree and selected checked against their grammars. Throws on any other shape.
 */
export function parseEvidence(message: string): Evidence {
  let doc: unknown;
  try {
    doc = JSON.parse(message);
  } catch {
    throw new Error("the evidence is not JSON");
  }
  if (!isRecord(doc)) throw new Error("the evidence is not an object");
  if (Object.keys(doc).sort().join(",") !== "head,selected,tier,tree,v")
    throw new Error("the evidence has fields other than v, tier, head, tree and selected");
  if (doc["v"] !== EVIDENCE_VERSION)
    throw new Error(`the evidence version is not ${EVIDENCE_VERSION}`);
  if (doc["tier"] !== "draft") throw new Error("the evidence tier is not draft");
  const head = doc["head"];
  const tree = doc["tree"];
  const selected = doc["selected"];
  if (typeof head !== "string" || typeof tree !== "string" || typeof selected !== "string")
    throw new Error("a field of the evidence is not a string");
  checkFields({ head, tree, selected });
  return { v: EVIDENCE_VERSION, tier: "draft", head, tree, selected };
}
