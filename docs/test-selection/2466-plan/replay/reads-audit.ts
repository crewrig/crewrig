// reads-audit.ts — issue #2466 reads audit (appendix A3): for every capability whose select.reads or pull-request paths
// hold a broad directory glob (docs/**, config/**, artifacts/** ...), the literal reads of that directory in the
// capability's closure (the #2431 edge rule: entriesOf + createEdgeContext + closureOfEntries), file:line, and the
// tracked files they name.
// Usage (repository root): node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//   docs/test-selection/2466-plan/replay/reads-audit.ts [--dir docs] [--json out.json]
import fs from "node:fs";
import {
  readCapabilities,
  readReference,
} from "../../../../scripts/lib/ci-parity/reference-read.ts";
import { readSelectFields } from "../../../../scripts/lib/ci-parity/select-field.ts";
import { loadTaskfileTree } from "../../../../scripts/lib/taskfile-tree.ts";
import { entriesOf } from "../../../../scripts/lib/test-select/entries.ts";
import {
  closureOfEntries,
  createEdgeContext,
  parseOverrides,
} from "../../../../scripts/lib/test-select/gap-classes.ts";
import { git, opt, R } from "./lib.ts";

const DIR = opt("--dir", "docs");
const files = git(["ls-files"]).split("\n").filter(Boolean);
const tracked = new Set(files);
const read = (f: string): string | undefined => {
  try {
    return fs.readFileSync(R(f), "utf8");
  } catch {
    return undefined;
  }
};
const ctx = createEdgeContext(
  files,
  read,
  parseOverrides(read("docs/test-selection/edge-overrides.txt") ?? ""),
);
const ref = readReference(process.cwd());
const selects = readSelectFields(ref.doc);
const tree = loadTaskfileTree(process.cwd());
const esc = DIR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const broad = new RegExp(`^${esc}/\\*\\*$`);
// A literal that names the directory: "docs/…", 'docs', `docs/…`, or a path.join(…, "docs", "x.md") sequence.
const LIT = new RegExp(
  `["'\`](?:\\.\\./|\\./)*${esc}(?:/[^"'\`\\s]*)?["'\`]|["'\`]${esc}["'\`]\\s*,\\s*["'\`]([^"'\`]+)["'\`]`,
  "g",
);
interface Audit {
  id: string;
  inPaths: boolean;
  inReads: boolean;
  entries: number;
  closure: number;
  hits: { at: string; lit: string }[];
  named: string[];
}
const out: Audit[] = [];
for (const c of readCapabilities(ref.doc)) {
  const prPaths = c.triggers.find((t) => t.kind === "pull-request")?.paths ?? [];
  const reads = selects.get(c.id)?.reads ?? [];
  const inPaths = prPaths.some((g) => broad.test(g));
  const inReads = reads.some((g) => broad.test(g));
  if (!inPaths && !inReads) continue;
  const entries = entriesOf(tree, c.id, files);
  const cl = closureOfEntries(ctx, entries);
  const hits: { at: string; lit: string }[] = [];
  const named = new Set<string>();
  for (const f of cl.files) {
    if (!/\.(ts|js|mjs|sh|py)$/.test(f)) continue;
    (read(f) ?? "").split("\n").forEach((l, i) => {
      for (const m of l.matchAll(LIT)) {
        const lit = m[0];
        hits.push({ at: `${f}:${i + 1}`, lit });
        const v =
          m[1] !== undefined ? `${DIR}/${m[1]}` : lit.slice(1, -1).replace(/^(\.\.\/|\.\/)+/, "");
        if (tracked.has(v)) named.add(v);
        else for (const t of files) if (t.startsWith(v.endsWith("/") ? v : v + "/")) named.add(t);
      }
    });
  }
  out.push({
    id: c.id,
    inPaths,
    inReads,
    entries: entries.length,
    closure: cl.files.length,
    hits,
    named: [...named].sort(),
  });
}
const j = opt("--json", "");
if (j !== "") fs.writeFileSync(j, JSON.stringify(out, null, 1));
for (const o of out) {
  console.log(
    `## ${o.id} paths:${o.inPaths} reads:${o.inReads} entries=${o.entries} closure=${o.closure} literal-hits=${o.hits.length} named-files=${o.named.length}`,
  );
  for (const h of o.hits.slice(0, 12)) console.log(`   ${h.at}  ${h.lit}`);
  if (o.hits.length > 12) console.log(`   … ${o.hits.length - 12} more`);
}
