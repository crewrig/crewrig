// gap-scans.ts — the pattern scans of the glob gap listing (spec 0325 R15, #2453). Pure: a file's text goes in, its `scans`
// globs and its enumerator sites come out (scanFacts, gap-enum.ts); the closures of the capabilities and the tables go in,
// and accountScans returns the scans each capability's closure declares, the waived pairs, and the findings.
//
// An enumerator (gap-enum.ts) is accounted for when it declares `scans` (R15 (a): the globs become class S paths, by file
// coverage, in gap-globs.ts) or when an exemption of patternScanExemptions covers its file (R15 (c)). Otherwise it is
// `undeclared-scan`. A waived (capability, glob) pair adds no path and is no uncovered scan (R15 (d)). A directory walk is
// not an enumerator: it is recognised only through a `scans` declaration (R15 (e)).

import { globToRegExp } from "../glob-engine.ts";
import { matchedBy } from "./gap-collapse.ts";
import { type EnumSite, enumeratorSites } from "./gap-enum.ts";
import {
  EXEMPTION_KINDS,
  SCAN_TABLES_FILE,
  type ScanTables,
  type ScanWaiver,
} from "./gap-tables.ts";
import { scanSource } from "./scan.ts";

export { type EnumSite, enumeratorSites } from "./gap-enum.ts";

const JS_TS = /\.(?:ts|mts|cts|js|mjs|cjs)$/;

/** What one closure file says about the scans: its `scans` globs (R15 (a)) and its enumerator sites (R15 (c)). */
export interface ScanFacts {
  scans: string[];
  enums: EnumSite[];
}

export const NO_FACTS: ScanFacts = { scans: [], enums: [] };

/**
 * The scans and enumerator sites of one file. Throws on a malformed `test-select:` declaration (scan.ts). `topDirs` are the
 * top-level directories of the tracked tree, for the hints of the enumerator sites (gap-enum.ts).
 */
export function scanFacts(file: string, text: string, topDirs?: ReadonlySet<string>): ScanFacts {
  return {
    scans: JS_TS.test(file) ? scanSource(text).scans : [],
    enums: enumeratorSites(file, text, topDirs),
  };
}

/** A capability as the accounting reads it: its id, its pull-request paths now, and the closure of its entries. */
export interface ScanCap {
  id: string;
  paths: readonly string[];
  /** The closure files of the capability's entries, named targets included (closureOfEntries), sorted. */
  closure: readonly string[];
}

export interface ScanInput {
  /** The tracked files, repository-relative and POSIX. */
  files: readonly string[];
  /** Every capability with an entry. */
  caps: readonly ScanCap[];
  /** The scans and enumerator sites of a file; a file that cannot be read has NO_FACTS. */
  facts: (file: string) => ScanFacts;
  tables: ScanTables;
}

/** A `scans` glob of a closure file: the glob and the file that declares it. */
export interface DerivedScan {
  glob: string;
  file: string;
}

/** A finding; `line` 0 when the finding is about a table entry or a glob, not a line of a file. */
export interface ScanFinding {
  kind: "undeclared-scan" | "stale-exemption" | "stale-waiver" | "uncovered-scan";
  file: string;
  line: number;
  detail: string;
}

export interface ScanAccount {
  /** Per capability: the scans its closure declares, in closure order, each glob once. */
  derived: ReadonlyMap<string, readonly DerivedScan[]>;
  /** True when a (capability, glob) pair is waived: it adds no path and is no uncovered-scan (R15 (d)). */
  waived(capability: string, glob: string): boolean;
  /** Each closure file that declares scans, with its globs and the capabilities whose closure holds it. */
  declared: readonly { file: string; globs: readonly string[]; capabilities: readonly string[] }[];
  /** Each exemption with its kind, reason and the capabilities whose closure holds an enumerator it covers. */
  exemptions: readonly {
    key: string;
    kind: string;
    reason: string;
    capabilities: readonly string[];
  }[];
  /** The waivers as declared (the open gaps of the ledger). */
  waivers: readonly ScanWaiver[];
  /** The findings of every mode: undeclared-scan, stale-exemption, stale-waiver. */
  findings: readonly ScanFinding[];
  /** The findings of check mode only: a derived scan the capability's paths do not match. */
  uncovered: readonly ScanFinding[];
}

