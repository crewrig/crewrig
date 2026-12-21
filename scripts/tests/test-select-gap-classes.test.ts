// #2431: the edge rule of the glob gap listing (gap-classes.ts). A string literal naming a runnable entry
// expands the closure only with a call in its window (4 lines before to 3 after); every other literal names its
// target. Pure: the file text comes from a map, nothing touches the disk.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  callInWindow,
  closureOfEntries,
  createEdgeContext,
  isRunnableEntry,
  parseOverrides,
} from "../lib/test-select/gap-classes.ts";

const SRC = "scripts/tests/x.test.ts";
const TOOL = "scripts/tool.ts";
const DEP = "scripts/lib/dep.ts";
const HELPER = "scripts/lib/helper.ts";

/** A source whose literal sits on line `lit`, with the call on line `call` and filler elsewhere (1-based lines). */
function sourceWithCall(lit: number, call: number, literal = `"scripts/tool.ts"`): string {
  const lines = Array.from({ length: 12 }, (_, i) => `// filler ${i + 1}`);
  lines[call - 1] = "spawnSync(cmd, args);";
  lines[lit - 1] = `const target = ${literal};`;
  return lines.join("\n");
}

function tree(source: string, overrides = ""): ReturnType<typeof createEdgeContext> {
  const text: Record<string, string> = {
    [SRC]: source,
    [TOOL]: 'import "./lib/dep.ts";\n',
    [DEP]: "export const dep = 1;\n",
    [HELPER]: 'import "./dep.ts";\n',
  };
  return createEdgeContext(Object.keys(text), (f) => text[f], parseOverrides(overrides));
}

const closure = (source: string, overrides = ""): string[] =>
  closureOfEntries(tree(source, overrides), [SRC]).files;

test("a call 4 lines before the literal expands a runnable entry: its own imports join the closure", () => {
  const files = closure(sourceWithCall(6, 2));

  assert.ok(files.includes(TOOL));
  assert.ok(files.includes(DEP));
});

test("a call 3 lines after the literal expands a runnable entry", () => {
  assert.ok(closure(sourceWithCall(6, 9)).includes(DEP));
});

test("a call 5 lines before or 4 lines after the literal is outside the window: the target is named, not expanded", () => {
  for (const [lit, call] of [
    [7, 2],
    [6, 10],
  ] as const) {
    const files = closure(sourceWithCall(lit, call));

    assert.ok(files.includes(TOOL), "the named target is in the closure");
    assert.ok(!files.includes(DEP), `its import is not followed (literal ${lit}, call ${call})`);
  }
});

test("callInWindow bounds: lines L-4 to L+3 of the 1-based literal line", () => {
  const at = (call: number): boolean => {
    const lines = Array.from({ length: 20 }, () => "x");
    lines[call - 1] = "execFileSync(a);";
    return callInWindow(lines, 10);
  };

  assert.deepEqual([5, 6, 13, 14].map(at), [false, true, true, false]);
});

test("prose naming a script inside a message string never expands it", () => {
  const prose = sourceWithCall(6, 5, `"run node scripts/tool.ts to fix it"`);

  const ctx = tree(prose);

  assert.ok(!closureOfEntries(ctx, [SRC]).files.includes(TOOL));
  assert.equal(ctx.edgesOf(SRC).expand.size, 0);
});

test("a non-entry target (a scripts/lib module) stays named: terminal, its own imports not followed", () => {
  const files = closure(sourceWithCall(6, 5, `"scripts/lib/helper.ts"`));

  assert.ok(files.includes(HELPER));
  assert.ok(!files.includes(DEP));
});

test("an override pair downgrades a literal the window would expand, and is reported as used", () => {
  const source = sourceWithCall(6, 5);
  const pair = `${SRC} -> ${TOOL} # the window runs git, not the tool\n`;

  const ctx = tree(source, pair);

  assert.ok(!closureOfEntries(ctx, [SRC]).files.includes(DEP));
  assert.ok(closureOfEntries(ctx, [SRC]).files.includes(TOOL));
  assert.deepEqual(ctx.overridesUsed(), [`${SRC} -> ${TOOL}`]);
});

