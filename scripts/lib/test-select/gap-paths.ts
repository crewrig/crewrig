// gap-paths.ts — edits the pull-request `paths:` of one capability in the reference text (#2431, PR 1). Pure: the text,
// the capability id and the globs to add and to remove go in; the new text comes out, or undefined when the text holds
// no such capability. The layouts are the generated ones: the capability's `paths:` at 4 spaces, or a pull-request
// trigger's own `paths:` at 8 spaces. A list runs on past its comments and blank lines (the generated lists carry
// comments), and ends at the first key line. Added items are double-quoted; an existing item is matched with or without
// quotes, and the comments of the list stay where they are.

export interface PathEdit {
  add: readonly string[];
  remove: readonly string[];
}

const indentOf = (line: string): number => line.length - line.trimStart().length;
const isItem = (line: string): boolean => /^\s*- /.test(line);
const isBlankOrComment = (line: string): boolean => /^\s*(#.*)?$/.test(line);

/**
 * The index of the last item of the list under the key line `key`, or `key` when it has none. Items are the lines
 * indented deeper than the key that start with a dash; comments and blank lines inside the list do not end it.
 */
function listEnd(lines: readonly string[], key: number): number {
  const keyIndent = indentOf(lines[key] ?? "");
  let last = key;
  for (let i = key + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (isBlankOrComment(line)) continue;
    if (!isItem(line) || indentOf(line) <= keyIndent) break;
    last = i;
  }
  return last;
}

/** The number of items of the list under the key line `key`. */
function itemCount(lines: readonly string[], key: number): number {
  const end = listEnd(lines, key);
  let n = 0;
  for (let i = key + 1; i <= end; i++) if (isItem(lines[i] ?? "")) n += 1;
  return n;
}

/**
 * The key of the effective pull-request `paths:` in the block [start, end): the last pull-request trigger's own key
 * (8 spaces) when it has items, else the capability's key (4 spaces) for a pull-request trigger without its own. Undefined
 * when no pull-request trigger has paths.
 */
function effectiveKey(lines: readonly string[], start: number, end: number): number | undefined {
  let capKey: number | undefined;
  for (let i = start; i < end; i++) if (/^ {4}paths:\s*$/.test(lines[i] ?? "")) capKey = i;
  let chosen: number | undefined;
  for (let i = start; i < end; i++) {
    if (!/^ {6}- on: pull-request\s*$/.test(lines[i] ?? "")) continue;
    let stop = i + 1;
    while (stop < end && !/^ {6}- /.test(lines[stop] ?? "") && !/^ {0,4}\S/.test(lines[stop] ?? ""))
      stop += 1;
    let own: number | undefined;
    for (let k = i + 1; k < stop; k++) if (/^ {8}paths:\s*$/.test(lines[k] ?? "")) own = k;
    const key = own ?? capKey;
    if (key !== undefined && itemCount(lines, key) > 0) chosen = key;
  }
  return chosen;
}

/** The text of a list item without its dash and quotes. */
function valueOf(line: string): string {
  const raw = line.trim().slice(2).trim();
  const quoted = /^(["'])(.*)\1$/.exec(raw);
  return quoted ? (quoted[2] as string) : raw;
}

/** The new text of capability `id` with `edit` applied to its pull-request `paths:`, or undefined when `id` is absent. */
export function editPaths(text: string, id: string, edit: PathEdit): string | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === `  - id: ${id}`);
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && !/^ {2}- id: /.test(lines[end] ?? "")) end += 1;
  const key = effectiveKey(lines, start, end);
  if (key === undefined) throw new Error(`${id}: no pull-request paths: to edit`);
  for (const g of edit.add)
    if (/["'\n]/.test(g)) throw new Error(`${id}: the glob ${g} holds a quote`);
  const last = listEnd(lines, key);
  const body = lines.slice(key + 1, last + 1);
  const removing = new Set(edit.remove);
  const kept = body.filter((l) => !(isItem(l) && removing.has(valueOf(l))));
  const firstItem = body.find(isItem);
  const indent =
    firstItem !== undefined
      ? " ".repeat(indentOf(firstItem))
      : " ".repeat(indentOf(lines[key] ?? "") + 2);
  const added = edit.add.map((g) => `${indent}- "${g}"`);
  return [...lines.slice(0, key + 1), ...kept, ...added, ...lines.slice(last + 1)].join("\n");
}
