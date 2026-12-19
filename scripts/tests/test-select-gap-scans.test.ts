// Spec 0325 R15 (a) to (d), #2453: the pure accounting of the pattern scans (gap-scans.ts) over in-memory files: the scans
// a closure declares, the undeclared enumerators, the stale exemptions and waivers, and the uncovered scans. The glob
// literals are built from parts: a rooted wildcard string literal of this file would be a class W read (gap-wild.ts).

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  accountScans,
  emptyScanAccount,
  formatFinding,
  scanFacts,
  type ScanCap,
  type ScanFinding,
} from "../lib/test-select/gap-scans.ts";
import type { ScanTables } from "../lib/test-select/gap-tables.ts";

const glob = (...parts: string[]): string => parts.join("/");
const DOCS = glob("docs", "**");
const SUITE = "scripts/tests/suite.test.ts";
const LIB = "scripts/lib/walker.ts";

// --- the accounting (R15 (a) to (d)) ---------------------------------------------------------------------

const ENUM = 'import "./x.ts";\nexecFileSync("git", ["ls-files", "--", "docs/guide"]);\n';
const noTables = (): ScanTables => ({ patternScanExemptions: {}, scanCoverWaivers: [] });

/** One capability `cap` whose closure is the files of `texts`; facts are read from the text as the gap listing does. */
function account(
  texts: Record<string, string>,
  tables: ScanTables,
  paths: readonly string[] = [SUITE],
  files: readonly string[] = [...Object.keys(texts), "docs/a.md", "docs/b.md"],
) {
  const cap: ScanCap = { id: "cap", paths, closure: Object.keys(texts).sort() };
  return accountScans({
    files,
    caps: [cap],
    facts: (f) => scanFacts(f, texts[f] ?? ""),
    tables,
  });
}
const kinds = (fs: readonly ScanFinding[]): string[] => fs.map((f) => f.kind);

test("an enumerator with neither a directive nor an exemption is an undeclared-scan, naming file, line, capability, hint", () => {
  const out = account({ [SUITE]: ENUM }, noTables());

  assert.equal(out.findings.length, 1);
  const f = out.findings[0] as ScanFinding;
  assert.equal(f.kind, "undeclared-scan");
  assert.equal(f.file, SUITE);
  assert.equal(f.line, 2);
  assert.match(f.detail, /ls-files in code; capabilities cap; pathspec docs\/guide;/);
  assert.match(f.detail, /\/\/ test-select: scans <glob>/);
  assert.equal(formatFinding(f).startsWith(`${SUITE}:2: undeclared-scan: ls-files in code`), true);
});

test("an enumerator in a closure of no capability is not accounted", () => {
  const out = accountScans({
    files: [SUITE],
    caps: [],
    facts: (f) => scanFacts(f, ENUM),
    tables: noTables(),
  });

  assert.deepEqual(out.findings, []);
});

test("a file that declares scans is accounted for, whatever its paths", () => {
  const text = `// test-select: scans ${DOCS}\n${ENUM}`;

  const out = account({ [SUITE]: text }, noTables());

  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.derived.get("cap"), [{ glob: DOCS, file: SUITE }]);
  assert.deepEqual(out.declared, [{ file: SUITE, globs: [DOCS], capabilities: ["cap"] }]);
});

test("a token in a comment only is not an enumerator, so the file needs no declaration", () => {
  const out = account(
    { [SUITE]: "// git ls-files is not run here\nexport const x = 1;\n" },
    noTables(),
  );

  assert.deepEqual(out.findings, []);
});

test("an exemption by path accounts for the file and lists the capabilities", () => {
  const tables: ScanTables = {
    patternScanExemptions: { [SUITE]: { kind: "whole-tree-assert", reason: "reads every file" } },
    scanCoverWaivers: [],
  };

  const out = account({ [SUITE]: ENUM }, tables);

  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.exemptions, [
    { key: SUITE, kind: "whole-tree-assert", reason: "reads every file", capabilities: ["cap"] },
  ]);
});