/** The account of a plan that reads no scans: nothing derived, nothing waived, nothing found. */
export function emptyScanAccount(): ScanAccount {
  return {
    derived: new Map(),
    waived: () => false,
    declared: [],
    exemptions: [],
    waivers: [],
    findings: [],
    uncovered: [],
  };
}

/** A finding as one line: `<file>:<line>: <kind>: <detail>`, or without the line for a table entry or a glob. */
export function formatFinding(f: Omit<ScanFinding, "kind"> & { kind: string }): string {
  return `${f.line > 0 ? `${f.file}:${f.line}` : f.file}: ${f.kind}: ${f.detail}`;
}

/** The matcher of an exemption key: a path, or a glob when it holds a pattern character; undefined for a bad glob. */
function matcherOf(key: string): ((file: string) => boolean) | undefined {
  if (!/[*?[{]/.test(key)) return (f) => f === key;
  try {
    const re = globToRegExp(key);
    return (f) => re.test(f);
  } catch {
    return undefined;
  }
}

/** True when an exemption key covers a file: the key is the file's path, or a glob that matches it (R15 (c)). */
export function matchExemption(key: string, file: string): boolean {
  return matcherOf(key)?.(file) === true;
}

const order = (a: ScanFinding, b: ScanFinding): number =>
  a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.detail < b.detail ? -1 : 1);

/** The accounting of the scans and enumerators of the capability closures (R15 (a) to (d)). Pure. */
export function accountScans(input: ScanInput): ScanAccount {
  const { caps, tables } = input;
  const cache = new Map<string, ScanFacts>();
  const factsOf = (f: string): ScanFacts => {
    let hit = cache.get(f);
    if (hit === undefined) {
      hit = input.facts(f);
      cache.set(f, hit);
    }
    return hit;
  };
  const findings: ScanFinding[] = [];
  const uncovered: ScanFinding[] = [];
  // The enumerator files of the closures, and the capabilities whose closure holds each one.
  const holders = new Map<string, string[]>();
  for (const c of caps)
    for (const f of c.closure)
      if (factsOf(f).enums.length > 0) holders.set(f, [...(holders.get(f) ?? []), c.id]);
  const enumFiles = [...holders.keys()].sort();
  const declaredFiles = caps.flatMap((c) => c.closure).filter((f) => factsOf(f).scans.length > 0);
  const declared = [...new Set(declaredFiles)].sort().map((file) => ({
    file,
    globs: factsOf(file).scans,
    capabilities: caps.filter((c) => c.closure.includes(file)).map((c) => c.id),
  }));
  const derived = new Map<string, DerivedScan[]>();
  for (const c of caps) {
    const seen = new Set<string>();
    const list: DerivedScan[] = [];
    for (const f of c.closure)
      for (const glob of factsOf(f).scans)
        if (!seen.has(glob)) {
          seen.add(glob);
          list.push({ glob, file: f });
        }
    derived.set(c.id, list);
  }
  // Exemptions: each covers the enumerator files its key names (a path or a glob), and is stale when it covers none.
  const keys = Object.keys(tables.patternScanExemptions);
  const coverage = new Map<string, string[]>();
  for (const key of keys) {
    const match = matcherOf(key);
    coverage.set(key, match === undefined ? [] : enumFiles.filter(match));
  }
  const exempt = new Set([...coverage.values()].flat());
  // The hand `patternScans` table (R15 (b)): the files its entries name as their source, and its entries by capability.
  const hand = tables.patternScans ?? {};
  const handSources = new Set(
    Object.values(hand)
      .flat()
      .flatMap((e) => (e.source === undefined ? [] : [e.source.replace(/:\d+$/, "")])),
  );
  const exemptions = keys.map((key) => {
    const entry = tables.patternScanExemptions[key];
    const hits = coverage.get(key) ?? [];
    const problems: string[] = [];
    if (entry === undefined || !(EXEMPTION_KINDS as readonly string[]).includes(entry.kind))
      problems.push("unknown kind");
    if (entry === undefined || entry.reason.trim() === "") problems.push("empty reason");
    if (matcherOf(key) === undefined) problems.push("unsupported glob");
    else if (hits.length === 0) problems.push("matches no enumerator of any closure");
    for (const p of problems)
      findings.push({
        kind: "stale-exemption",
        file: SCAN_TABLES_FILE,
        line: 0,
        detail: `${key}: ${p}`,
      });
    const capabilities = [...new Set(hits.flatMap((f) => holders.get(f) ?? []))];
    return { key, kind: entry?.kind ?? "", reason: entry?.reason ?? "", capabilities };
  });
  // Every enumerator of a closure is accounted for: it declares scans, or an exemption covers its file.
  for (const file of enumFiles) {
    if (factsOf(file).scans.length > 0 || exempt.has(file) || handSources.has(file)) continue;
    const capabilities = (holders.get(file) ?? []).join(", ");
    for (const e of factsOf(file).enums) {
      const pathspec = e.hint.length > 0 ? e.hint.join(" ") : "none";
      findings.push({
        kind: "undeclared-scan",
        file,
        line: e.line,
        detail: `${e.token} in code; capabilities ${capabilities}; pathspec ${pathspec}; declare the glob it reads with // test-select: scans <glob> in this file, or add a patternScans entry that names it as its source, or an exemption to patternScanExemptions, in ${SCAN_TABLES_FILE}`,
      });
    }
  }
  // Coverage by file: the tracked files a capability's paths match, memoised per capability.
  const matchedOf = new Map<string, ReadonlySet<string>>();
  const outside = (capability: string, glob: string, paths: readonly string[]): boolean => {
    if (!matchedOf.has(capability))
      matchedOf.set(capability, matchedBy(paths, input.files, globToRegExp));
    const matched = matchedOf.get(capability) as ReadonlySet<string>;
    const re = globToRegExp(glob);
    return input.files.some((f) => !matched.has(f) && re.test(f));
  };
  const waivedKeys = new Set(tables.scanCoverWaivers.map((w) => `${w.capability}\u0000${w.glob}`));
  const waived = (capability: string, glob: string): boolean =>
    waivedKeys.has(`${capability}\u0000${glob}`);
  // A waiver is stale when the plan would not add its glob: no closure declares it, or the paths already cover it.
  for (const w of tables.scanCoverWaivers) {
    const cap = caps.find((c) => c.id === w.capability);
    let why: string | undefined;
    if (cap === undefined) why = "unknown capability";
    else if (
      !(derived.get(w.capability) ?? []).some((s) => s.glob === w.glob) &&
      !(hand[w.capability] ?? []).some((e) => e.glob === w.glob)
    )
      why = "no closure file and no patternScans entry declares the glob";
    else if (!outside(w.capability, w.glob, cap.paths)) why = "the paths already cover the glob";
    if (why !== undefined)
      findings.push({
        kind: "stale-waiver",
        file: SCAN_TABLES_FILE,
        line: 0,
        detail: `${w.capability} ${w.glob} (class ${w.class}): ${why}`,
      });
  }
  // Check mode: a derived scan the current paths do not match and no waiver excludes.
  for (const c of caps) {
    if (c.paths.length === 0) continue;
    for (const d of derived.get(c.id) ?? [])
      if (!waived(c.id, d.glob) && outside(c.id, d.glob, c.paths))
        uncovered.push({
          kind: "uncovered-scan",
          file: d.file,
          line: 0,
          detail: `capability ${c.id}: its paths do not match ${d.glob}, which the // test-select: scans directive of this file reads (run --write to record class S)`,
        });
  }
  // The hand entries too: a glob the paths do not match is uncovered, unless a waiver excludes it.
  for (const c of caps) {
    if (c.paths.length === 0) continue;
    for (const e of hand[c.id] ?? [])
      if (!waived(c.id, e.glob) && outside(c.id, e.glob, c.paths))
        uncovered.push({
          kind: "uncovered-scan",
          file: e.source?.replace(/:\d+$/, "") ?? e.suite,
          line: 0,
          detail: `capability ${c.id}: its paths do not match ${e.glob}, which its patternScans entry (suite ${e.suite}) reads (run --write to record class S)`,
        });
  }
  return {
    derived,
    waived,
    declared,
    exemptions,
    waivers: tables.scanCoverWaivers,
    findings: findings.sort(order),
    uncovered: uncovered.sort(order),
  };
}
