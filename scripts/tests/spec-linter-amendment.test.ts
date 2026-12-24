// Ticket #2323 (ADR-0029, spec 0009 R11-R14): the spec linter enforces "amend a spec in place".
// Four diff-based checks against the base branch (BASE_REF=main, change = commits on a branch):
//   G1  a `*.delta-NN.md` absent from the base is rejected (edit, status flip, deletion pass)
//   G2  a merged spec whose content changed needs a strictly higher `version`; the content-change
//       predicate exempts ONLY the frontmatter `status` and `superseded-by` lines
//   G3  every top-level requirement number on the base stays present (tombstone keeps it);
//       accepted forms: `N.` (ordinal), `RN.`, `**RN.**`
//   G4  a content change to a spec that still has legacy delta files fails ("fold first"); a
//       status-only flip and a `superseded` edit pass
// Assumed message markers (the developer matches them, or edits the constants below):
const G1 = "new delta-spec";
const G2 = "version";
const G3 = "requirement";
const G4 = "fold";
// Every failing case also asserts the offending spec path is named and the exit status is 1.
// Legacy delta files are exempt from G2/G3 (they carry no requirement numbering contract).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import {
  commitAll,
  git,
  gitFixture,
  lintSandbox,
  renderSpec,
  runLinter,
  type Fixture,
  type LintResult,
} from "./lib/spec-linter-fixtures.ts";
import { lifecycleSpecText } from "./lib/spec-linter-lifecycle.ts";

const T = { timeout: 60_000 };
const BRANCH = "amend/test";
const SPEC = "specs/0500-amended.md";
const DELTA = "specs/0500-amended.delta-01.md";
const NEW_DELTA = "specs/0500-amended.delta-02.md";

type Style = "ordinal" | "label" | "bold";

interface SpecShape {
  readonly version?: string;
  readonly status?: string;
  readonly mode?: string;
  readonly supersededBy?: string;
  /** Requirement lines (already formatted), joined by blank lines. */
  readonly reqs?: string;
  readonly title?: string;
}

const req = (style: Style, n: number, text = `Requirement ${n} text.`): string =>
  style === "ordinal"
    ? `${n}. ${text}`
    : style === "label"
      ? `R${n}. ${text}`
      : `**R${n}.** ${text}`;

const tomb = (style: Style, n: number): string =>
  style === "ordinal"
    ? `${n}. **R${n} — removed** (see #2323).`
    : style === "label"
      ? `R${n}. — removed (see #2323).`
      : `**R${n}.** — removed (see #2323).`;

const reqList = (style: Style, lines: readonly string[]): string =>
  lines.join(style === "ordinal" ? "\n" : "\n\n");

const threeReqs = (style: Style): string =>
  reqList(
    style,
    [1, 2, 3].map((n) => req(style, n)),
  );

function spec(o: SpecShape = {}, style: Style = "ordinal"): string {
  const status = o.status ?? "implemented";
  const extra = [
    `interaction-mode: ${o.mode ?? "AUTO"}`,
    o.supersededBy ? `superseded-by: "${o.supersededBy}"` : "",
  ]
    .filter((l) => l !== "")
    .join("\n");
  return renderSpec({
    id: "0500",
    slug: "amended",
    status,
    version: o.version ?? "1.0.0",
    extraFm: extra,
    title: o.title,
    headings: `## Intent\n\n## Requirements\n\n${o.reqs ?? threeReqs(style)}\n\n## Scenarios\n\n## Out of scope\n\n## Open questions`,
  });
}

const delta = (fname: string, status = "implemented"): string =>
  lifecycleSpecText(fname.replace("specs/", ""), status, 123);

/** `main` holds the given files; the change under test (written by `change`) sits on a branch. */
function amend(
  base: Readonly<Record<string, string>>,
  change: (fx: Fixture) => void,
  gone: readonly string[] = [],
): LintResult {
  const fx = gitFixture({ remote: false, files: base });
  git(fx.root, "checkout", "-q", "-b", BRANCH);
  change(fx);
  for (const g of gone) git(fx.root, "rm", "-q", g);
  commitAll(fx.root, "change under test");
  return runLinter(fx.root, ["specs"], { env: { BASE_REF: "main", BRANCH_NAME: BRANCH } });
}

