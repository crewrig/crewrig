// Spec 0009 R15 (issue #2573): the amendment rules read the base copy at the merge-base of HEAD and
// the base branch, not at its tip. Moved here from spec-linter-amendment.test.ts, which exceeded
// the Oxlint max-lines limit. Shared fixtures: lib/spec-linter-amendment-fixtures.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  git,
  gitFixture,
  lintSandbox,
  renderSpec,
  runLinter,
  type Fixture,
  type LintResult,
} from "./lib/spec-linter-fixtures.ts";
import {
  amendedSpec,
  BRANCH,
  delta,
  DELTA,
  fails,
  G2,
  G3,
  passes,
  SPEC,
  T,
} from "./lib/spec-linter-amendment-fixtures.ts";

const req = (n: number, text = `Requirement ${n} text.`): string => `${n}. ${text}`;

const reqList = (lines: readonly string[]): string => lines.join("\n");

// Issue #2573 (spec 0009 R15). A checkout of a stale merge ref is merge(base_old, change) while
// origin/main has moved on. R11-R14 judge the change against the base copy at the merge-base of
// HEAD and the base branch, so a commit the base gained and the checkout does not hold is not
// attributed to the change. Each race below lands on main a commit the checkout does not contain.
const UPSTREAM = "origin/main";
const SIBLING_SPEC = "specs/0600-sibling.md";
const DOC = "docs/feature.md";

const sibling = (version: string, title = "# Sibling"): string =>
  renderSpec({
    id: "0600",
    slug: "sibling",
    status: "implemented",
    version,
    title,
    extraFm: "interaction-mode: AUTO",
  });

/** Stages what was written under specs/ and docs/, then commits it. */
function commitChanges(root: string, message: string): void {
  const paths = ["specs", "docs"].filter((p) => fs.existsSync(path.join(root, p)));
  git(root, "add", "-A", "--", ...paths);
  git(root, "commit", "-q", "-m", message);
}

interface Race {
  /** What main holds at the branch point. */
  readonly base: Readonly<Record<string, string>>;
  /** Writes the change under test, committed on BRANCH. */
  readonly change: (fx: Fixture) => void;
  /** Writes what main gained after the branch point. */
  readonly landed?: (fx: Fixture) => void;
  /** Removes what main deleted after the branch point. */
  readonly landedGone?: readonly string[];
  /** Merges into the new tip (merge_group) instead of the branch point (a stale merge ref). */
  readonly intoTip?: boolean;
}

/**
 * The CI checkout: BRANCH merged into the branch point, or into the new tip for merge_group. The
 * branch point is returned too: it is the merge-base whenever the checkout is behind the tip.
 */
function raced(r: Race): LintResult & { readonly branchPoint: string } {
  const fx = gitFixture({ files: r.base });
  const point = git(fx.root, "rev-parse", "HEAD").trim();
  git(fx.root, "checkout", "-q", "-b", BRANCH);
  r.change(fx);
  commitChanges(fx.root, "change under test");
  git(fx.root, "checkout", "-q", "main");
  r.landed?.(fx);
  for (const g of r.landedGone ?? []) git(fx.root, "rm", "-q", g);
  commitChanges(fx.root, "landed on main");
  git(fx.root, "fetch", "-q", "origin");
  const tip = git(fx.root, "rev-parse", "main").trim();
  git(fx.root, "checkout", "-q", "--detach", r.intoTip ? tip : point);
  git(fx.root, "merge", "-q", "--no-ff", "--no-edit", BRANCH);
  const result = runLinter(fx.root, ["specs"], {
    env: { BASE_REF: UPSTREAM, BRANCH_NAME: BRANCH },
  });
  return { ...result, branchPoint: point };
}

/**
 * A shallow clone whose branch and origin/main share no commit within the clone: both are fetched
 * at depth 1 from a source repository, so `git merge-base` finds nothing.
 */
function shallowCheckout(edit: (fx: Fixture) => void): LintResult {
  const src = gitFixture({ remote: false, files: { [SPEC]: amendedSpec() } });
  git(src.root, "checkout", "-q", "-b", BRANCH);
  edit(src);
  commitChanges(src.root, "change under test");
  git(src.root, "checkout", "-q", "main");
  const shallow = lintSandbox("spec-linter-shallow-");
  const url = `file://${src.root}`;
  git(shallow, "init", "-q");
  git(shallow, "fetch", "-q", "--depth=1", url, `+refs/heads/${BRANCH}:refs/heads/${BRANCH}`);
  git(shallow, "fetch", "-q", "--depth=1", url, "+refs/heads/main:refs/remotes/origin/main");
  git(shallow, "checkout", "-q", BRANCH);
  return runLinter(shallow, ["specs"], { env: { BASE_REF: UPSTREAM, BRANCH_NAME: BRANCH } });
}

