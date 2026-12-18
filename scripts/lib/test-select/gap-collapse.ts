// gap-collapse.ts — the collapse of the closure gaps of one capability into `paths:` globs (#2431, PR 1). Pure.
//
// A gap file is a closure file the pull-request `paths:` do not match. It is covered when it is a gap or already
// matched. A directory becomes `dir/**` when at least `fraction` of its tracked files (at every level below it) are
// covered and it holds a gap file. Else the gap files directly in a directory become `dir/*`, on the same test over the
// direct tracked files, when there are more than one of them. Else each gap file is an exact path. The root directory
// gives `*`. With fraction 1 the collapse is lossless: each glob matches gap files and already matched files only. A
// lower fraction also matches tracked files that are neither (`extra`), which the ledger lists.

/** The tracked files indexed by directory: the direct files and every file below (the root is "."). */
export interface Tracked {
  files: readonly string[];
  direct: ReadonlyMap<string, readonly string[]>;
  under: ReadonlyMap<string, readonly string[]>;
}

/** One glob of the collapse: the gap files it adds, the tracked files it matches that are neither gaps nor matched, and
 * the number of tracked files it matches at all (the cover is (total - extra) / total). */
export interface CollapsedGlob {
  glob: string;
  gapFiles: string[];
  extra: string[];
  total: number;
}

/** The directory of a repository-relative path, "." for a root file. */
export function dirOf(file: string): string {
  return file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".";
}

/** The directories above a file, root excluded, outermost first: `a/b/c.ts` gives `a`, `a/b`. */
function ancestorsOf(file: string): string[] {
  const parts = file.split("/");
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
};

/** The tracked-file index of a file list (sorted, unique). */
export function trackedIndex(files: readonly string[]): Tracked {
  const sorted = [...new Set(files)].sort();
  const direct = new Map<string, string[]>();
  const under = new Map<string, string[]>();
  for (const f of sorted) {
    push(direct, dirOf(f), f);
    for (const a of ancestorsOf(f)) push(under, a, f);
  }
  return { files: sorted, direct, under };
}

/** The tracked files that at least one of the `paths:` globs matches. */
export function matchedBy(
  paths: readonly string[],
  files: readonly string[],
  regexOf: (glob: string) => RegExp,
): Set<string> {
  const res = paths.map(regexOf);
  return new Set(files.filter((f) => res.some((re) => re.test(f))));
}

/** The shallower directory first, then by name: a fixed order for the collapse. */
const byDepthThenName = (a: string, b: string): number =>
  a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0);

/**
 * The globs that cover the gap files `gaps` (sorted, closure files not matched) with the tracked files of `tracked`.
 * `matched` is the set of tracked files the paths already match. `fraction` is the cover a directory needs (1: lossless).
 */
export function collapseGaps(
  gaps: readonly string[],
  matched: ReadonlySet<string>,
  tracked: Tracked,
  fraction: number,
): CollapsedGlob[] {
  const gapSet = new Set(gaps);
  const covered = (f: string): boolean => gapSet.has(f) || matched.has(f);
  const group = (glob: string, files: readonly string[]): CollapsedGlob => ({
    glob,
    gapFiles: files.filter((f) => gapSet.has(f)),
    extra: files.filter((f) => !covered(f)),
    total: files.length,
  });
  const coverOf = (files: readonly string[]): number =>
    files.length === 0 ? 0 : files.filter(covered).length / files.length;
  const dirs = new Set<string>();
  for (const f of gaps) for (const a of ancestorsOf(f)) dirs.add(a);
  const out: CollapsedGlob[] = [];
  const done: string[] = [];
  for (const d of [...dirs].sort(byDepthThenName)) {
    if (done.some((x) => d === x || d.startsWith(`${x}/`))) continue;
    const below = tracked.under.get(d) ?? [];
    if (!below.some((f) => gapSet.has(f))) continue;
    if (coverOf(below) >= fraction) {
      done.push(d);
      out.push(group(`${d}/**`, below));
    }
  }
  const byDir = new Map<string, string[]>();
  for (const f of gaps) {
    if (done.some((x) => f.startsWith(`${x}/`))) continue;
    push(byDir, dirOf(f), f);
  }
  for (const d of [...byDir.keys()].sort()) {
    const files = byDir.get(d) as string[];
    const direct = tracked.direct.get(d) ?? [];
    if (files.length > 1 && coverOf(direct) >= fraction)
      out.push(group(d === "." ? "*" : `${d}/*`, direct));
    else for (const f of files) out.push({ glob: f, gapFiles: [f], extra: [], total: 1 });
  }
  return out;
}
