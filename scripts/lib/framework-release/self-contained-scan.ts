// self-contained-scan.ts — the scan of the self-contained check (spec 0318 R3 and R5; spec 0310 R20).
// findSelfContainedViolations selects the shipped set by archive path, reads each selected file, finds the CrewRig
// paths, the path runs of scripts, the repository files, the ADR references and the task forms in it, and returns
// the findings that no exemption hides, with the exemptions that match no token or whose count differs. The bundles of
// the extension staging (class bundled-entry) are exempt, and their first-party inputs are read as a second set.
// Nothing is read outside the list and the bundle inputs it is given. A test-select declaration comment (spec 0325
// R3) at the start of a line gives its repository paths no finding and no counted occurrence; any other one stays.

import path from "node:path";

import type { ShippedFile } from "./manifest.ts";
import { CHECKOUT_FORMS } from "./self-contained-forms.ts";
import { INTERIM_EXEMPTIONS, assertWellFormed, keyOf } from "./self-contained-exemptions.ts";
import { leavingSpecifiers } from "./self-contained-imports.ts";
import {
  ADR,
  FENCE,
  HEADING,
  LIST_ITEM,
  ORG_ARTIFACTS,
  REPO_FILE,
  REPO_PATH,
  SCRIPT_EXTENSIONS,
  SEGMENT_RUN,
  TABLE_ROW,
  TASK,
  TEMPLATE_RUN,
  VAULT_ROOT_AGENTS,
  VERSION_CACHE,
} from "./self-contained-patterns.ts";
import {
  bundledEntries,
  componentRoots,
  extensionTreeOf,
  isShipped,
  readShipped,
  rootOf,
} from "./self-contained-shipped.ts";
import {
  byteCompare,
  codeRanges,
  columnOf,
  compareFindings,
  isDeclaration,
  lineOf,
  lineStarts,
  runToken,
  sentenceRanges,
  stripDots,
  within,
} from "./self-contained-text.ts";
import type {
  Bundle,
  CheckResult,
  Context,
  CountMismatch,
  Exemption,
  Finding,
  Hit,
  Scope,
} from "./self-contained-types.ts";

/** Whether a token stands with its launcher form in the same sentence or list item (spec 0319 R11 (a)). */
function isPaired(token: string, scope: Scope): boolean {
  return CHECKOUT_FORMS.some((form) => form.token.test(token) && form.launcher.test(scope.text));
}