test("an exemption by glob accounts for every enumerator it matches", () => {
  const tables: ScanTables = {
    patternScanExemptions: {
      [glob("scripts", "lib", "*.ts")]: { kind: "tooling", reason: "a tool" },
    },
    scanCoverWaivers: [],
  };

  const out = account({ [LIB]: ENUM, "scripts/lib/other.ts": ENUM }, tables, [
    "scripts/lib/walker.ts",
  ]);

  assert.deepEqual(out.findings, []);
});

test("a file may carry scans and an exemption: both stand", () => {
  const tables: ScanTables = {
    patternScanExemptions: { [SUITE]: { kind: "whole-tree-assert", reason: "residual" } },
    scanCoverWaivers: [],
  };

  const out = account({ [SUITE]: `// test-select: scans ${DOCS}\n${ENUM}` }, tables);

  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.derived.get("cap"), [{ glob: DOCS, file: SUITE }]);
});

test("an exemption that matches no enumerator of any closure is a stale-exemption", () => {
  const tables: ScanTables = {
    patternScanExemptions: { "scripts/lib/gone.ts": { kind: "tooling", reason: "was a tool" } },
    scanCoverWaivers: [],
  };

  const out = account({ [SUITE]: `// test-select: scans ${DOCS}\n${ENUM}` }, tables);

  assert.deepEqual(kinds(out.findings), ["stale-exemption"]);
  assert.match(out.findings[0]?.detail ?? "", /^scripts\/lib\/gone\.ts: matches no enumerator/);
});

test("an exemption on a file with no enumerator is stale, even though the file is in a closure", () => {
  const tables: ScanTables = {
    patternScanExemptions: { [LIB]: { kind: "tooling", reason: "x" } },
    scanCoverWaivers: [],
  };

  const out = account({ [LIB]: "export const x = 1;\n" }, tables);

  assert.deepEqual(kinds(out.findings), ["stale-exemption"]);
});

test("an unknown kind and an empty reason are each a stale-exemption", () => {
  const tables: ScanTables = {
    patternScanExemptions: {
      [SUITE]: { kind: "bogus", reason: "r" },
      [LIB]: { kind: "machinery", reason: "  " },
    },
    scanCoverWaivers: [],
  };

  const out = account({ [SUITE]: ENUM, [LIB]: ENUM }, tables);

  assert.deepEqual(kinds(out.findings), ["stale-exemption", "stale-exemption"]);
  assert.deepEqual(out.findings.map((f) => f.detail).sort(), [
    `${LIB}: empty reason`,
    `${SUITE}: unknown kind`,
  ]);
});

test("an unsupported exemption glob is a stale-exemption", () => {
  const tables: ScanTables = {
    patternScanExemptions: { "scripts/[": { kind: "tooling", reason: "r" } },
    scanCoverWaivers: [],
  };

  const out = account({ [SUITE]: ENUM }, tables);

  assert.ok(
    out.findings.some((f) => f.kind === "stale-exemption" && /unsupported glob/.test(f.detail)),
  );
});

test("a waiver whose glob the paths already cover is a stale-waiver", () => {
  const tables: ScanTables = {
    patternScanExemptions: {},
    scanCoverWaivers: [{ capability: "cap", glob: DOCS, class: "k", reason: "r" }],
  };
  const text = `// test-select: scans ${DOCS}\n${ENUM}`;

  const out = account({ [SUITE]: text }, tables, [SUITE, DOCS]);

  assert.deepEqual(kinds(out.findings), ["stale-waiver"]);
  assert.match(
    out.findings[0]?.detail ?? "",
    /^cap docs\/\*\* \(class k\): the paths already cover the glob/,
  );
});

test("a waiver that no closure file declares, or of an unknown capability, is a stale-waiver", () => {
  const tables: ScanTables = {
    patternScanExemptions: {},
    scanCoverWaivers: [
      { capability: "cap", glob: DOCS, class: "k", reason: "r" },
      { capability: "ghost", glob: DOCS, class: "k", reason: "r" },
    ],
  };

  const out = account({ [SUITE]: "export const x = 1;\n" }, tables);

  assert.deepEqual(
    out.findings.map((f) => f.detail.replace(/^.*: /, "")),
    ["no closure file and no patternScans entry declares the glob", "unknown capability"],
  );
});