function fails(r: LintResult, marker: string, file = SPEC): void {
  assert.equal(r.status, 1, r.output);
  assert.ok(r.output.includes(file), `path ${file} not named\n${r.output}`);
  assert.ok(r.output.toLowerCase().includes(marker.toLowerCase()), `no "${marker}"\n${r.output}`);
}

function passes(r: LintResult): void {
  assert.equal(r.status, 0, r.output);
  for (const m of [G1, G3, G4]) {
    assert.ok(!r.output.toLowerCase().includes(m.toLowerCase()), `unexpected "${m}"\n${r.output}`);
  }
}

const BASE = { [SPEC]: spec() };
const WITH_LEGACY = { [SPEC]: spec(), [DELTA]: delta(DELTA) };

describe("G1 — no new delta-spec file (ADR-0029)", () => {
  test("a new delta absent from the base fails, even approved", T, () => {
    const r = amend(BASE, (fx) => fx.put(NEW_DELTA, delta(NEW_DELTA, "approved")));
    fails(r, G1, NEW_DELTA);
  });

  test("editing a legacy delta body passes", T, () => {
    passes(amend(WITH_LEGACY, (fx) => fx.put(DELTA, delta(DELTA) + "\nLegacy edit.\n")));
  });

  test("a status-only flip of a legacy delta passes", T, () => {
    const base = { [SPEC]: spec(), [DELTA]: delta(DELTA, "approved") };
    passes(amend(base, (fx) => fx.put(DELTA, delta(DELTA, "implemented"))));
  });

  test("deleting a legacy delta passes", T, () => {
    passes(amend(WITH_LEGACY, () => {}, [DELTA]));
  });
});

describe("G2 — a content change needs a strictly higher version", () => {
  test("body changed, version unchanged: fails", T, () => {
    const r = amend(BASE, (fx) => fx.put(SPEC, spec({ title: "# Title, reworded" })));
    fails(r, G2);
  });

  test("body changed, version lowered: fails", T, () => {
    const base = { [SPEC]: spec({ version: "1.2.0" }) };
    const r = amend(base, (fx) => fx.put(SPEC, spec({ version: "1.1.0", title: "# Reworded" })));
    fails(r, G2);
  });

  test("body changed, version bumped: passes", T, () => {
    passes(amend(BASE, (fx) => fx.put(SPEC, spec({ version: "1.0.1", title: "# Reworded" }))));
  });

  test("the comparison is numeric SemVer, not lexicographic (1.0.9 to 1.0.10)", T, () => {
    const base = { [SPEC]: spec({ version: "1.0.9" }) };
    passes(amend(base, (fx) => fx.put(SPEC, spec({ version: "1.0.10", title: "# Reworded" }))));
  });

  test("a status-only flip (approved to implemented) needs no bump", T, () => {
    const base = { [SPEC]: spec({ status: "approved" }) };
    passes(amend(base, (fx) => fx.put(SPEC, spec({ status: "implemented" }))));
  });

  test("a superseded transition (status and superseded-by only) needs no bump", T, () => {
    passes(amend(BASE, (fx) => fx.put(SPEC, spec({ status: "superseded", supersededBy: "0501" }))));
  });

  test("an interaction-mode change without a bump fails (not exempt)", T, () => {
    const r = amend(BASE, (fx) => fx.put(SPEC, spec({ mode: "INTERMEDIATE" })));
    fails(r, G2);
  });

  test("an interaction-mode change with a bump passes", T, () => {
    passes(amend(BASE, (fx) => fx.put(SPEC, spec({ mode: "INTERMEDIATE", version: "1.0.1" }))));
  });

  test("a spec new on the branch is not subject to G2", T, () => {
    passes(
      amend(BASE, (fx) =>
        fx.put(
          "specs/0501-brand-new.md",
          renderSpec({
            id: "0501",
            slug: "brand-new",
            status: "approved",
            extraFm: "interaction-mode: AUTO",
          }),
        ),
      ),
    );
  });
});

