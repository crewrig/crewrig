// Spec 0325 R11(b): the base of a replay row (v3-F1) over a mkdtemp history whose main moves during a pull request,
// a push row's base, and the outcome precedence (familyVerdict, resolveManual). The per-outcome fixtures and the
// `--check` CLI are in test-select-replay-outcomes.test.ts. Nothing is fetched.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import {
  baseOf,
  familyVerdict,
  parseRows,
  resolveManual,
  type BaseGit,
  type ReplayRow,
  type Verdict,
} from "../lib/test-select/replay.ts";
import { gitBasePort } from "../lib/test-select/replay-git.ts";
import { plainEnv } from "./lib/test-select-fixtures.ts";

const tmp: string[] = [];
after(() => {
  for (const d of tmp) fs.rmSync(d, { recursive: true, force: true });
});

/** git at a fixed commit time, so `--before=<created_at>` has something to select. */
function gitAt(dir: string, iso: string, args: string[]): string {
  const r = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...plainEnv(), GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso },
    },
  );
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
const sha = (dir: string, rev: string): string =>
  gitAt(dir, "2026-12-01T00:00:00Z", ["rev-parse", rev]);

/**
 * main m1 (10:00); a feature branch f1 (10:30) and f2 = f1 + merge of main at m2 (12:30); main m3 (14:00) and the
 * squash commit s (15:00, parent m3) of the pull request. origin/main is main, origin/release/x is m1.
 */
function movingMain() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "replay-base-"));
  tmp.push(dir);
  const at = (iso: string, args: string[]): string => gitAt(dir, iso, args);
  const commit = (iso: string, file: string, msg: string): void => {
    fs.writeFileSync(path.join(dir, file), `${msg}\n`);
    at(iso, ["add", "--", file]);
    at(iso, ["commit", "-q", "-m", msg]);
  };
  at("2026-12-01T10:00:00Z", ["init", "-q", "-b", "main"]);
  commit("2026-12-01T10:00:00Z", "m.txt", "m1");
  const m1 = sha(dir, "HEAD");
  at("2026-12-01T10:30:00Z", ["checkout", "-q", "-b", "feat"]);
  commit("2026-12-01T10:30:00Z", "f.txt", "f1");
  const f1 = sha(dir, "HEAD");
  at("2026-12-01T12:00:00Z", ["checkout", "-q", "main"]);
  commit("2026-12-01T12:00:00Z", "m.txt", "m2");
  const m2 = sha(dir, "HEAD");
  at("2026-12-01T12:30:00Z", ["checkout", "-q", "feat"]);
  at("2026-12-01T12:30:00Z", ["merge", "-q", "--no-ff", "-m", "merge main", "main"]);
  const f2 = sha(dir, "HEAD");
  at("2026-12-01T14:00:00Z", ["checkout", "-q", "main"]);
  commit("2026-12-01T14:00:00Z", "m.txt", "m3");
  const m3 = sha(dir, "HEAD");
  commit("2026-12-01T15:00:00Z", "f.txt", "squash of the pull request");
  const squash = sha(dir, "HEAD");
  at("2026-12-01T15:00:00Z", ["update-ref", "refs/remotes/origin/main", "main"]);
  at("2026-12-01T15:00:00Z", ["update-ref", "refs/remotes/origin/release/x", m1]);
  return { dir, m1, m2, m3, f1, f2, squash, port: gitBasePort(dir) };
}

const pr = (head: string, createdAt: string, baseRef = "main") =>
  ({ event: "pull_request", head, createdAt, baseRef }) as const;

test("v3-F1: a run before main moved gets the old tip's merge base, a run after gets the new one", () => {
  const h = movingMain();

  const before = baseOf(pr(h.f1, "2026-12-01T11:00:00Z"), h.port);
  const after = baseOf(pr(h.f2, "2026-12-01T13:00:00Z"), h.port);

  assert.equal(before.base, h.m1);
  assert.equal(before.mainTip, h.m1);
  assert.equal(after.base, h.m2);
  assert.equal(after.mainTip, h.m2);
  assert.equal(after.baseTip, h.m2);
  assert.notEqual(after.base, before.base);
});

test("v3-F1: the base is never the squash commit's parent", () => {
  const h = movingMain();

  const b = baseOf(pr(h.f2, "2026-12-01T13:00:00Z"), h.port);

  assert.equal(sha(h.dir, `${h.squash}^1`), h.m3);
  assert.notEqual(b.base, h.m3);
  assert.notEqual(b.base, sha(h.dir, `${h.squash}^1`));
});

test("a pull request stacked on a release branch is based on that branch, not on main", () => {
  const h = movingMain();

  const b = baseOf(pr(h.f1, "2026-12-01T13:00:00Z", "release/x"), h.port);

  assert.equal(b.baseRef, "release/x");
  assert.equal(b.baseTip, h.m1);
  assert.equal(b.base, h.m1);
  assert.equal(b.mainTip, h.m2, "the main tip is recorded for every PR row");
});