test("an override for a pair no window meets is not reported as used", () => {
  const ctx = tree(sourceWithCall(6, 12), `${SRC} -> ${TOOL} # stale\n`);

  closureOfEntries(ctx, [SRC]);

  assert.deepEqual(ctx.overridesUsed(), []);
});

test("a wildcard literal is no edge: it is listed as wild and expands nothing", () => {
  const ctx = tree(sourceWithCall(6, 5, `"scripts/*.ts"`));

  const edges = ctx.edgesOf(SRC);

  assert.equal(edges.expand.size + edges.named.size, 0);
  assert.deepEqual(
    edges.wild.map((w) => [w.value, w.line, w.kind]),
    [["scripts/*.ts", 6, "js"]],
  );
});

/** A tree with 60 top-level scripts, so that `scripts/${n}.ts` names 60 files (a wide site, spec 0325 R3). */
function wideTree(source: string): ReturnType<typeof createEdgeContext> {
  const text: Record<string, string> = { [SRC]: source, [DEP]: "export const dep = 1;\n" };
  for (let i = 0; i < 60; i++)
    text[`scripts/s${String(i).padStart(2, "0")}.ts`] =
      i === 0 ? 'import "./lib/dep.ts";\n' : "export {};\n";
  return createEdgeContext(Object.keys(text), (f) => text[f], []);
}

const WIDE = "const t = `scripts/${n}.ts`;";

test("a declared wide site contributes its declared globs as expanding edges and is no wildcard value (#2506)", () => {
  const ctx = wideTree(`// test-select: loads scripts/s00.ts, scripts/s01.ts\n${WIDE}\n`);

  const edges = ctx.edgesOf(SRC);

  assert.deepEqual([...edges.expand].sort(), ["scripts/s00.ts", "scripts/s01.ts"]);
  assert.deepEqual(edges.wild, []);
  assert.ok(
    closureOfEntries(ctx, [SRC]).files.includes(DEP),
    "the declared script's own imports are followed",
  );
});

test("an undeclared wide site stays a wildcard value and expands nothing", () => {
  const ctx = wideTree(`${WIDE}\n`);

  const edges = ctx.edgesOf(SRC);

  assert.equal(edges.expand.size + edges.named.size, 0);
  assert.deepEqual(
    edges.wild.map((w) => w.value),
    ["scripts/*.ts"],
  );
});

test("a template under the 50-file limit stays a wildcard value even with a marker", () => {
  const ctx = tree(`// test-select: loads scripts/tool.ts\nconst t = \`scripts/\${n}.ts\`;\n`);

  const edges = ctx.edgesOf(SRC);

  assert.equal(edges.expand.size, 0);
  assert.deepEqual(
    edges.wild.map((w) => w.value),
    ["scripts/*.ts"],
  );
});

test("isRunnableEntry: top-level scripts, hooks, skill scripts and shell or Python files only", () => {
  const yes = [
    "scripts/a.ts",
    "hooks/h.sh",
    "artifacts/core/skills/s/scripts/run.py",
    "tools/x.sh",
  ];
  const no = ["scripts/lib/a.ts", "scripts/a/b.ts", "hooks/h.md", "docs/a.ts", "scripts/a.json"];

  assert.deepEqual(yes.map(isRunnableEntry), [true, true, true, true]);
  assert.deepEqual(no.map(isRunnableEntry), [false, false, false, false, false]);
});

test("parseOverrides reads pairs with reasons and skips blank and comment lines", () => {
  const text = "# header\n\na.ts -> b.ts # why: a reason # with a hash\n  c.ts -> d.ts # second\n";

  const out = parseOverrides(text);

  assert.deepEqual(
    out.map((o) => [o.source, o.target, o.reason, o.line]),
    [
      ["a.ts", "b.ts", "why: a reason # with a hash", 3],
      ["c.ts", "d.ts", "second", 4],
    ],
  );
});

test("parseOverrides rejects a malformed line and a pair without a reason, naming the line", () => {
  assert.throws(() => parseOverrides("# ok\na.ts => b.ts # reason\n"), /edge-overrides\.txt:2/);
  assert.throws(
    () => parseOverrides("a.ts -> b.ts\n"),
    /edge-overrides\.txt:1: the pair has no reason/,
  );
  assert.throws(() => parseOverrides("a.ts -> b.ts #\n"), /edge-overrides\.txt:1/);
});
