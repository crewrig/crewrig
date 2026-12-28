// pre-push-replay.ts — the mutation-style replay of the build.yml failure classes (spec 0279 R17a). It runs in two
// halves, one per test file: ci-pre-push-replay.test.ts calls defineReplay("a") and ci-pre-push-replay-b.test.ts calls
// defineReplay("b"). Each half makes its own copy of the checkout, so the two run side by side in the governance job.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/ci-pre-push-replay.test.ts
//        node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/ci-pre-push-replay-b.test.ts
// Exit: 0 every row behaves as stated, non-zero otherwise (node:test).
// Finding format: node:test assertion messages naming the row, the exit status and the output.
//
// One mkdtemp copy of the checkout (tracked and staged-or-untracked non-ignored files, working-tree
// content) gets `git init`, a base commit on `main` and a symlinked node_modules; HOME and
// GIT_CONFIG_GLOBAL live in a second mkdtemp directory. Per failure class, a minimal violation is
// committed on a throwaway branch of the copy, then (a) `selectForShas` must SELECT the capability for
// that changeset and (b) `task ci:<id>` alone must exit non-zero with a class-specific marker. Each half
// starts with a control, so a broken copy cannot make a row pass vacuously (plan v2-F4): half "a" runs the
// REAL wrapper once end to end on a benign change (exit 0); half "b", which has no such run, runs one fast
// capability of its own on the same benign change, the way the rows run it (exit 0). Every git call uses
// cwd = the copy, checked to be inside the mkdtemp root first; nothing outside it is touched.
//
// The rows (one minimal violation per class, its capability and its marker) are in pre-push-replay-rows.ts.
// This file has the copy, the controls and the run of each row.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";
import { selectForShas } from "../../lib/ci-pre-push/select.ts";
import { taskEnv } from "../../lib/ci-pre-push/run.ts";
import { git, gitEnv, initRepo } from "./governance-git-fixture.ts";
import { REPO, makeSandbox, runEntry, stageNodeModules } from "./governance-sandbox.ts";
import { append, assertDetected, type Half, ROWS, rowsOf } from "./pre-push-replay-rows.ts";