/** Whether a relative path of the skill root resolves to a file or a directory of the archive list. */
function resolvesIn(root: string, token: string, ctx: Context): boolean {
  const rel = token.replace(/\/+$/, "");
  const placeholder = /[<{*]/.exec(rel);
  if (placeholder !== null) {
    const prefix = `${root}/${rel.slice(0, placeholder.index)}`;
    return ctx.list.some((file) => file.startsWith(prefix));
  }
  return (
    ctx.archive.has(`${root}/${rel}`) || ctx.list.some((file) => file.startsWith(`${root}/${rel}/`))
  );
}

/**
 * The findings of one text file, before exemptions (spec 0318 R3). `root` is the component root that resolves a
 * bundled `scripts/` path; `importRoot` is the directory that a relative import must stay in (the component root, or
 * the tree of an extension, or the extension directory of a bundle input).
 */
function scanText(
  file: string,
  text: string,
  root: string | undefined,
  importRoot: string | undefined,
  ctx: Context,
): Hit[] {
  const lines = text.split("\n");
  const fenced: boolean[] = [];
  let open = false;
  for (const line of lines) {
    if (FENCE.test(line)) {
      fenced.push(true);
      open = !open;
    } else {
      fenced.push(open);
    }
  }
  // A list item runs from its marker to the next blank line, item, table row, heading or fence.
  const group = new Array<string | undefined>(lines.length);
  const groupText = new Map<string, string>();
  for (let start = 0; start < lines.length; start += 1) {
    const line = lines[start] ?? "";
    if (fenced[start] || TABLE_ROW.test(line) || !LIST_ITEM.test(line)) continue;
    let end = start + 1;
    while (
      end < lines.length &&
      !fenced[end] &&
      (lines[end] ?? "").trim() !== "" &&
      !LIST_ITEM.test(lines[end] ?? "") &&
      !TABLE_ROW.test(lines[end] ?? "") &&
      !HEADING.test(lines[end] ?? "")
    ) {
      end += 1;
    }
    const key = `item:${start}`;
    groupText.set(key, lines.slice(start, end).join("\n"));
    for (let index = start; index < end; index += 1) group[index] = key;
  }
  const scopeAt = (index: number, offset: number): Scope => {
    const line = lines[index] ?? "";
    if (fenced[index]) return { key: `L${index}`, text: line };
    const key = group[index];
    if (key !== undefined) return { key, text: groupText.get(key) ?? line };
    if (TABLE_ROW.test(line)) return { key: `L${index}`, text: line };
    const ranges = sentenceRanges(line);
    const found = ranges.findIndex(([, end]) => offset < end);
    const range = ranges[found === -1 ? ranges.length - 1 : found] ?? [0, line.length];
    return { key: `L${index}:${found}`, text: line.slice(range[0], range[1]) };
  };
  const hits: Hit[] = [];
  const starts = lineStarts(text);
  /**
   * One CrewRig path at a line and column, after its leading `./` and `../` segments are stripped: the
   * organization artifacts, the bundled scripts/ resolution and the launcher pairing are not findings.
   */
  const flagPath = (token: string, index: number, at: number): void => {
    const head = stripDots(token);
    const bare = head.replace(/\/+$/, "");
    if (bare === ORG_ARTIFACTS || bare.startsWith(`${ORG_ARTIFACTS}/`)) return;
    const bundled = bare.split("/")[0] === "scripts";
    if (bundled && root !== undefined && resolvesIn(root, bare, ctx)) return;
    // The scope is read only for a path a checkout form names: a long line of many paths is not re-read per path.
    if (CHECKOUT_FORMS.some((form) => form.token.test(head)) && isPaired(head, scopeAt(index, at)))
      return;
    hits.push({ line: index + 1, column: at, token, rule: "repo-path" });
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const line1 = index + 1;
    const spans: Array<readonly [number, number]> = [];
    for (const match of line.matchAll(REPO_PATH)) {
      const at = match.index ?? 0;
      spans.push([at, at + (match[0] ?? "").length]);
      if (!isDeclaration(file, line)) flagPath((match[0] ?? "").replace(/\.+$/, ""), index, at);
    }
    const vault: Array<readonly [number, number]> = [];
    for (const match of line.matchAll(VAULT_ROOT_AGENTS)) {
      const at = match.index ?? 0;
      vault.push([at + 1, at + 1 + "AGENTS.md".length]);
    }
    for (const match of line.matchAll(VERSION_CACHE)) {
      const token = (match[0] ?? "").replace(/\.+$/, "");
      const relative = (match[1] ?? "").replace(/\.+$/, "");
      const exists =
        ctx.archive.has(relative) || ctx.list.some((file) => file.startsWith(`${relative}/`));
      if (!exists)
        hits.push({ line: line1, column: match.index ?? 0, token, rule: "version-cache" });
    }
    for (const match of line.matchAll(REPO_FILE)) {
      const at = match.index ?? 0;
      if (within(spans, at) || within(vault, at)) continue;
      hits.push({ line: line1, column: at, token: match[1] ?? "", rule: "repo-file" });
    }
    for (const match of line.matchAll(ADR)) {
      hits.push({ line: line1, column: match.index ?? 0, token: match[0] ?? "", rule: "adr" });
    }
    const taskRanges: Array<readonly [number, number]> = fenced[index]
      ? [[0, line.length]]
      : codeRanges(line);
    for (const [start, end] of taskRanges) {
      for (const match of line.slice(start, end).matchAll(TASK)) {
        const at = start + (match.index ?? 0);
        const token = `task ${match[1] ?? ""}`;
        if (isPaired(token, scopeAt(index, at))) continue;
        hits.push({ line: line1, column: at, token, rule: "task" });
      }
    }
  }
  if (SCRIPT_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) {
    for (const run of text.matchAll(SEGMENT_RUN)) {
      const at = run.index ?? 0;
      flagPath(runToken(run[0]), lineOf(starts, at) - 1, columnOf(starts, at));
    }
    for (const template of text.matchAll(TEMPLATE_RUN)) {
      const at = template.index ?? 0;
      flagPath(template[1] ?? "", lineOf(starts, at) - 1, columnOf(starts, at));
    }
    for (const hit of leavingSpecifiers(file, text, importRoot)) hits.push(hit);
  }
  return hits;
}

/**
 * Reads the file at `abs` and yields its hits, labelled `label` (its archive path, or `<bundle> (source <input>)`),
 * or one `unreadable` finding that no exemption can hide. `file` is the path the scan classifies the text by.
 */
function scanFile(
  label: string,
  file: string,
  abs: string,
  root: string | undefined,
  importRoot: string | undefined,
  ctx: Context,
): Array<Finding & { readonly column: number }> {
  const read = readShipped(abs);
  if (!read.ok)
    return [{ path: label, line: 0, column: 0, token: read.reason, rule: "unreadable" }];
  return scanText(file, read.text, root, importRoot, ctx).map((hit) => ({ path: label, ...hit }));
}

/**
 * The self-contained check of spec 0318 R5 on the resolved shipped files and the bundles that the extension
 * staging reports. It selects the shipped set by archive path, reads each selected file from its `abs`, and
 * returns the findings that no exemption hides, and the exemptions that match no token. A bundle (the class
 * `bundled-entry`) is exempt from the text rules; its first-party `inputs` are read as a second set and labelled
 * `<bundle> (source <input>)`. Nothing is read outside `files` and the `inputs` of `bundles`.
 *
 * `extra` names archive paths of `files` that are read as shipped text whatever the shipped set holds: the generated
 * organization format reference, which lies beneath `dist/reference/` (spec 0320 R5). It is an argument, not an entry of
 * the shipped set, so the set of spec 0318 R3 is not widened; a path of `extra` that is not in `files` is not read.
 */
export function findSelfContainedViolations(
  files: readonly ShippedFile[],
  exemptions: readonly Exemption[] = INTERIM_EXEMPTIONS,
  bundles: readonly Bundle[] = [],
  extra: readonly string[] = [],
): CheckResult {
  assertWellFormed(exemptions, "exemptions");
  const list = files.map((file) => file.path);
  const ctx: Context = { archive: new Set(list), list };
  const roots = componentRoots(list);
  const bundled = bundledEntries(bundles);
  const explicit = new Set(extra);
  const raw: Array<Finding & { readonly column: number }> = [];
  for (const file of files) {
    if (bundled.has(file.path)) continue;
    const root = rootOf(file.path, roots);
    if (!explicit.has(file.path) && !isShipped(file.path, root)) continue;
    // A file with no component root keeps its imports inside its extension tree (spec 0318 R3).
    const importRoot = root ?? extensionTreeOf(file.path);
    for (const finding of scanFile(file.path, file.path, file.abs, root, importRoot, ctx))
      raw.push(finding);
  }
  // The second read set (spec 0318 R5): the first-party inputs of each bundle, checked where they end up. A bundle
  // input has no component root, and its relative imports stay in the extension directory of the bundle.
  for (const entry of bundles) {
    const base = extensionTreeOf(entry.bundle) ?? path.posix.dirname(entry.bundle);
    for (const input of entry.inputs) {
      const label = `${entry.bundle} (source ${input.path})`;
      const at = `${base}/${input.path}`;
      for (const finding of scanFile(label, at, input.abs, undefined, base, ctx)) raw.push(finding);
    }
  }
  // One occurrence is one (line, column, token): a token matched by two rules at one place is one hit,
  // the first rule of the scan (the path rule before the import rule) is kept.
  const unique = new Map<string, Finding & { readonly column: number }>();
  for (const finding of raw) {
    const key = JSON.stringify([finding.path, finding.line, finding.column, finding.token]);
    if (!unique.has(key)) unique.set(key, finding);
  }
  const hits = [...unique.values()];
  const occurrences = new Map<string, number>();
  for (const hit of hits) {
    if (hit.rule === "unreadable") continue;
    const key = keyOf(hit.path, hit.token);
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }
  const exempt = new Set(exemptions.map((entry) => keyOf(entry.file, entry.token)));
  const findings = hits
    .filter((hit) => hit.rule === "unreadable" || !exempt.has(keyOf(hit.path, hit.token)))
    .sort((a, b) => compareFindings(a, b) || a.column - b.column || byteCompare(a.token, b.token))
    .map(({ column: _column, ...finding }) => finding);
  const staleExemptions = exemptions
    .filter((entry) => !occurrences.has(keyOf(entry.file, entry.token)))
    .sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token));
  const countMismatches: CountMismatch[] = [];
  for (const entry of exemptions) {
    const actual = occurrences.get(keyOf(entry.file, entry.token));
    if (actual === undefined || actual === entry.count) continue;
    countMismatches.push({
      file: entry.file,
      token: entry.token,
      ticket: entry.ticket,
      expected: entry.count,
      actual,
    });
  }
  countMismatches.sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token));
  return { findings, staleExemptions: [...staleExemptions], countMismatches };
}
