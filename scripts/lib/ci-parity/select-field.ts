// select-field.ts — the optional `select` key of a capability (spec 0325 R1, R4): its validation and its reading.
//
// A capability may carry `select: {mode: shadow, reads: [<glob>, ...]}`. The reference reader (reference-read.ts,
// readReference) refuses a `select` that is not a mapping, carries a key other than mode and reads, has no `reads:`
// key (`reads: []` is allowed; no default is inherited from `paths:`), has a mode other than shadow (`closure` is
// refused, spec 0325 R17; a grant is an amendment under R18), or has a glob glob-engine does not support. The build
// ignores the key. Flow style (`select: {mode: shadow, reads: []}`) parses like the block form.

import { globToRegExp } from "../glob-engine.ts";
import { get, keys, render, resolve, YqMap, YqSeq, type YqNode } from "../yq-accessors/index.ts";

const ACCEPTED_KEYS = ["mode", "reads"];

const isBlank = (n: YqNode): boolean => n === null || n instanceof YqMap || n instanceof YqSeq;

/** A scalar node rendered as text; "" for an absent key, a collection or a null. */
function scalarText(n: YqNode): string {
  const v = resolve(n);
  return isBlank(v) ? "" : render(v);
}

/** The problems of one `reads` value: a list of supported, non-empty globs. */
function readsProblems(node: YqNode): string[] {
  const list = resolve(node);
  if (!(list instanceof YqSeq))
    return ["select.reads must be a list of globs (reads: [] for none)"];
  const out: string[] = [];
  list.items.forEach((raw, k) => {
    const text = scalarText(raw);
    if (text === "") {
      out.push(`select.reads entry ${k + 1} must be a non-empty glob string`);
      return;
    }
    try {
      globToRegExp(text);
    } catch (e) {
      out.push(`select.reads entry ${k + 1}: ${(e as Error).message}`);
    }
  });
  return out;
}

/**
 * The problems of a capability's `select` key, one message each; empty when the capability has no `select`
 * or a valid one. `cap` is the capability mapping.
 */
export function selectProblems(cap: YqNode): string[] {
  const top = resolve(cap);
  if (!(top instanceof YqMap)) return [];
  const capKeys = keys(top);
  if (!capKeys.includes("select")) return [];
  if (capKeys.filter((k) => k === "select").length > 1)
    return ["select is declared twice; keep one select key"];
  const sel = resolve(get(top, ["select"]));
  if (!(sel instanceof YqMap))
    return ["select must be a mapping with mode: shadow and a reads: list"];
  const selKeys = keys(sel);
  const problems = selKeys
    .filter((k) => !ACCEPTED_KEYS.includes(k))
    .map((k) => `select has an unknown key '${k}' (accepted: mode, reads)`);
  if (!selKeys.includes("mode")) {
    problems.push("select must carry mode: shadow");
  } else {
    const mode = scalarText(get(sel, ["mode"]));
    if (mode === "closure")
      problems.push(
        "select.mode closure is refused: no tier grants the closure authority (spec 0325 R17); a grant is an amendment under R18; use mode: shadow",
      );
    else if (mode !== "shadow") problems.push(`select.mode must be shadow, not '${mode}'`);
  }
  if (!selKeys.includes("reads")) {
    problems.push(
      "select must carry a reads: key (reads: [] when the capability reads no repository data beyond its imports)",
    );
  } else {
    problems.push(...readsProblems(get(sel, ["reads"])));
  }
  return problems;
}

/** The valid `select` of a capability: its reads globs. */
export interface SelectRecord {
  reads: string[];
}

/**
 * The `select` of every capability of a reference document, by id: undefined for a capability with no
 * `select`. The document is assumed valid (readReference refused the invalid ones).
 */
export function readSelectFields(doc: YqNode): Map<string, SelectRecord | undefined> {
  const out = new Map<string, SelectRecord | undefined>();
  const caps = resolve(get(doc, ["capabilities"]));
  if (!(caps instanceof YqSeq)) return out;
  for (const raw of caps.items) {
    const c = resolve(raw);
    if (!(c instanceof YqMap)) continue;
    const id = scalarText(get(c, ["id"]));
    const sel = keys(c).includes("select") ? resolve(get(c, ["select"])) : null;
    if (!(sel instanceof YqMap)) {
      out.set(id, undefined);
      continue;
    }
    const reads = resolve(get(sel, ["reads"]));
    out.set(id, {
      reads: reads instanceof YqSeq ? reads.items.map((i) => scalarText(i)) : [],
    });
  }
  return out;
}
