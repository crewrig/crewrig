// spec-linter-size-warning.test.ts — spec 0273 R8-R10: the non-failing size warning. A visited spec
// or delta file above 40960 bytes draws one [WARN] line only when it is also larger than its copy
// at the merge base (0 when absent there, renamed ones included). With no merge base the check does
// not run, and one line says so. The exit code and the error count never change.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  commitAll,
  type Fixture,
  git,
  gitFixture,
  newFixture,
  renderSpec,
  runLinter,
  type SpecOpts,
} from "./lib/spec-linter-fixtures.ts";

const T = { timeout: 60_000 };
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LIMIT = 40960;
const BRANCH = "size/test";
const SPEC = "specs/0001-sized.md";
const BASE = "specs/0002-base.md";
// Approved, not draft: a spec a change adds as `draft` fails the change (spec 0168 R1, spec 0109
// R19) outside a draft PR. A non-draft spec needs `interaction-mode`.
const APPROVED: SpecOpts = { status: "approved", extraFm: "interaction-mode: AUTO" };
const baseSpec = renderSpec({ id: "0002", slug: "base", ...APPROVED });

/** A lint-clean spec of exactly `size` bytes (the filler is a plain paragraph). */
function specOfSize(size: number, o: SpecOpts = {}): string {
  let text = `${renderSpec({ id: "0001", slug: "sized", ...APPROVED, ...o })}\n`;
  let remaining = size - Buffer.byteLength(text);
  while (remaining > 0) {
    const len = remaining > 160 ? 79 : remaining >= 82 ? remaining - 81 : remaining - 1;
    const line = `${"x".repeat(Math.max(len, 1))}\n`;
    text += line;
    remaining -= line.length;
  }
  assert.equal(Buffer.byteLength(text), size);
  return text;
}

/** The [WARN] line the linter prints for SPEC (a path-scoped run names it as given). */
const warn = (size: number, base: number): string =>
  `[WARN] ${SPEC} is ${size} bytes (base ${base} bytes), above the ${LIMIT}-byte spec size threshold; see docs/spec-format.md -> Splitting an oversized spec.`;

/** Output with `\` separators read as `/`: a full scan joins paths with the OS separator. */
const posix = (s: string): string => s.replace(/\\/g, "/");

const withoutWarn = (s: string): string =>
  s
    .split("\n")
    .filter((l) => !l.includes("[WARN]"))
    .join("\n");

/** `main` holds `base` (path -> text); the change under test is `change`, committed on BRANCH. */
function changeOn(base: Readonly<Record<string, string>>, change: (fx: Fixture) => void): Fixture {
  const fx = gitFixture({ files: base });
  git(fx.root, "checkout", "-q", "-b", BRANCH);
  change(fx);
  commitAll(fx.root, "change under test");
  return fx;
}

/**
 * `main` holds `base` at the branch point and the change under test is committed on BRANCH. Then
 * `landed` writes what main gained after the branch point, `origin/main` moves to that new tip, and
 * BRANCH is checked out again: the merge-base is the branch point, the base tip is `main`.
 */
function divergedBase(
  base: Readonly<Record<string, string>>,
  change: (fx: Fixture) => void,
  landed: (fx: Fixture) => void,
): Fixture {
  const fx = gitFixture({ files: base });
  git(fx.root, "checkout", "-q", "-b", BRANCH);
  change(fx);
  commitAll(fx.root, "change under test");
  git(fx.root, "checkout", "-q", "main");
  landed(fx);
  commitAll(fx.root, "landed on main");
  git(fx.root, "fetch", "-q", "origin");
  git(fx.root, "checkout", "-q", BRANCH);
  return fx;
}

/** True when `dir` or one of its ancestors holds `.git`: no "not a work tree" fixture exists there. */
function inWorkTree(dir: string): boolean {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".git"))) return true;
    if (path.dirname(d) === d) return false;
  }
}