test("a push row's base is the first parent of its head, and no branch tip is read", () => {
  const h = movingMain();
  const calls: string[] = [];
  const spy: BaseGit = {
    firstParent: (head) => (calls.push("firstParent"), h.port.firstParent(head)),
    tipAt: () => assert.fail("a push row reads no branch tip"),
    mergeBase: () => assert.fail("a push row has no merge base"),
  };

  const b = baseOf(
    { event: "push", head: h.f2, createdAt: "2026-12-01T13:00:00Z", baseRef: "-" },
    spy,
  );

  assert.equal(b.base, h.f1, "first parent of a merge commit, not the merged main commit");
  assert.equal(b.baseTip, undefined);
  assert.deepEqual(calls, ["firstParent"]);
});

// --- outcomes ----------------------------------------------------------------------------------------------

const V = (outcome: Verdict["outcome"], evidence = "e"): Verdict => ({ outcome, evidence });
const row = (over: Partial<ReplayRow> = {}): ReplayRow => ({
  run: "1",
  role: "fail",
  family: "lin-a",
  event: "push",
  branch: "main",
  head: "a".repeat(40),
  createdAt: "2026-12-05T00:00:00Z",
  pr: undefined,
  baseRef: "-",
  failingJobs: "j",
  manual: "",
  manualRuns: "",
  note: "n",
  ...over,
});
const sibling = (run: string, role: ReplayRow["role"]): ReplayRow => row({ run, role });
const byRun = (...rows: ReplayRow[]) => new Map(rows.map((r) => [r.run, r]));

test("a family is selected when any capability is, else fixed when any is, else unclassified", () => {
  const caps = (...v: Verdict["outcome"][]) => v.map((o, i) => ({ id: `c${i}`, verdict: V(o) }));

  assert.equal(
    familyVerdict(caps("unclassified", "fixed by declaration", "selected")).outcome,
    "selected",
  );
  assert.equal(
    familyVerdict(caps("unclassified", "fixed by declaration")).outcome,
    "fixed by declaration",
  );
  assert.equal(familyVerdict(caps("unclassified", "unclassified")).outcome, "unclassified");
  assert.equal(familyVerdict(caps("selected", "selected")).evidence, "c0: e; c1: e");
});

test("not attributable: a manual outcome naming a repro run on the base", () => {
  const r = row({ manual: "not-attributable", manualRuns: "repro=9" });

  const v = resolveManual(V("unclassified"), r, byRun(r, sibling("9", "repro")));

  assert.equal(v.outcome, "not attributable");
  assert.match(v.evidence, /reproduced by run 9/);
});

test("not reproducible: a manual outcome naming the failing and the passing run", () => {
  const r = row({ manual: "not-reproducible", manualRuns: "fail=1;pass=7" });

  const v = resolveManual(V("unclassified"), r, byRun(r, sibling("7", "pass")));

  assert.equal(v.outcome, "not reproducible");
  assert.match(v.evidence, /failed 1, passed 7/);
});

test("a manual outcome that names a missing or wrong run stays unclassified", () => {
  const na = row({ manual: "not-attributable", manualRuns: "repro=9" });
  const nr = row({ manual: "not-reproducible", manualRuns: "fail=1;pass=7" });

  assert.equal(resolveManual(V("unclassified"), na, byRun(na)).outcome, "unclassified");
  assert.equal(
    resolveManual(V("unclassified"), nr, byRun(nr, sibling("7", "repro"))).outcome,
    "unclassified",
  );
  assert.equal(resolveManual(V("unclassified"), row(), byRun(row())).outcome, "unclassified");
});

test("precedence: a row the shadow selects stays selected, with its evidence, whatever the manual outcome", () => {
  const r = row({ manual: "not-reproducible", manualRuns: "fail=1;pass=7" });

  const v = resolveManual(
    V("selected", "closure, scripts/lib/a.ts reaches a.test.ts"),
    r,
    byRun(r, sibling("7", "pass")),
  );

  assert.equal(v.outcome, "selected");
  assert.match(v.evidence, /closure, scripts\/lib\/a\.ts/);
});

test("precedence: a declaration outcome also stands over a manual outcome", () => {
  const r = row({ manual: "not-attributable", manualRuns: "repro=9" });

  const v = resolveManual(V("fixed by declaration", "reads"), r, byRun(r, sibling("9", "repro")));

  assert.equal(v.outcome, "fixed by declaration");
});

test("parseRows refuses a short head and a pull_request row without its PR", () => {
  const head =
    "run\trole\tfamily\tevent\tbranch\thead\tcreated_at\tpr\tbase_ref\tfailing_jobs\tmanual\tmanual_runs\tnote";
  const line = (head7: string, pr: string): string =>
    [
      "1",
      "fail",
      "f",
      "pull_request",
      "b",
      head7,
      "2026-12-05T00:00:00Z",
      pr,
      "main",
      "j",
      "",
      "",
      "n",
    ].join("\t");

  assert.equal(parseRows(`${head}\n${line("a".repeat(40), "12")}\n`)[0]?.pr, 12);
  assert.throws(() => parseRows(`${head}\n${line("abc", "12")}\n`), /not a full sha/);
  assert.throws(() => parseRows(`${head}\n${line("a".repeat(40), "-")}\n`), /needs its PR number/);
});
