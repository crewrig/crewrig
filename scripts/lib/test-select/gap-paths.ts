// gap-paths.ts — the pull-request `paths:` of one capability in the reference text (spec 0325 R21, #2431, #2599). Pure:
// the text, the capability id and an edit go in; the new text comes out, or undefined when the text holds no such
// capability. A path the glob gap listing generated carries the trailing comment `# gap` on its own line; a path without
// it is hand-declared, and no edit here ever adds, removes, marks or unmarks one. The layouts are the generated ones: the
// capability's `paths:` at 4 spaces, or a pull-request trigger's own `paths:` at 8 spaces. A list runs on past its comments
// and blank lines, and ends at the first key line; the comments of a list stay where they are.

/** The trailing comment that marks a generated path. */
export const GAP_MARK = "# gap";

/** One item of the list: its line index, its glob and whether it carries the mark. */
export interface PathItem {
  line: number;
  glob: string;
  marked: boolean;
}

/** The effective pull-request list of a capability: its key line, its items in file order, and the last item's line. */
export interface PathList {
  key: number;
  items: PathItem[];
  /** The index of the last line of the list (its last item, or the key when it has none). */
  last: number;
}

/** An edit of a list: the marked items to remove (by line index) and the marked globs to insert before a line. */
export interface ListEdit {
  drop: readonly number[];
  insert: readonly { before: number; glob: string }[];
}

const indentOf = (line: string): number => line.length - line.trimStart().length;
const isItem = (line: string): boolean => /^\s*- /.test(line);
const isBlankOrComment = (line: string): boolean => /^\s*(#.*)?$/.test(line);

/** The glob of an item line: its quoted or bare value, without the dash and the trailing comment. */
export function globOf(line: string): string {
  const raw = line.trim().slice(2).trim();
  const quoted = /^(["'])(.*?)\1/.exec(raw);
  if (quoted) return quoted[2] as string;
  return raw.replace(/\s+#.*$/, "").trim();
}

/** True when the item line carries the `# gap` mark at its end. */
export const isMarkedLine = (line: string): boolean => /\s#\s*gap\s*$/.test(line);

/** The index of the last line of the list under the key line `key` (its last item, or `key` when it has none). */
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
    const hasItems = key !== undefined && listEnd(lines, key) > key;
    if (key !== undefined && hasItems) chosen = key;
  }
  return chosen;
}

/** The effective pull-request list of capability `id` in `text`, or undefined when the text has no such list. */
export function pathListOf(text: string, id: string): PathList | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === `  - id: ${id}`);
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && !/^ {2}- id: /.test(lines[end] ?? "")) end += 1;
  const key = effectiveKey(lines, start, end);
  if (key === undefined) return undefined;
  const last = listEnd(lines, key);
  const items: PathItem[] = [];
  for (let i = key + 1; i <= last; i++) {
    const line = lines[i] ?? "";
    if (isItem(line)) items.push({ line: i, glob: globOf(line), marked: isMarkedLine(line) });
  }
  return { key, items, last };
}

/**
 * The text with `edit` applied to the effective pull-request list of `id`, or undefined when `id` has none. A dropped
 * line is one of the list's marked items; an inserted glob is written as a marked item, at the indentation of the list's
 * first item. Lines are placed by their original index, so the inserts of one line keep the order they were given in.
 */
export function editList(text: string, id: string, edit: ListEdit): string | undefined {
  const lines = text.split("\n");
  const list = pathListOf(text, id);
  if (list === undefined) return undefined;
  for (const d of edit.drop) {
    const item = list.items.find((it) => it.line === d);
    if (item === undefined || !item.marked)
      throw new Error(`${id}: line ${d + 1} is not a marked path of the list`);
  }
  for (const ins of edit.insert)
    if (/["'\n]/.test(ins.glob)) throw new Error(`${id}: the glob ${ins.glob} holds a quote`);
  const first = list.items[0];
  const indent =
    first !== undefined ? indentOf(lines[first.line] ?? "") : indentOf(lines[list.key] ?? "") + 2;
  const drop = new Set(edit.drop);
  const out: string[] = [];
  const bucket = (at: number): void => {
    for (const ins of edit.insert)
      if (ins.before === at) out.push(`${" ".repeat(indent)}- "${ins.glob}" ${GAP_MARK}`);
  };
  for (let i = 0; i < lines.length; i++) {
    bucket(i);
    if (!drop.has(i)) out.push(lines[i] as string);
  }
  bucket(lines.length);
  return out.join("\n");
}

/**
 * The text with `glob` added to the end of the effective pull-request list of `id` as a generated path (the mark
 * included), or undefined when the text holds no such capability. A list with no pull-request paths throws.
 */
export function addMarked(text: string, id: string, glob: string): string | undefined {
  if (!text.split("\n").includes(`  - id: ${id}`)) return undefined;
  const list = pathListOf(text, id);
  if (list === undefined) throw new Error(`${id}: no pull-request paths to add to`);
  return editList(text, id, { drop: [], insert: [{ before: list.last + 1, glob }] });
}

/**
 * Where each generated glob goes. `news` are the globs to add, in plan order; `order` is the index of a glob in the full
 * plan, or undefined when the full plan does not hold it. A new glob with an index goes before the first kept marked item
 * (in file order) whose index is greater, else after the last kept marked item with an index. A glob without an index,
 * which the full plan does not hold (the fallback of spec 0325 R21), goes after the last kept marked item of the list,
 * else at the end of the list. Every member of a shard group gets the same answer, since the members share the list.
 */
export function placeMarked(
  list: PathList,
  drop: ReadonlySet<number>,
  news: readonly string[],
  order: (glob: string) => number | undefined,
): { before: number; glob: string }[] {
  const kept = list.items.filter((it) => it.marked && !drop.has(it.line));
  const placed: { before: number; glob: string }[] = [];
  const afterLast = (): number =>
    kept.length > 0 ? (kept[kept.length - 1] as PathItem).line + 1 : list.last + 1;
  for (const glob of news) {
    const k = order(glob);
    let before: number;
    if (k === undefined) before = afterLast();
    else {
      const successor = kept.find((it) => {
        const o = order(it.glob);
        return o !== undefined && o > k;
      });
      const predecessor = kept.filter((it) => {
        const o = order(it.glob);
        return o !== undefined && o < k;
      });
      if (successor !== undefined) before = successor.line;
      else if (predecessor.length > 0)
        before = (predecessor[predecessor.length - 1] as PathItem).line + 1;
      else before = afterLast();
    }
    placed.push({ before, glob });
  }
  return placed;
}
