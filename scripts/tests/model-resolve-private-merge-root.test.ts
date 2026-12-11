// model-resolve-private-merge-root.test.ts — the merge root is private and unpredictable (issue #2273, finding S4 of
// the security pass on PR #2271). A derived root is made by `mkdtemp`, so a `crewrig-mapping-<pid>` that another user
// pre-created, as a directory or as a link, neither changes the merge result nor receives a write. Existence and
// ownership are `lstat` checks: an explicit root that is a link is never followed. Spec 0199 R22 stands: an unusable
// root degrades to the core mapping with a `merge-unavailable` note, it never fails the resolution.
//
// POSIX only: links and ownership are not modelled on Windows.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { mappingInForce, mappingMergeCleanup } from "../lib/model-resolve.ts";
import {
  cleanupTmp,
  makeRun,
  mkTmp,
  offering,
  orgRoot,
} from "./fixtures/build-components/model-resolve-kit.ts";

after(cleanupTmp);
const POSIX =
  process.platform === "win32" ? "skipped: links are not modelled on Windows" : undefined;
const EXTRA = `offerings:\n${offering("extra", 20, "extra-native", "max")}`;
const org = (): string => orgRoot("claude", `target: claude\n${EXTRA}`);

/** The merged document of a run whose derived root is `<base>/crewrig-mapping-<pid>` (planted by `plant`, if any). */
function merged(pid: number, plant?: (squat: string, base: string) => void) {
  const base = mkTmp("shared-tmp");
  plant?.(path.join(base, `crewrig-mapping-${pid}`), base);
  const run = makeRun(org(), {}, { pid, tmpdir: base });
  const handle = mappingInForce(run.ctx, "claude");
  return { base, run, handle, text: fs.readFileSync(handle, "utf8") };
}

const tree = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();

describe("a pre-created crewrig-mapping-<pid> (issue #2273)", { skip: POSIX }, () => {
  const clean = merged(9101);

  test("baseline: a merge writes its document and counter inside a directory it made itself", () => {
    assert.equal(clean.handle.startsWith(`${clean.base}${path.sep}crewrig-mapping-9101-`), true);
    assert.deepEqual(
      clean.run.err.filter((l) => l.includes("merge-unavailable")),
      [],
    );
  });

  test("a directory owned by the user: not used, not written, same merged document", () => {
    const squatted = merged(9102, (squat) => fs.mkdirSync(squat));
    assert.equal(squatted.text, clean.text);
    assert.deepEqual(tree(path.join(squatted.base, "crewrig-mapping-9102")), []);
    assert.equal(
      squatted.handle.startsWith(`${path.join(squatted.base, "crewrig-mapping-9102")}${path.sep}`),
      false,
    );
    assert.deepEqual(
      squatted.run.err.filter((l) => l.includes("merge-unavailable")),
      [],
    );
  });

  test("a link to a directory the user owns: nothing is written into the target, same merged document", () => {
    let target = "";
    const linked = merged(9103, (squat) => {
      target = mkTmp("link-target");
      fs.symlinkSync(target, squat);
    });
    assert.equal(linked.text, clean.text);
    assert.deepEqual(tree(target), [], "the link target received no write");
    assert.equal(fs.readlinkSync(path.join(linked.base, "crewrig-mapping-9103")), target);
    assert.equal(linked.handle.startsWith(`${fs.realpathSync(target)}${path.sep}`), false);
    assert.equal(linked.handle.startsWith(`${target}${path.sep}`), false);
  });

  test("a dangling link: not followed, not created through", () => {
    const base = mkTmp("dangling");
    const gone = path.join(base, "does-not-exist");
    fs.symlinkSync(gone, path.join(base, "crewrig-mapping-9104"));
    const run = makeRun(org(), {}, { pid: 9104, tmpdir: base });
    const handle = mappingInForce(run.ctx, "claude");
    assert.equal(fs.existsSync(handle), true);
    assert.equal(fs.existsSync(gone), false, "the link target was not created through the link");
  });

  test("the derived root is 0700 and one process keeps one root across resolutions and cleanup", () => {
    const base = mkTmp("one-root");
    const run = makeRun(org(), {}, { pid: 9105, tmpdir: base });
    const first = mappingInForce(run.ctx, "claude");
    assert.equal(mappingInForce(run.ctx, "claude"), first);
    const root = path.dirname(path.dirname(first));
    assert.equal(fs.lstatSync(root).mode & 0o777, 0o700);
    mappingMergeCleanup(run.ctx);
    assert.equal(fs.existsSync(root), false);
  });
});

