// build-components-write.test.ts — R14 (output bytes) and R16 (modes) of spec 0250, and the
// `--check` decision of R9, over scripts/lib/build-components/write.ts.
//
// `checkOrWrite` and `finalizeText` run against hand-built contexts (fixtures/build-components/
// ctx-kit.ts) and the real `js-yaml`. The shell-parity set of `check_or_write` was retired with
// the switch (spec 0250 PR D, R13): its oracle, scripts/build-components.sh, is now a shim.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { BuildFailure } from "../lib/build-components/types.ts";
import { checkOrWrite, finalizeText } from "../lib/build-components/write.ts";
import { makeCtx, modeOf, tempDir, withUmask } from "./fixtures/build-components/ctx-kit.ts";

const config = (...entries: [string, string][]) => ({
  placeholders: entries.map(([key, value]) => ({ key, value })),
  canonicalRepo: "",
});
const bytes = (file: string): string => fs.readFileSync(file, "utf8");
const POSIX = process.platform === "win32" ? "skipped: file modes are POSIX" : false;

describe("R14 finalizeText: the bytes of a generated file", () => {
  const rows: [string, string, string][] = [
    ["no trailing line feed gets exactly one", "a", "a\n"],
    ["trailing line feeds collapse to one", "a\n\n\n", "a\n"],
    ["empty content is one line feed", "", "\n"],
    ["only line feeds is one line feed", "\n\n", "\n"],
    ["inner and leading blank lines are kept", "\n\na\n\nb\n", "\n\na\n\nb\n"],
    ["CRLF text becomes LF", "a\r\nb\r\n", "a\nb\n"],
    ["a trailing CRLF cannot leave two line feeds", "a\r\n\r\n", "a\n"],
    ["a lone CR is a line ending", "a\rb", "a\nb\n"],
    ["spaces before the end are kept", "a  \n", "a  \n"],
  ];
  for (const [name, input, want] of rows) test(name, () => assert.equal(finalizeText(input), want));
});

describe("R14 checkOrWrite, write mode", () => {
  test("writes the finalised bytes, creating parents, and announces the file", () => {
    const { ctx, out } = makeCtx();
    const root = tempDir();
    const file = path.join(root, "a", "b", "out.md");
    checkOrWrite(ctx, file, "x\r\ny\n\n\n", null, root);
    assert.equal(bytes(file), "x\ny\n");
    assert.deepEqual(out, [`  Generated: ${file}`]);
    assert.equal(ctx.state.driftFound, false);
  });

  test("empty content writes one line feed", () => {
    const { ctx } = makeCtx();
    const root = tempDir();
    const file = path.join(root, "e.md");
    checkOrWrite(ctx, file, "", null, root);
    assert.equal(bytes(file), "\n");
  });

  test("placeholder values are literal: & | \\ $ and a backreference-looking text", () => {
    const value = "a&b|c\\d$e\\1$&";
    const { ctx } = makeCtx({ config: config(["K", value]) });
    const root = tempDir();
    const file = path.join(root, "p.md");
    checkOrWrite(ctx, file, "<${K}> and ${K}", null, root);
    assert.equal(bytes(file), `<${value}> and ${value}\n`);
  });

  const FIELDS = { package: "crewrig", version: "1.0", canonical: "https://h/o/r" };
  const OUTPUT = "---\nname: x\ndescription: d\n---\nBody ---\n---";

  test("the marker fields are spliced before the second --- line, then placeholders resolve", () => {
    const kit = makeCtx({ config: config(["K", "v"]) });
    const root = tempDir();
    const file = path.join(root, "s.md");
    checkOrWrite(kit.ctx, file, OUTPUT, FIELDS, root);
    assert.equal(
      bytes(file),
      [
        "---",
        "name: x",
        "description: d",
        "metadata:",
        "  provenance:",
        '    package: "crewrig"',
        '    version: "1.0"',
        '    canonical: "https://h/o/r"',
        "---",
        "Body ---",
        "---",
        "",
      ].join("\n"),
    );
  });

  test("no fields splices nothing", () => {
    const kit = makeCtx();
    const root = tempDir();
    const a = path.join(root, "a.md");
    checkOrWrite(kit.ctx, a, OUTPUT, null, root);
    assert.equal(bytes(a), `${OUTPUT}\n`);
  });

  test("fewer than two --- lines: the output is unchanged by marker fields", () => {
    const kit = makeCtx();
    const root = tempDir();
    const file = path.join(root, "f.md");
    checkOrWrite(kit.ctx, file, "---\nonly one", FIELDS, root);
    assert.equal(bytes(file), "---\nonly one\n");
  });
});

describe("spec 0316 checkOrWrite, marker refusal", () => {
  test("a field the writer refuses is a build failure naming the target; nothing is written", () => {
    const kit = makeCtx();
    const root = tempDir();
    const file = path.join(root, "r.md");
    assert.throws(
      () => checkOrWrite(kit.ctx, file, "---\na\n---\n", { package: "p", version: 'a"b' }, root),
      (e: unknown) => e instanceof BuildFailure && e.exitCode === 1 && e.message.includes(file),
    );
    assert.equal(fs.existsSync(file), false);
  });
});