describe("R15 — the base copy is read at the merge-base (issue #2573)", () => {
  const BOTH = { [SPEC]: amendedSpec(), [SIBLING_SPEC]: sibling("1.0.0") };
  const change = (fx: Fixture): void => fx.put(DOC, "branch work\n");
  const bumpSibling = (fx: Fixture): void =>
    fx.put(SIBLING_SPEC, sibling("1.0.1", "# Sibling, revised"));

  test(
    "a checkout merging into a base one commit behind a tip that bumped a spec passes",
    T,
    () => {
      const r = raced({ base: BOTH, change, landed: bumpSibling });
      passes(r);
      assert.ok(!r.output.includes("merge-base"), `a notice on the normal path\n${r.output}`);
    },
  );

  test(
    "the same checkout with its own unbumped spec change fails, and the sibling is not named",
    T,
    () => {
      const r = raced({
        base: BOTH,
        change: (fx) => fx.put(SPEC, amendedSpec({ title: "# Title, reworded by the branch" })),
        landed: bumpSibling,
      });
      fails(r, G2, SPEC);
      assert.ok(!r.output.includes(SIBLING_SPEC), `the sibling's spec is named\n${r.output}`);
    },
  );

  test("behind the tip, a version failure names origin/main at its merge-base", T, () => {
    const r = raced({
      base: BOTH,
      change: (fx) => fx.put(SPEC, amendedSpec({ title: "# Title, reworded by the branch" })),
      landed: bumpSibling,
    });
    fails(r, G2, SPEC);
    const at = `origin/main at its merge-base ${r.branchPoint.slice(0, 12)}`;
    assert.ok(
      r.output.includes(`content changed against ${at} without`),
      `no merge-base\n${r.output}`,
    );
  });

  test("behind the tip, a requirement failure names origin/main at its merge-base", T, () => {
    const r = raced({
      base: BOTH,
      change: (fx) =>
        fx.put(SPEC, amendedSpec({ version: "1.0.1", reqs: reqList([1, 2].map((n) => req(n))) })),
      landed: bumpSibling,
    });
    fails(r, G3, SPEC);
    const at = `origin/main at its merge-base ${r.branchPoint.slice(0, 12)}`;
    assert.ok(r.output.includes(`R3 exists on ${at} but is absent`), `no merge-base\n${r.output}`);
  });

  test("at the tip, a version failure names origin/main alone", T, () => {
    const r = raced({
      base: BOTH,
      change: (fx) => fx.put(SPEC, amendedSpec({ title: "# Title, reworded by the branch" })),
      landed: bumpSibling,
      intoTip: true,
    });
    fails(r, G2, SPEC);
    assert.ok(
      r.output.includes("content changed against origin/main without a strictly higher version"),
      `the message changed at the tip\n${r.output}`,
    );
    assert.ok(!r.output.includes("merge-base"), `a merge-base named at the tip\n${r.output}`);
  });

  test("a requirement added on main (R13) does not fail a checkout without it", T, () => {
    const four = reqList([1, 2, 3, 4].map((n) => req(n)));
    passes(
      raced({
        base: { [SPEC]: amendedSpec() },
        change,
        landed: (fx) => fx.put(SPEC, amendedSpec({ version: "1.0.1", reqs: four })),
      }),
    );
  });

  test(
    "a legacy delta removed on main (R11) does not fail a checkout that still holds it",
    T,
    () => {
      passes(
        raced({
          base: { [SPEC]: amendedSpec(), [DELTA]: delta(DELTA) },
          change,
          landedGone: [DELTA],
        }),
      );
    },
  );

  test(
    "a spec with a legacy delta amended on main (R14) does not fail a checkout holding the delta",
    T,
    () => {
      passes(
        raced({
          base: { [SPEC]: amendedSpec(), [DELTA]: delta(DELTA) },
          change,
          landed: (fx) =>
            fx.put(SPEC, amendedSpec({ version: "1.0.1", title: "# Folded on main" })),
          landedGone: [DELTA],
        }),
      );
    },
  );

  test("a branch that has itself merged main passes", T, () => {
    const fx = gitFixture({ files: BOTH });
    git(fx.root, "checkout", "-q", "-b", BRANCH);
    change(fx);
    commitChanges(fx.root, "change under test");
    git(fx.root, "checkout", "-q", "main");
    bumpSibling(fx);
    commitChanges(fx.root, "main bumps the sibling");
    git(fx.root, "checkout", "-q", BRANCH);
    git(fx.root, "merge", "-q", "--no-ff", "--no-edit", "main");
    git(fx.root, "checkout", "-q", "main");
    fx.put(SIBLING_SPEC, sibling("1.0.2", "# Sibling, revised again"));
    commitChanges(fx.root, "main bumps the sibling again");
    git(fx.root, "fetch", "-q", "origin");
    git(fx.root, "checkout", "-q", BRANCH);
    passes(runLinter(fx.root, ["specs"], { env: { BASE_REF: UPSTREAM, BRANCH_NAME: BRANCH } }));
  });

  test(
    "a checkout containing the tip, where a sibling already claimed the version, still fails",
    T,
    () => {
      const r = raced({
        base: { [SPEC]: amendedSpec() },
        change: (fx) =>
          fx.put(
            SPEC,
            amendedSpec({
              version: "1.0.1",
              reqs: reqList([
                "1. Requirement 1, reworded by the branch.",
                "2. Requirement 2 text.",
                "3. Requirement 3 text.",
              ]),
            }),
          ),
        landed: (fx) =>
          fx.put(SPEC, amendedSpec({ version: "1.0.1", title: "# Title, reworded by main" })),
        intoTip: true,
      });
      fails(r, G2, SPEC);
    },
  );

  test(
    "with no merge-base (a shallow clone) the tip is read and a notice names origin/main",
    T,
    () => {
      const r = shallowCheckout((fx) =>
        fx.put(SPEC, amendedSpec({ title: "# Title, branch edit" })),
      );
      fails(r, G2, SPEC);
      assert.match(r.output, /NOTICE[^\n]*origin\/main/);
    },
  );

  test(
    "with no merge-base a bumped change still passes against the tip, and the notice is printed",
    T,
    () => {
      const r = shallowCheckout((fx) =>
        fx.put(SPEC, amendedSpec({ version: "1.0.1", title: "# Title, branch edit" })),
      );
      assert.equal(r.status, 0, r.output);
      assert.match(r.output, /NOTICE[^\n]*origin\/main/);
    },
  );
});