describe(
  "an explicit MAPPING_MERGE_DIR is checked with lstat (issue #2273)",
  { skip: POSIX },
  () => {
    test("a link to a directory the user owns is not followed: core mapping, a note, no write", () => {
      const target = mkTmp("explicit-target");
      const link = path.join(mkTmp("explicit-parent"), "root");
      fs.symlinkSync(target, link);
      const root = org();
      const run = makeRun(root, { MAPPING_MERGE_DIR: link });
      assert.equal(
        mappingInForce(run.ctx, "claude"),
        path.join(root, "model-mappings", "claude.yml"),
      );
      assert.equal(run.err.length, 1);
      assert.match(run.err[0] ?? "", /^mapping-merge-note\tclaude\tmerge-unavailable\troot=/);
      assert.deepEqual(tree(target), []);
    });
  },
);

const NOTE = /^mapping-merge-note\tclaude\tmerge-unavailable\troot=/;
const coreOf = (root: string): string => path.join(root, "model-mappings", "claude.yml");
const ROOT = process.getuid?.() === 0 ? "skipped: root ignores directory modes" : POSIX;

describe("an unusable root degrades to the core mapping (issue #2273)", { skip: POSIX }, () => {
  test(
    "S1: a tmpdir that refuses mkdtemp: core mapping, one note, nothing written",
    { skip: ROOT },
    () => {
      const base = mkTmp("readonly-tmp");
      fs.mkdirSync(path.join(base, "crewrig-mapping-9201"));
      fs.chmodSync(base, 0o555);
      try {
        const root = org();
        const run = makeRun(root, {}, { pid: 9201, tmpdir: base });
        assert.equal(mappingInForce(run.ctx, "claude"), coreOf(root));
        assert.equal(run.err.length, 1);
        assert.match(run.err[0] ?? "", NOTE);
        assert.deepEqual(tree(base), ["crewrig-mapping-9201"]);
        assert.deepEqual(tree(path.join(base, "crewrig-mapping-9201")), []);
      } finally {
        fs.chmodSync(base, 0o755);
      }
    },
  );

  test("S2a: an explicit root writable by the group and others is refused", () => {
    const dir = mkTmp("open-root");
    fs.chmodSync(dir, 0o777);
    const root = org();
    const run = makeRun(root, { MAPPING_MERGE_DIR: dir });
    assert.equal(mappingInForce(run.ctx, "claude"), coreOf(root));
    assert.equal(run.err.length, 1);
    assert.match(run.err[0] ?? "", NOTE);
    assert.deepEqual(tree(dir), []);
  });

  /** A 0700 explicit root already holding the merged document of `claude`; returns it and the document path. */
  function seeded() {
    const dir = mkTmp("private-root");
    fs.chmodSync(dir, 0o700);
    const root = org();
    const first = makeRun(root, { MAPPING_MERGE_DIR: dir });
    const doc = mappingInForce(first.ctx, "claude");
    assert.equal(doc, path.join(dir, path.basename(path.dirname(doc)), "claude.yml"));
    assert.equal(
      first.err.some((l) => l.includes("merge-unavailable")),
      false,
    );
    return { dir, root, doc };
  }

  test("S2b: a document replaced by a link is not returned and its target is untouched", () => {
    const { dir, root, doc } = seeded();
    const planted = path.join(mkTmp("planted"), "claude.yml");
    fs.writeFileSync(planted, "SENTINEL\n");
    fs.rmSync(doc);
    fs.symlinkSync(planted, doc);
    const run = makeRun(root, { MAPPING_MERGE_DIR: dir });
    assert.equal(mappingInForce(run.ctx, "claude"), coreOf(root));
    assert.equal(run.err.length, 1);
    assert.match(run.err[0] ?? "", NOTE);
    assert.equal(fs.readFileSync(planted, "utf8"), "SENTINEL\n");
  });

  test("S2b: a digest directory replaced by a link is not returned and its target is untouched", () => {
    const { dir, root, doc } = seeded();
    const digest = path.dirname(doc);
    const target = mkTmp("planted-dir");
    fs.writeFileSync(path.join(target, "claude.yml"), "SENTINEL\n");
    fs.rmSync(digest, { recursive: true });
    fs.symlinkSync(target, digest);
    const run = makeRun(root, { MAPPING_MERGE_DIR: dir });
    assert.equal(mappingInForce(run.ctx, "claude"), coreOf(root));
    assert.equal(run.err.length, 1);
    assert.match(run.err[0] ?? "", NOTE);
    assert.deepEqual(tree(target), ["claude.yml"]);
    assert.equal(fs.readFileSync(path.join(target, "claude.yml"), "utf8"), "SENTINEL\n");
  });
});