describe("G3 — requirement numbers never disappear", () => {
  for (const style of ["ordinal", "label", "bold"] as const) {
    const base = { [SPEC]: spec({}, style) };
    const bumped = (reqs: string) => spec({ version: "2.0.0", reqs }, style);

    test(`${style} form: removing the last requirement fails`, T, () => {
      const reqs = reqList(style, [req(style, 1), req(style, 2)]);
      const r = amend(base, (fx) => fx.put(SPEC, bumped(reqs)));
      fails(r, G3);
      assert.ok(/\b3\b|R3/.test(r.output), `the missing number is not named\n${r.output}`);
    });

    test(`${style} form: a tombstone in its place passes`, T, () => {
      const reqs = reqList(style, [req(style, 1), req(style, 2), tomb(style, 3)]);
      passes(amend(base, (fx) => fx.put(SPEC, bumped(reqs))));
    });

    test(`${style} form: adding a requirement passes`, T, () => {
      const reqs = reqList(
        style,
        [1, 2, 3, 4].map((n) => req(style, n)),
      );
      passes(amend(base, (fx) => fx.put(SPEC, bumped(reqs))));
    });
  }

  // Renumbering is the realistic way to hide a removal (a literal gap is markdownlint MD029).
  test("ordinal form: removing a middle requirement and renumbering fails", T, () => {
    const reqs = "1. Requirement 1 text.\n2. Requirement 3 text.";
    const r = amend(BASE, (fx) => fx.put(SPEC, spec({ version: "2.0.0", reqs })));
    fails(r, G3);
  });

  // The G3 message quotes the tombstone forms it suggests. Each quoted form, with the issue
  // number filled in, must be accepted as written in a spec of its own numbering style.
  test("every tombstone form the G3 message suggests is accepted", T, () => {
    const reqs = reqList("ordinal", [req("ordinal", 1), req("ordinal", 2)]);
    const failing = amend(BASE, (fx) => fx.put(SPEC, spec({ version: "2.0.0", reqs })));
    fails(failing, G3);
    const forms = [...failing.output.matchAll(/"([^"]*\(see #NNNN\)\.)"/g)].map((m) => m[1]);
    assert.equal(forms.length, 3, `expected the three suggested forms\n${failing.output}`);
    for (const form of forms) {
      const line = form.replace("#NNNN", "#2323");
      const style: Style = line.startsWith("**")
        ? "bold"
        : line.startsWith("R")
          ? "label"
          : "ordinal";
      const tombstoned = reqList(style, [req(style, 1), req(style, 2), line]);
      passes(
        amend({ [SPEC]: spec({}, style) }, (fx) =>
          fx.put(SPEC, spec({ version: "2.0.0", reqs: tombstoned }, style)),
        ),
      );
    }
  });
});

describe("G3 and the fold — a delta-removed requirement becomes a tombstone", () => {
  const removing = delta(DELTA).replace("## REMOVED", "## REMOVED\n\n- R2 — dropped.");
  const base = { [SPEC]: spec({ version: "1.0.0" }), [DELTA]: removing };

  test("fold with a tombstone for the removed requirement passes", T, () => {
    const reqs = ["1. Requirement 1 text.", tomb("ordinal", 2), "3. Requirement 3 text."].join(
      "\n",
    );
    passes(amend(base, (fx) => fx.put(SPEC, spec({ version: "2.0.0", reqs })), [DELTA]));
  });

  test("fold that drops the removed requirement and renumbers fails", T, () => {
    const reqs = "1. Requirement 1 text.\n2. Requirement 3 text.";
    const r = amend(base, (fx) => fx.put(SPEC, spec({ version: "2.0.0", reqs })), [DELTA]);
    fails(r, G3);
  });
});

describe("G4 — fold legacy deltas before amending a spec", () => {
  test("a content change while a legacy delta remains fails", T, () => {
    const r = amend(WITH_LEGACY, (fx) =>
      fx.put(SPEC, spec({ version: "1.0.1", title: "# Reworded" })),
    );
    fails(r, G4);
    assert.ok(r.output.includes(DELTA), `the remaining delta is not named\n${r.output}`);
  });

  test("a content change that deletes the legacy delta in the same change passes", T, () => {
    passes(
      amend(WITH_LEGACY, (fx) => fx.put(SPEC, spec({ version: "1.1.0", title: "# Folded" })), [
        DELTA,
      ]),
    );
  });

  test("a status-only flip passes although a legacy delta remains", T, () => {
    const base = { [SPEC]: spec({ status: "approved" }), [DELTA]: delta(DELTA) };
    passes(amend(base, (fx) => fx.put(SPEC, spec({ status: "implemented" }))));
  });

  test("a superseded edit passes although a legacy delta remains", T, () => {
    passes(
      amend(WITH_LEGACY, (fx) =>
        fx.put(SPEC, spec({ status: "superseded", supersededBy: "0501" })),
      ),
    );
  });

  test("a legacy delta of ANOTHER spec does not block the amendment", T, () => {
    const other = "specs/0600-other.delta-01.md";
    const base = { [SPEC]: spec(), [other]: delta(other) };
    passes(amend(base, (fx) => fx.put(SPEC, spec({ version: "1.0.1", title: "# Reworded" }))));
  });
});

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

/** The CI checkout: BRANCH merged into the branch point, or into the new tip for merge_group. */
function raced(r: Race): LintResult {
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
  return runLinter(fx.root, ["specs"], { env: { BASE_REF: UPSTREAM, BRANCH_NAME: BRANCH } });
}

/**
 * A shallow clone whose branch and origin/main share no commit within the clone: both are fetched
 * at depth 1 from a source repository, so `git merge-base` finds nothing.
 */
function shallowCheckout(edit: (fx: Fixture) => void): LintResult {
  const src = gitFixture({ remote: false, files: { [SPEC]: spec() } });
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
  const BOTH = { [SPEC]: spec(), [SIBLING_SPEC]: sibling("1.0.0") };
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
        change: (fx) => fx.put(SPEC, spec({ title: "# Title, reworded by the branch" })),
        landed: bumpSibling,
      });
      fails(r, G2, SPEC);
      assert.ok(!r.output.includes(SIBLING_SPEC), `the sibling's spec is named\n${r.output}`);
    },
  );

  test("a requirement added on main (R13) does not fail a checkout without it", T, () => {
    const four = reqList(
      "ordinal",
      [1, 2, 3, 4].map((n) => req("ordinal", n)),
    );
    passes(
      raced({
        base: { [SPEC]: spec() },
        change,
        landed: (fx) => fx.put(SPEC, spec({ version: "1.0.1", reqs: four })),
      }),
    );
  });

  test(
    "a legacy delta removed on main (R11) does not fail a checkout that still holds it",
    T,
    () => {
      passes(
        raced({ base: { [SPEC]: spec(), [DELTA]: delta(DELTA) }, change, landedGone: [DELTA] }),
      );
    },
  );

  test(
    "a spec with a legacy delta amended on main (R14) does not fail a checkout holding the delta",
    T,
    () => {
      passes(
        raced({
          base: { [SPEC]: spec(), [DELTA]: delta(DELTA) },
          change,
          landed: (fx) => fx.put(SPEC, spec({ version: "1.0.1", title: "# Folded on main" })),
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
        base: { [SPEC]: spec() },
        change: (fx) =>
          fx.put(
            SPEC,
            spec({
              version: "1.0.1",
              reqs: reqList("ordinal", [
                "1. Requirement 1, reworded by the branch.",
                "2. Requirement 2 text.",
                "3. Requirement 3 text.",
              ]),
            }),
          ),
        landed: (fx) =>
          fx.put(SPEC, spec({ version: "1.0.1", title: "# Title, reworded by main" })),
        intoTip: true,
      });
      fails(r, G2, SPEC);
    },
  );

  test(
    "with no merge-base (a shallow clone) the tip is read and a notice names origin/main",
    T,
    () => {
      const r = shallowCheckout((fx) => fx.put(SPEC, spec({ title: "# Title, branch edit" })));
      fails(r, G2, SPEC);
      assert.match(r.output, /NOTICE[^\n]*origin\/main/);
    },
  );

  test(
    "with no merge-base a bumped change still passes against the tip, and the notice is printed",
    T,
    () => {
      const r = shallowCheckout((fx) =>
        fx.put(SPEC, spec({ version: "1.0.1", title: "# Title, branch edit" })),
      );
      assert.equal(r.status, 0, r.output);
      assert.match(r.output, /NOTICE[^\n]*origin\/main/);
    },
  );
});