test("a live waiver is no finding, is waived, and keeps its pair out of uncovered", () => {
  const tables: ScanTables = {
    patternScanExemptions: {},
    scanCoverWaivers: [{ capability: "cap", glob: DOCS, class: "k", reason: "r" }],
  };
  const text = `// test-select: scans ${DOCS}\n${ENUM}`;

  const out = account({ [SUITE]: text }, tables);

  assert.deepEqual(out.findings, []);
  assert.equal(out.waived("cap", DOCS), true);
  assert.equal(out.waived("cap", "other/**"), false);
  assert.equal(out.waived("other", DOCS), false);
  assert.deepEqual(out.uncovered, []);
  assert.equal(out.waivers.length, 1);
});

test("without the waiver the same pair is an uncovered-scan naming the declaring file and the glob", () => {
  const text = `// test-select: scans ${DOCS}\n${ENUM}`;

  const out = account({ [SUITE]: text }, noTables());

  assert.deepEqual(kinds(out.uncovered), ["uncovered-scan"]);
  assert.equal(out.uncovered[0]?.file, SUITE);
  assert.match(
    out.uncovered[0]?.detail ?? "",
    /capability cap: .*docs\/\*\*.*\/\/ test-select: scans/,
  );
});

test("a glob the paths already match is not an uncovered-scan: cover is by file, not by glob text", () => {
  const text = `// test-select: scans ${DOCS}\n${ENUM}`;

  const out = account({ [SUITE]: text }, noTables(), [SUITE, "docs/a.md", "docs/b.md"]);

  assert.deepEqual(out.uncovered, []);
});

test("a capability with no paths has no uncovered-scan", () => {
  const out = account({ [SUITE]: `// test-select: scans ${DOCS}\n${ENUM}` }, noTables(), []);

  assert.deepEqual(out.uncovered, []);
});

const handTable = (source?: string): ScanTables => ({
  patternScanExemptions: {},
  scanCoverWaivers: [],
  patternScans: {
    cap: [{ glob: DOCS, suite: SUITE, ...(source === undefined ? {} : { source }) }],
  },
});

test("c3-a: a hand patternScans entry accounts for the enumerator of the file it names as its source, and of no other", () => {
  const named = account({ [SUITE]: ENUM }, handTable(`${SUITE}:2`), [SUITE, DOCS]);
  const other = account({ [SUITE]: ENUM }, handTable("scripts/lib/other.ts:9"), [SUITE, DOCS]);
  const sourceless = account({ [SUITE]: ENUM }, handTable(), [SUITE, DOCS]);

  assert.deepEqual(named.findings, []);
  assert.deepEqual(kinds(other.findings), ["undeclared-scan"]);
  assert.deepEqual(kinds(sourceless.findings), ["undeclared-scan"]);
  assert.match(other.findings[0]?.detail ?? "", /patternScans entry that names it as its source/);
});

test("c3-a: a waiver of a hand entry is live; the same pair without a waiver is an uncovered-scan naming the source file", () => {
  const tables = handTable(`${SUITE}:2`);
  const waived: ScanTables = {
    ...tables,
    scanCoverWaivers: [{ capability: "cap", glob: DOCS, class: "k", reason: "r" }],
  };

  const live = account({ [SUITE]: ENUM }, waived);
  const open = account({ [SUITE]: ENUM }, tables);

  assert.deepEqual(live.findings, []);
  assert.deepEqual(live.uncovered, []);
  assert.deepEqual(kinds(open.uncovered), ["uncovered-scan"]);
  assert.equal(open.uncovered[0]?.file, SUITE);
  assert.match(open.uncovered[0]?.detail ?? "", /capability cap: .*docs\/\*\*.*patternScans entry/);
});

test("the account of a plan that reads no scans is empty", () => {
  const out = emptyScanAccount();

  assert.deepEqual([out.findings, out.uncovered, out.declared], [[], [], []]);
  assert.equal(out.waived("c", "g"), false);
});

test("scanFacts reads the directive of a JS file only, and throws on a malformed marker", () => {
  assert.deepEqual(scanFacts("a.sh", `# test-select: scans ${DOCS}\n`).scans, []);
  assert.deepEqual(scanFacts(SUITE, `// test-select: scans ${DOCS}, a.md\n`).scans, [DOCS, "a.md"]);
  assert.throws(() => scanFacts(SUITE, "// test-select: scans\n"), /names no glob/);
});