describe("spec linter size warning (spec 0273)", () => {
  test("a new oversized spec warns with base size 0 in a path-scoped run", T, () => {
    const fx = changeOn({ [BASE]: baseSpec }, (f) => f.put(SPEC, specOfSize(40961)));
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.ok(r.output.includes(warn(40961, 0)), r.output);
  });

  test("a new oversized spec warns with base size 0 in a full scan", T, () => {
    const fx = changeOn({ [BASE]: baseSpec }, (f) => f.put(SPEC, specOfSize(40961)));
    const r = runLinter(fx.root);
    assert.equal(r.status, 0, r.output);
    assert.ok(posix(r.output).includes(warn(40961, 0)), r.output);
  });

  test("crossing 40960 bytes warns and names the base size", T, () => {
    const fx = changeOn({ [SPEC]: specOfSize(30000) }, (f) =>
      f.put(SPEC, specOfSize(41000, { version: "1.0.1" })),
    );
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.ok(r.output.includes(warn(41000, 30000)), r.output);
  });

  test("growth above 40960 bytes warns with both sizes", T, () => {
    const fx = changeOn({ [SPEC]: specOfSize(41000) }, (f) =>
      f.put(SPEC, specOfSize(41200, { version: "1.0.1" })),
    );
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.ok(r.output.includes(warn(41200, 41000)), r.output);
  });

  test("an unchanged oversized spec is silent in a full scan", T, () => {
    const fx = changeOn({ [SPEC]: specOfSize(41000) }, (f) =>
      f.put("specs/0003-small.md", renderSpec({ id: "0003", slug: "small", ...APPROVED })),
    );
    const r = runLinter(fx.root);
    assert.equal(r.status, 0, r.output);
    assert.doesNotMatch(r.output, /\[WARN\]/);
  });

  test("a shrunk oversized spec that is still above 40960 bytes is silent", T, () => {
    const fx = changeOn({ [SPEC]: specOfSize(41200) }, (f) =>
      f.put(SPEC, specOfSize(41000, { version: "1.0.1" })),
    );
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.doesNotMatch(r.output, /\[WARN\]/);
  });

  test("exactly 40960 bytes does not warn", T, () => {
    const fx = changeOn({ [BASE]: baseSpec }, (f) => f.put(SPEC, specOfSize(LIMIT)));
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.doesNotMatch(r.output, /\[WARN\]/);
  });

  test("a renamed oversized spec counts as new: base size 0", T, () => {
    const fx = changeOn(
      { "specs/0003-old.md": specOfSize(41000, { id: "0003", slug: "old" }) },
      (f) => {
        git(f.root, "mv", "specs/0003-old.md", SPEC);
        f.put(SPEC, specOfSize(41000));
      },
    );
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.ok(r.output.includes(warn(41000, 0)), r.output);
  });

  test("the warning does not change the output of a failing run", T, () => {
    const over = changeOn({ [BASE]: baseSpec }, (f) =>
      f.put(SPEC, specOfSize(40961, { id: "0009" })),
    );
    const small = changeOn({ [BASE]: baseSpec }, (f) =>
      f.put(SPEC, renderSpec({ id: "0009", slug: "sized", ...APPROVED })),
    );
    const a = runLinter(over.root, [SPEC]);
    const b = runLinter(small.root, [SPEC]);
    assert.equal(a.status, 1, a.output);
    assert.equal(b.status, 1, b.output);
    assert.ok(a.output.includes(warn(40961, 0)), a.output);
    assert.doesNotMatch(b.output, /\[WARN\]/);
    assert.equal(withoutWarn(a.output), withoutWarn(b.output));
  });

  test(
    "not a git work tree: no size warning, one skip line naming the size check, exit 0",
    T,
    (t) => {
      const fx = newFixture();
      if (inWorkTree(fx.root)) return t.skip("the temporary directory sits inside a git work tree");
      fx.put(SPEC, specOfSize(40961));
      const r = runLinter(fx.root, [SPEC]);
      assert.equal(r.status, 0, r.output);
      assert.doesNotMatch(r.output, /\[WARN\]/);
      const lines = r.output.split("\n").filter((l) => /size check/.test(l));
      assert.equal(lines.length, 1, r.output);
      assert.match(lines[0], /^\[SKIP\] .*size check \(spec 0273\) did not run/);
    },
  );

  test("unrelated histories: no size warning, one line naming the size check, no crash", T, () => {
    const fx = gitFixture({ files: { [BASE]: baseSpec } });
    git(fx.root, "checkout", "-q", "--orphan", BRANCH);
    fx.put(SPEC, specOfSize(40961));
    commitAll(fx.root, "unrelated change");
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /Linting passed!/);
    assert.doesNotMatch(r.output, /\[WARN\]/);
    const lines = r.output.split("\n").filter((l) => /size check/.test(l));
    assert.equal(lines.length, 1, r.output);
    assert.match(lines[0], /^\[NOTICE\] .*size check \(spec 0273\) did not run/);
  });

  test(
    "no remote inside a git work tree: exit 2 as before, and the message names the size check",
    T,
    () => {
      const fx = gitFixture({ remote: false, files: { [BASE]: baseSpec } });
      fx.put(SPEC, specOfSize(40961));
      const r = runLinter(fx.root, [SPEC]);
      assert.equal(r.status, 2, r.output);
      assert.match(
        r.output,
        /\[ERROR\] Base-branch status check \(spec 0109\) cannot run: no git remote/,
      );
      assert.match(r.output, /size check \(spec 0273\) did not run/);
    },
  );

  test("a file outside the repository has no base copy: silent, no crash", T, () => {
    const fx = gitFixture({ files: { [BASE]: baseSpec } });
    const outside = newFixture("spec-linter-outside-");
    outside.put(SPEC, specOfSize(40961));
    const r = runLinter(fx.root, [path.join(outside.root, SPEC)]);
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /Linting passed!/);
    assert.doesNotMatch(r.output, /\[WARN\]/);
  });

  test("the size check reads the base copy at the merge-base, not at the base tip", T, () => {
    // The merge-base copy is 41000 bytes; the branch grows it to 41100, and main grows it again to
    // 41200. 41100 is above the merge-base copy but not above the tip copy, so only a reading at the
    // merge-base warns, and it names the merge-base size (spec 0009 R15, spec 0273 R8).
    const fx = divergedBase(
      { [SPEC]: specOfSize(41000) },
      (f) => f.put(SPEC, specOfSize(41100, { version: "1.0.1" })),
      (f) => f.put(SPEC, specOfSize(41200, { version: "1.1.0" })),
    );
    const r = runLinter(fx.root, [SPEC]);
    assert.equal(r.status, 0, r.output);
    const warns = r.output.split("\n").filter((l) => l.includes("[WARN]"));
    assert.deepEqual(warns, [warn(41100, 41000)], r.output);
  });

  test("docs/spec-format.md carries the section and the linter bullet", T, () => {
    const doc = fs.readFileSync(path.join(REPO, "docs/spec-format.md"), "utf8");
    assert.match(doc, /^## Splitting an oversized spec$/m);
    assert.match(doc, /larger than 40960 bytes draws a `\[WARN\]` line/);
  });
});