/** Checkout files, tracked or untracked-but-not-ignored, as the working tree holds them. */
function checkoutFiles(): string[] {
  const listed = spawnSync("git", ["ls-files", "-c", "-o", "--exclude-standard", "-z"], {
    cwd: REPO,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  return listed.stdout.split("\0").filter((f) => f !== "");
}

/** The rows and the controls of one half, on a copy of the checkout made for that half. */
export function defineReplay(half: Half): void {
  describe("ci:pre-push replays the failure classes of the last 60 failed build.yml runs", () => {
    let copy = "";
    let root = "";
    const failed = new Map<string, { status: number | null; out: string }>();

    /** The only git entry of this file: cwd is the copy, proven to be inside the mkdtemp root. */
    const inCopy = (args: readonly string[]): string => {
      assert.ok(copy.startsWith(root + path.sep), `${copy} is not inside ${root}`);
      return git(copy, args);
    };

    const branchFrom = (name: string, mutate: (c: string) => void): string => {
      inCopy(["checkout", "-q", "-f", "-B", name, "main"]);
      mutate(copy);
      inCopy(["add", "-A"]);
      inCopy(["commit", "-q", "-m", `replay ${name}`]);
      return inCopy(["rev-parse", "HEAD"]);
    };

    before(() => {
      root = makeSandbox("ci-pre-push-replay-");
      copy = path.join(root, "tree");
      fs.mkdirSync(copy);
      for (const rel of checkoutFiles()) {
        const from = path.join(REPO, rel);
        if (!fs.lstatSync(from, { throwIfNoEntry: false })?.isFile()) continue;
        const to = path.join(copy, rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
      // build-components refuses a linked js-yaml: really copy the production closure, link the rest.
      stageNodeModules(copy);
      for (const entry of fs.readdirSync(path.join(REPO, "node_modules"))) {
        const link = path.join(copy, "node_modules", entry);
        if (!fs.existsSync(link)) fs.symlinkSync(path.join(REPO, "node_modules", entry), link);
      }
      initRepo(copy, "main");
      fs.appendFileSync(path.join(copy, ".git/info/exclude"), "node_modules\n");
      inCopy(["add", "-A"]);
      inCopy(["commit", "-q", "-m", "base"]);
    });

    it("the two halves add up to every row, each row once", () => {
      const ids = (h: Half): string[] => rowsOf(h).map((row) => row.id);
      assert.deepEqual([...ids("a"), ...ids("b")].sort(), ROWS.map((row) => row.id).sort());
    });

    if (half === "a") {
      it("control: the real wrapper passes end to end on a benign Markdown edit", () => {
        branchFrom("replay-control", (c) =>
          append(c, "docs/what-is-crewrig.md", "\nControl line.\n"),
        );
        const r = runEntry(path.join(copy, "scripts/ci-pre-push.ts"), {
          cwd: copy,
          env: gitEnv({
            CREWRIG_PRE_PUSH_BASE: "main",
            // Task derives REPO_DIR from $PWD, which a child with another cwd inherits stale.
            PWD: copy,
            CREWRIG_PRE_PUSH_REFS: undefined,
            CREWRIG_PR_DRAFT: undefined,
            FORCE: undefined,
          }),
        });
        const out = `${r.stdout}\n${r.stderr}`;
        assert.equal(r.status, 0, `the unmutated copy must pass:\n${out}`);
        assert.match(out, /running \d+ check\(s\):.*lint-markdown/, out);
        assert.match(out, /ok\s+lint-markdown/, out);
        assert.doesNotMatch(out, /command not found/, out);
      });
    }

    if (half === "b") {
      // repository-scan rather than lint-markdown: the same Markdown edit selects it, and it is much faster.
      it("control: the unmutated copy passes repository-scan on a benign Markdown edit, run as the rows run it", () => {
        const sha = branchFrom("replay-control-b", (c) =>
          append(c, "docs/what-is-crewrig.md", "\nControl line.\n"),
        );
        const env = gitEnv({ CREWRIG_PRE_PUSH_BASE: "main", PWD: copy });
        const selection = selectForShas(copy, [sha], env);
        assert.ok(
          selection.ids.includes("repository-scan"),
          `repository-scan not selected (selected: ${selection.ids.join(", ")})`,
        );
        const res = spawnSync("task", ["ci:repository-scan"], {
          cwd: copy,
          env: taskEnv("repository-scan", { cwd: copy, baseRef: selection.baseRef, env }) as Record<
            string,
            string
          >,
          encoding: "utf8",
        });
        const out = `${res.stdout}\n${res.stderr}`;
        assert.equal(res.status, 0, `the unmutated copy must pass ci:repository-scan:\n${out}`);
      });
    }

    for (const row of rowsOf(half)) {
      it(`${row.name}: ci:${row.id} is selected and fails`, { todo: row.todo }, () => {
        const sha = branchFrom(`replay-${row.id}`, row.mutate);
        const env = gitEnv({ CREWRIG_PRE_PUSH_BASE: "main", PWD: copy });
        const selection = selectForShas(copy, [sha], env);
        assert.ok(
          selection.ids.includes(row.id),
          `${row.id} not selected for this changeset (selected: ${selection.ids.join(", ")})`,
        );
        const res = spawnSync("task", [`ci:${row.id}`], {
          cwd: copy,
          env: taskEnv(row.id, { cwd: copy, baseRef: selection.baseRef, env }) as Record<
            string,
            string
          >,
          encoding: "utf8",
        });
        const out = `${res.stdout}\n${res.stderr}`;
        failed.set(row.id, { status: res.status, out });
        assertDetected(row, res.status, out);
      });
    }

    if (half === "b") {
      it("changeset coverage is blocked locally by the static net, the path-ownership capability", () => {
        // Changeset coverage is an exhaustive CI-only net (docs/ci-reference-format.md:314, spec 0251):
        // the same class, a changed file no capability filter owns, is caught by `path-ownership`,
        // whose failing run is the "unowned tracked file" row above (no second 20 s run). Both sit in half "b".
        const unowned = failed.get("path-ownership");
        assert.ok(unowned, "the path-ownership row must have run before this one");
        assert.notEqual(unowned.status, 0, unowned.out);
      });
    }
  });
}