describe("R9 checkOrWrite, --check on a drift-compared tier", () => {
  const check = () => makeCtx({ check: true });

  test("a missing file is DRIFT, nothing is written", () => {
    const { ctx, out } = check();
    const root = tempDir();
    const file = path.join(root, "m.md");
    checkOrWrite(ctx, file, "x", null, root);
    assert.deepEqual(out, [`DRIFT: ${file} does not exist (expected from source)`]);
    assert.equal(ctx.state.driftFound, true);
    assert.ok(!fs.existsSync(file));
  });

  test("a target that is a directory is reported as missing, as [ -f ] did", () => {
    const { ctx, out } = check();
    const root = tempDir();
    const dir = path.join(root, "sub");
    fs.mkdirSync(dir);
    checkOrWrite(ctx, dir, "x", null, root);
    assert.deepEqual(out, [`DRIFT: ${dir} does not exist (expected from source)`]);
  });

  test("equal bytes print nothing and set no drift", () => {
    const { ctx, out } = check();
    const root = tempDir();
    const file = path.join(root, "q.md");
    fs.writeFileSync(file, "x\ny\n");
    checkOrWrite(ctx, file, "x\r\ny\n\n", null, root);
    assert.deepEqual(out, []);
    assert.equal(ctx.state.driftFound, false);
  });

  test("the comparison is exact: a missing final LF, an extra LF, CRLF and one byte all differ", () => {
    for (const onDisk of ["x", "x\n\n", "x\r\n", "y\n", "x \n"]) {
      const { ctx, out } = check();
      const root = tempDir();
      const file = path.join(root, "d.md");
      fs.writeFileSync(file, onDisk);
      checkOrWrite(ctx, file, "x", null, root);
      assert.deepEqual(out, [`DRIFT: ${file} differs from source`], JSON.stringify(onDisk));
      assert.equal(ctx.state.driftFound, true);
      assert.equal(bytes(file), onDisk, "--check never writes");
    }
  });

  test("a tier that is not drift-compared takes the write branch even under --check", () => {
    const { ctx, out } = makeCtx({ check: true, compare: false });
    const root = tempDir();
    const file = path.join(root, "n.md");
    checkOrWrite(ctx, file, "x", null, root);
    assert.equal(bytes(file), "x\n");
    assert.deepEqual(out, [`  Generated: ${file}`]);
  });

  test("drift is sticky: a later equal file does not clear it", () => {
    const { ctx } = check();
    const root = tempDir();
    checkOrWrite(ctx, path.join(root, "gone.md"), "x", null, root);
    const ok = path.join(root, "ok.md");
    fs.writeFileSync(ok, "x\n");
    checkOrWrite(ctx, ok, "x", null, root);
    assert.equal(ctx.state.driftFound, true);
  });
});

describe("R16 modes of generated files", { skip: POSIX }, () => {
  for (const [mask, want] of [
    [0o022, 0o644],
    [0o002, 0o664],
    [0o077, 0o600],
  ] as const) {
    test(`a new file is 0666 & ~umask under umask ${mask.toString(8).padStart(3, "0")}`, () => {
      withUmask(mask, () => {
        const { ctx } = makeCtx();
        const root = tempDir();
        const file = path.join(root, "new.md");
        checkOrWrite(ctx, file, "x", null, root);
        assert.equal(modeOf(file), want);
      });
    });
  }

  test("a rewritten file keeps its existing mode, whatever the umask", () => {
    for (const existing of [0o600, 0o640, 0o755]) {
      withUmask(0o022, () => {
        const { ctx } = makeCtx();
        const root = tempDir();
        const file = path.join(root, "old.md");
        fs.writeFileSync(file, "stale");
        fs.chmodSync(file, existing);
        checkOrWrite(ctx, file, "fresh", null, root);
        assert.equal(bytes(file), "fresh\n");
        assert.equal(modeOf(file), existing);
      });
    }
  });
});

describe("issue 2589 checkOrWrite leaves an identical file untouched", () => {
  const PAST = new Date("2001-01-01T00:00:00Z");
  const mtime = (file: string): number => fs.statSync(file).mtimeMs;

  test("identical bytes keep the modification time, and the file is still announced", () => {
    const { ctx, out } = makeCtx();
    const root = tempDir();
    const file = path.join(root, "same.md");
    fs.writeFileSync(file, "x\ny\n");
    fs.utimesSync(file, PAST, PAST);
    checkOrWrite(ctx, file, "x\r\ny\n\n", null, root);
    assert.equal(mtime(file), PAST.getTime(), "an identical file was rewritten");
    assert.deepEqual(out, [`  Generated: ${file}`]);
  });

  test("different bytes are still rewritten", () => {
    const { ctx } = makeCtx();
    const root = tempDir();
    const file = path.join(root, "diff.md");
    fs.writeFileSync(file, "stale\n");
    fs.utimesSync(file, PAST, PAST);
    checkOrWrite(ctx, file, "fresh", null, root);
    assert.equal(bytes(file), "fresh\n");
    assert.notEqual(mtime(file), PAST.getTime());
  });
});
