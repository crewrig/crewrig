// Spec 0329 R38 and R40 (issue #2492): the draft evidence and the lookup of a reusable draft result.
// (a) One NAMED case per item of R40 that the script decides, pinned through the pure decide() of
// scripts/ci-draft-reuse.ts (items 1-11, 13, 15, 16 and 18, the git failure), the changes and selections that spec
// 0329 R39 (issue #2639) no longer refuses, and
// item 17 through the encoder of scripts/lib/ci-draft-reuse/evidence.ts. Items 12 and 14 are pinned by the step `if:`
// and the truth tables of R39 in ci-draft-reuse-condition.test.ts. (b) main() under injected dependencies: the happy
// path, newest wins, the 7-request bound, the single last write of the outputs, a missing GITHUB_OUTPUT, the deadline.
// (c) The script as a process against a temporary git repository and a loopback HTTP server: no real network.
// The shapes of the jobs and the annotations come from the real run 50609686340 (job 156162993000), trimmed, in
// fixtures/ci-draft-reuse/. That run predates the mechanism, so its ci-draft-evidence step and annotation are added in
// the shape of their real neighbours.

import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, mock } from "node:test";

import {
  annotationsUrl,
  ANNOTATIONS_PER_PAGE,
  commitUrl,
  decide,
  DEADLINE_MS,
  defaultDeps,
  EXAMINED,
  JOBS_PER_PAGE,
  jobsUrl,
  keptRuns,
  mergeShaOf,
  parentsOfCommit,
  listingUrl,
  main,
  MAX_CALLS,
  PER_CANDIDATE_CALLS,
  PER_PAGE,
  REQUEST_MS,
  type DecideInput,
  type Decision,
  type Deps,
  type Self,
  treeOfCommit,
  type Verdict,
} from "../ci-draft-reuse.ts";
import {
  encodeEvidence,
  EVIDENCE_TITLE,
  LINE_MAX_BYTES,
  parseEvidence,
  RUN_ID_GRAMMAR,
  SELECTED_GRAMMAR,
} from "../lib/ci-draft-reuse/evidence.ts";

type Obj = Record<string, unknown>;
const SCRIPT = path.resolve(import.meta.dirname, "..", "ci-draft-reuse.ts");
const FIX = path.join(import.meta.dirname, "fixtures", "ci-draft-reuse");
const readJson = (name: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8"));

const LISTING = readJson("runs-listing.json") as { workflow_runs: Obj[] };
const JOBS = readJson("jobs-draft-success.json") as { jobs: Obj[] };
const ANNOTATIONS = readJson("annotations-evidence.json") as Obj[];
const COMMIT = readJson("commit-merge.json") as Obj;
const GOLDEN = fs.readFileSync(path.join(FIX, "evidence-line.txt"), "utf8");

const DRAFT_RUN = LISTING.workflow_runs[0] as Obj;
const DRAFT_ID = DRAFT_RUN["id"] as number;
const PR_SCOPE_JOB = JOBS.jobs.find((j) => j["name"] === "pr-scope") as Obj;
const JOB_ID = PR_SCOPE_JOB["id"] as number;
const HEAD = String(DRAFT_RUN["head_sha"]);
const TREE = "f7b67ad05cf2b5b889a741602985f475c1bafb93";
const OTHER_TREE = "0123456789abcdef0123456789abcdef01234567";
const OTHER_HEAD = "f".repeat(40);
const SELECTED = ",docs-index,lint-markdown,";
const SELF_RUN = "50700000001";
// The pull request of the run: the fixture lists it in pull_requests[] and pins its merge ref in referenced_workflows[].
const PR_NUMBER = "2489";
const BASE_REF = "main";
const MERGE_SHA = "97ad0149ba205131ff16cc3bd2ed8348d16cb658";
// The first parent of the fixture's merge commit: the base commit (`git rev-parse HEAD^1`) of this run.
const BASE = "b3d42f694aa87bd47ebfd3fa84aab401c38f8860";
const OTHER_BASE = "b".repeat(40);
const REPO = "crewrig/crewrig";
const WORKFLOW = ".github/workflows/build.yml";

const clone = <T>(v: T): T => structuredClone(v);
const self = (over: Partial<Self> = {}): Self => ({
  repo: REPO,
  runId: SELF_RUN,
  tier: "ready",
  headSha: HEAD,
  tree: TREE,
  base: BASE,
  selected: SELECTED,
  prNumber: PR_NUMBER,
  baseRef: BASE_REF,
  ...over,
});
const evidence = (over: Obj = {}): Obj => ({
  v: 1,
  tier: "draft",
  head: HEAD,
  tree: TREE,
  selected: SELECTED,
  ...over,
});
/** A run of the listing: the real draft run, `over` replacing its fields. */
const runOf = (id: number = DRAFT_ID, over: Obj = {}): Obj => ({
  ...clone(DRAFT_RUN),
  id,
  ...over,
});
/** The referenced_workflows[] of a run that was started on the merge commit `sha` of pull request `pr`. */
const refsOf = (sha: string, pr: string = PR_NUMBER, repo: string = REPO): Obj[] =>
  ["_ci-gate.yml", "_ci-modules.yml"].map((f) => ({
    path: `${repo}/.github/workflows/${f}@${sha}`,
    sha,
    ref: `refs/pull/${pr}/merge`,
  }));
/** The pull_requests[] of an open pull request, in the shape of the fixture. */
const prOf = (number: unknown = Number(PR_NUMBER), baseRef: unknown = BASE_REF): Obj => {
  const pr = clone((DRAFT_RUN["pull_requests"] as Obj[])[0] as Obj);
  pr["number"] = number;
  (pr["base"] as Obj)["ref"] = baseRef;
  return pr;
};
/** The parents[] of a commit answer, in order. */
const parentsOf = (...shas: unknown[]): Obj[] => shas.map((sha) => ({ sha }));
/** The answer of GET git/commits/{sha}: the fixture, naming `sha`, carrying `tree` and merging `parents`. */
const commitOf = (
  sha: string = MERGE_SHA,
  tree: unknown = TREE,
  parents: unknown = parentsOf(BASE, HEAD),
): Obj => ({
  ...clone(COMMIT),
  sha,
  tree: { ...(clone(COMMIT["tree"]) as Obj), sha: tree },
  parents,
});
const listing = (...runs: unknown[]): unknown => ({
  total_count: runs.length,
  workflow_runs: runs,
});
/** The jobs response of a draft run, `edit` applied to its pr-scope job. */
const jobsOf = (edit: (job: Obj) => void = () => undefined, jobId: number = JOB_ID): unknown => {
  const doc = clone(JOBS);
  const job = doc.jobs.find((j) => j["name"] === "pr-scope") as Obj;
  job["id"] = jobId;
  edit(job);
  return doc;
};
const stepsOf = (job: Obj): Obj[] => job["steps"] as Obj[];
/** The annotations of the job: the real warning, then one notice per message (a string, or an object serialised). */
const annotationsOf = (...messages: unknown[]): unknown[] => {
  const [warning, notice] = ANNOTATIONS as [Obj, Obj];
  return [
    clone(warning),
    ...messages.map((m) => ({
      ...clone(notice),
      message: typeof m === "string" ? m : JSON.stringify(m),
    })),
  ];
};
/** A candidate that matches `self()`, `over` replacing parts of it. */
const candidate = (over: { commit?: unknown; jobs?: unknown; annotations?: unknown } = {}) => ({
  commit: commitOf(),
  jobs: jobsOf(),
  annotations: annotationsOf(evidence()),
  ...over,
});
const input = (over: Partial<DecideInput> = {}): DecideInput => ({
  self: self(),
  changed: ["docs/guide.md"],
  runs: listing(runOf()),
  candidates: [candidate()],
  ...over,
});
const decided = (inp: DecideInput): Decision => {
  const v = decide(inp);
  assert.equal(v.done, true, `expected a decision, got ${JSON.stringify(v)}`);
  return (v as Extract<Verdict, { done: true }>).decision;
};
const assertMiss = (d: Decision, reason?: RegExp): void => {
  assert.equal(d.reuse, false);
  assert.equal(d.runId, "");
  assert.equal(d.tree, "");
  if (reason !== undefined) assert.match(d.reason, reason);
};
/** The request the next step needs, or a failure when decide() decided. */
const nextCall = (inp: DecideInput) => {
  const v = decide(inp);
  assert.equal(v.done, false, `expected a request, got ${JSON.stringify(v)}`);
  return (v as Extract<Verdict, { done: false }>).call;
};

describe("the fixtures and the helpers are consistent", () => {
  it("the happy input of decide() is accepted, with the draft run id and its tree", () => {
    const d = decided(input());
    assert.deepEqual([d.reuse, d.runId, d.tree], [true, String(DRAFT_ID), TREE]);
    assert.match(d.reason, new RegExp(String(DRAFT_ID)));
  });
  it("the fixtures are real data (run 50609686340, its merge commit 97ad0149 and that commit's tree) with the added evidence step and annotation in the shape of their neighbours: a pr-scope job whose steps end in the evidence step, a real warning beside the notice", () => {
    assert.equal(DRAFT_RUN["path"], WORKFLOW);
    assert.equal(DRAFT_RUN["event"], "pull_request");
    assert.deepEqual(
      stepsOf(PR_SCOPE_JOB)
        .map((s) => s["name"])
        .filter((n) => n === EVIDENCE_TITLE),
      [EVIDENCE_TITLE],
    );
    const [warning, notice] = ANNOTATIONS as [Obj, Obj];
    assert.equal(warning["annotation_level"], "warning");
    assert.equal(warning["title"], "");
    assert.equal(notice["title"], EVIDENCE_TITLE);
    assert.deepEqual(parseEvidence(String(notice["message"])), {
      v: 1,
      tier: "draft",
      head: HEAD,
      tree: TREE,
      selected: SELECTED,
    });
  });
  it("the bounds exported by the script are the ones of the spec: 3 s a request, 6 s in all (cap 10 s), 3 runs, 10 requests", () => {
    assert.equal(REQUEST_MS, 3_000);
    assert.equal(DEADLINE_MS, 6_000);
    assert.ok(REQUEST_MS <= 3_000 && DEADLINE_MS <= 10_000, "the caps of R38");
    assert.equal(PER_PAGE, 10);
    assert.equal(EXAMINED, 3);
    assert.equal(JOBS_PER_PAGE, 100);
    assert.equal(ANNOTATIONS_PER_PAGE, 100);
    assert.equal(PER_CANDIDATE_CALLS, 3);
    assert.equal(MAX_CALLS, 10);
  });
  it("the three request URLs name the repository, the workflow file and the one-page bounds", () => {
    const s = self();
    const list = new URL(listingUrl(s), "https://api.github.com");
    assert.equal(list.pathname, "/repos/crewrig/crewrig/actions/workflows/build.yml/runs");
    assert.deepEqual(Object.fromEntries(list.searchParams), {
      event: "pull_request",
      status: "success",
      head_sha: HEAD,
      per_page: "10",
    });
    assert.equal(list.searchParams.get("page"), null, "the newest page only");
    assert.equal(commitUrl(s, MERGE_SHA), `/repos/crewrig/crewrig/git/commits/${MERGE_SHA}`);
    const jobs = new URL(jobsUrl(s, DRAFT_ID), "https://api.github.com");
    assert.equal(jobs.pathname, `/repos/crewrig/crewrig/actions/runs/${DRAFT_ID}/jobs`);
    assert.deepEqual(Object.fromEntries(jobs.searchParams), { filter: "latest", per_page: "100" });
    const ann = new URL(annotationsUrl(s, JOB_ID), "https://api.github.com");
    assert.equal(ann.pathname, `/repos/crewrig/crewrig/check-runs/${JOB_ID}/annotations`);
    assert.deepEqual(Object.fromEntries(ann.searchParams), { per_page: "100" });
  });
});

describe("R40: the cases of decide() (spec 0329 R38, R40, issue #2492)", () => {
  it("R40 item 1: no run of the workflow with that head SHA is a miss, after the listing alone", () => {
    assert.deepEqual(nextCall(input({ runs: undefined, candidates: [] })), { kind: "runs" });
    assertMiss(
      decided(input({ runs: listing(), candidates: [] })),
      /no successful pull_request run/,
    );
    // Listing entries that all fail the keep rules leave nothing to read either.
    assertMiss(
      decided(input({ runs: listing(runOf(1, { head_sha: OTHER_HEAD })), candidates: [] })),
      /no successful pull_request run/,
    );
  });

  it("R40 item 2: a red, cancelled, skipped or still running draft run is a miss, and its jobs are not read", () => {
    for (const [conclusion, status] of [
      ["failure", "completed"],
      ["cancelled", "completed"],
      ["skipped", "completed"],
      ["timed_out", "completed"],
      ["action_required", "completed"],
      [null, "in_progress"],
      [null, "queued"],
    ] as const) {
      const d = decided(
        input({ runs: listing(runOf(DRAFT_ID, { conclusion, status })), candidates: [] }),
      );
      assertMiss(d);
    }
    assert.deepEqual(keptRuns([runOf(DRAFT_ID, { conclusion: null })], self()), []);
    assert.deepEqual(
      keptRuns([runOf()], self()).map((k) => k.id),
      [DRAFT_ID],
      "a kept run carries its id and the run object",
    );
  });

  it("R40 item 3: a run whose head_sha differs is a miss", () => {
    for (const head of [OTHER_HEAD, HEAD.toUpperCase(), HEAD.slice(0, 7), "", null])
      assertMiss(
        decided(input({ runs: listing(runOf(DRAFT_ID, { head_sha: head })), candidates: [] })),
        undefined,
      );
    assertMiss(
      decided(
        input({
          runs: listing(runOf(DRAFT_ID, { head_sha: undefined })),
          candidates: [],
        }),
      ),
    );
    // The evidence naming another head is the same refusal one layer down (item 4 grammar holds, the value differs).
    assertMiss(
      decided(
        input({
          candidates: [candidate({ annotations: annotationsOf(evidence({ head: OTHER_HEAD })) })],
        }),
      ),
    );
  });

  it("R40 item 4: evidence missing, twice, not JSON, of an unknown v, tier or shape, or of a wrong grammar is a miss", () => {
    const bad: [string, unknown[]][] = [
      ["missing", annotationsOf()],
      ["twice", annotationsOf(evidence(), evidence())],
      ["twice, one of them forged", annotationsOf(evidence(), evidence({ tree: OTHER_TREE }))],
      ["not JSON", annotationsOf("::notice::not json")],
      ["a JSON array", annotationsOf("[]")],
      ["a JSON string", annotationsOf('"x"')],
      ["null", annotationsOf("null")],
      ["v 2", annotationsOf(evidence({ v: 2 }))],
      ["v as a string", annotationsOf(evidence({ v: "1" }))],
      ["v missing", annotationsOf((({ v: _v, ...rest }) => rest)(evidence() as { v: unknown }))],
      ["tier ready", annotationsOf(evidence({ tier: "ready" }))],
      [
        "tier missing",
        annotationsOf((({ tier: _t, ...rest }) => rest)(evidence() as { tier: unknown })),
      ],
      ["an extra field", annotationsOf(evidence({ extra: 1 }))],
      ["head a number", annotationsOf(evidence({ head: 12345 }))],
      ["tree null", annotationsOf(evidence({ tree: null }))],
      ["selected an array", annotationsOf(evidence({ selected: [] }))],
      ["head uppercase hex", annotationsOf(evidence({ head: HEAD.toUpperCase() }))],
      ["head too short", annotationsOf(evidence({ head: HEAD.slice(0, 39) }))],
      ["head too long", annotationsOf(evidence({ head: `${HEAD}${HEAD.slice(0, 25)}` }))],
      ["tree not hex", annotationsOf(evidence({ tree: "z".repeat(40) }))],
      ["selected without commas", annotationsOf(evidence({ selected: "docs-index" }))],
      ["selected with a space", annotationsOf(evidence({ selected: ",docs index," }))],
      ["selected with uppercase", annotationsOf(evidence({ selected: ",Docs," }))],
      ["a message that is not a string", [{ ...(ANNOTATIONS[1] as Obj), message: { v: 1 } }]],
      ["a title with another case", [{ ...(ANNOTATIONS[1] as Obj), title: "CI-Draft-Evidence" }]],
      ["a notice with no title", [{ ...(ANNOTATIONS[1] as Obj), title: "" }]],
      ["annotations that are not a list", { message: "x" } as unknown as unknown[]],
      ["annotations that are null", null as unknown as unknown[]],
    ];
    for (const [, annotations] of bad)
      assertMiss(decided(input({ candidates: [candidate({ annotations })] })), undefined);
    // Each is a miss for this reason only: the same input with the one good annotation is accepted.
    assert.equal(
      decided(input({ candidates: [candidate({ annotations: annotationsOf(evidence()) })] })).reuse,
      true,
    );
    // A candidate that does not match is skipped, so the next one is read (a forged first run does not block).
    const second = 50609686341;
    const d = decided(
      input({
        runs: listing(runOf(DRAFT_ID), runOf(second)),
        candidates: [candidate({ annotations: annotationsOf() }), candidate()],
      }),
    );
    assert.equal(d.runId, String(second));
  });

  it("R40 item 5: a tree that differs is a miss", () => {
    for (const tree of [OTHER_TREE, `${TREE.slice(0, 39)}1`, HEAD])
      assertMiss(
        decided(
          input({ candidates: [candidate({ annotations: annotationsOf(evidence({ tree })) })] }),
        ),
      );
    assertMiss(decided(input({ self: self({ tree: OTHER_TREE }) })));
  });

  it("R40 item 6: a selected that differs is a miss", () => {
    for (const selected of [
      ",docs-index,",
      ",docs-index,lint-markdown,ratchet,",
      ",lint-markdown,docs-index,",
      "all",
      "",
    ])
      assertMiss(
        decided(
          input({
            candidates: [candidate({ annotations: annotationsOf(evidence({ selected })) })],
          }),
        ),
        undefined,
      );
    assertMiss(decided(input({ self: self({ selected: ",docs-index," }) })));
  });

  it("R40 item 7: a run of a fork is a miss, and so is a run with no head repository", () => {
    for (const head_repository of [
      { full_name: "someone/crewrig", fork: true },
      { full_name: "crewrig/crewrig-fork" },
      { full_name: "CREWRIG/crewrig" },
      { full_name: undefined },
      null,
      "crewrig/crewrig",
    ])
      assertMiss(
        decided(input({ runs: listing(runOf(DRAFT_ID, { head_repository })), candidates: [] })),
      );
    assertMiss(
      decided(
        input({
          runs: listing((({ head_repository: _h, ...rest }) => rest)(runOf())),
          candidates: [],
        }),
      ),
    );
  });

  it("R40 item 8: a run of another workflow path is a miss", () => {
    for (const p of [
      ".github/workflows/other.yml",
      ".github/workflows/_ci-gate.yml",
      "build.yml",
      ".github/workflows/build.yml@refs/heads/main",
      "/.github/workflows/build.yml",
      "",
      null,
      undefined,
    ])
      assertMiss(decided(input({ runs: listing(runOf(DRAFT_ID, { path: p })), candidates: [] })));
  });

  it("R40 item 9: a run whose event is not pull_request is a miss", () => {
    for (const event of [
      "push",
      "merge_group",
      "workflow_dispatch",
      "pull_request_target",
      "schedule",
      "",
      null,
    ])
      assertMiss(decided(input({ runs: listing(runOf(DRAFT_ID, { event })), candidates: [] })));
  });

  it("R40 item 10: an API error or a timeout on the listing, the jobs or the annotations is a miss (main), a malformed body one too (decide)", async () => {
    for (const failing of ["listing", "commit", "jobs", "annotations"] as const)
      for (const error of [
        new Error("a request answered HTTP 502"),
        new DOMException("The operation was aborted due to timeout", "TimeoutError"),
        new TypeError("fetch failed"),
      ]) {
        const h = await drive(worldOf(), {}, { fetchJson: failOn(failing, error) });
        assert.equal(h.code, 0, `${failing}: exit 0`);
        assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"], failing);
        assert.match(h.stderr, new RegExp(error.message.slice(0, 20)), failing);
      }
    for (const body of [
      null,
      undefined,
      "x",
      3,
      [],
      {},
      { workflow_runs: null },
      { workflow_runs: "x" },
    ])
      assertMiss(decided(input({ runs: body ?? null, candidates: [] })), /malformed|no successful/);
    // A jobs or annotations body of the wrong shape skips the candidate, it does not throw.
    for (const jobs of [null, "x", {}, { jobs: null }, { jobs: "x" }, { jobs: [null, 3, "x"] }])
      assertMiss(decided(input({ candidates: [candidate({ jobs })] })));
  });

  it("R40 item 11: more kept runs than the examined bound, a match only beyond it, or beyond the one page, is a miss", () => {
    const ids = [101, 102, 103, 104, 105];
    const runs = listing(...ids.map((id) => runOf(id)));
    const unmatched = (): ReturnType<typeof candidate> =>
      candidate({ annotations: annotationsOf(evidence({ tree: OTHER_TREE })) });
    // Three candidates read and none matches: the fourth, matching, is never asked for.
    assert.deepEqual(nextCall(input({ runs, candidates: [unmatched(), unmatched()] })), {
      kind: "commit",
      index: 2,
      sha: MERGE_SHA,
    });
    const three = [unmatched(), unmatched(), unmatched()];
    assertMiss(decided(input({ runs, candidates: three })), /examined bound/);
    assertMiss(decided(input({ runs, candidates: [...three, candidate()] })), /examined bound/);
    // Exactly the examined number of runs, none matching: a miss that is not about the bound.
    assertMiss(
      decided(
        input({ runs: listing(...ids.slice(0, 3).map((id) => runOf(id))), candidates: three }),
      ),
      /no candidate run has a merge commit of this tree/,
    );
    // A match in third place is within the bound.
    assert.equal(
      decided(input({ runs, candidates: [unmatched(), unmatched(), candidate()] })).runId,
      "103",
    );
    // The listing is one page of PER_PAGE: no further page is ever requested.
    assert.equal(PER_PAGE, 10);
    assert.equal(
      new URL(listingUrl(self()), "https://api.github.com").searchParams.get("page"),
      null,
    );
  });

  it("R40 item 13: a selected that is empty or all is refused before any request", () => {
    for (const selected of ["", "all"]) {
      const s = self({ selected });
      assertMiss(decided(input({ self: s, runs: undefined, candidates: [] })), /R40 item 13/);
    }
    // Defense in depth: a malformed selection is refused too, before any request.
    for (const selected of ["docs-index", ",A,", ", ,", " all", "ALL", ",all", "all,"])
      assertMiss(
        decided(input({ self: self({ selected }), runs: undefined, candidates: [] })),
        /selection grammar/,
      );
  });

  it("R40 item 15: when the only matching run is the current run, the result is a miss", () => {
    const current = Number(SELF_RUN);
    assertMiss(
      decided(input({ runs: listing(runOf(current)), candidates: [candidate()] })),
      /no successful pull_request run/,
    );
    // The current run is skipped, the older one is taken.
    const d = decided(
      input({ runs: listing(runOf(current), runOf(DRAFT_ID)), candidates: [candidate()] }),
    );
    assert.equal(d.runId, String(DRAFT_ID));
    assert.deepEqual(keptRuns([runOf(current)], self()), []);
  });

  it("R40 item 16: a pr-scope job that did not succeed, is absent, duplicated, or lacks its evidence step is a miss", () => {
    const edits: [string, (job: Obj) => void][] = [
      ["the job failed", (j) => void (j["conclusion"] = "failure")],
      ["the job was cancelled", (j) => void (j["conclusion"] = "cancelled")],
      ["the job was skipped", (j) => void (j["conclusion"] = "skipped")],
      ["the job has no conclusion", (j) => void (j["conclusion"] = null)],
      ["the job is named otherwise", (j) => void (j["name"] = "pr-scope-2")],
      [
        "the evidence step is absent",
        (j) => void (j["steps"] = stepsOf(j).filter((s) => s["name"] !== EVIDENCE_TITLE)),
      ],
      [
        "the evidence step failed",
        (j) =>
          stepsOf(j).forEach((s) => s["name"] === EVIDENCE_TITLE && (s["conclusion"] = "failure")),
      ],
      [
        "the evidence step was skipped",
        (j) =>
          stepsOf(j).forEach((s) => s["name"] === EVIDENCE_TITLE && (s["conclusion"] = "skipped")),
      ],
      [
        "the evidence step has no conclusion",
        (j) => stepsOf(j).forEach((s) => s["name"] === EVIDENCE_TITLE && (s["conclusion"] = null)),
      ],
      [
        "the evidence step is listed twice",
        (j) => stepsOf(j).push(clone(stepsOf(j).find((s) => s["name"] === EVIDENCE_TITLE) as Obj)),
      ],
      ["the steps are missing", (j) => void delete j["steps"]],
      ["the steps are not a list", (j) => void (j["steps"] = "x")],
      ["the job id is not a positive integer", (j) => void (j["id"] = 0)],
      ["the job id is a string", (j) => void (j["id"] = String(JOB_ID))],
      ["the job id is fractional", (j) => void (j["id"] = 1.5)],
    ];
    for (const [, edit] of edits)
      assertMiss(
        decided(input({ candidates: [candidate({ jobs: jobsOf(edit), annotations: undefined })] })),
        undefined,
      );
    // An anchor that fails stops the read before the annotations: no annotation request is named.
    const failedAnchor = input({
      candidates: [
        candidate({
          jobs: jobsOf((j) => void (j["conclusion"] = "failure")),
          annotations: undefined,
        }),
      ],
    });
    assertMiss(decided(failedAnchor));
    // pr-scope absent from the page, as when a run has more than 100 jobs (R38): a miss.
    const noScope = clone(JOBS);
    noScope.jobs = noScope.jobs.filter((j) => j["name"] !== "pr-scope");
    assertMiss(
      decided(input({ candidates: [candidate({ jobs: noScope, annotations: undefined })] })),
    );
    // Two jobs named pr-scope (a matrix, say): ambiguous, a miss.
    const twice = clone(JOBS);
    twice.jobs.push({ ...clone(PR_SCOPE_JOB), id: JOB_ID + 1 });
    assertMiss(
      decided(input({ candidates: [candidate({ jobs: twice, annotations: undefined })] })),
    );
    // The anchor passes: the next request is the annotations of that very job.
    assert.deepEqual(nextCall(input({ candidates: [candidate({ annotations: undefined })] })), {
      kind: "annotations",
      index: 0,
      jobId: JOB_ID,
    });
    // A candidate with a failed anchor is skipped; the next one is accepted.
    const d = decided(
      input({
        runs: listing(runOf(201), runOf(202)),
        candidates: [
          candidate({
            jobs: jobsOf((j) => void (j["conclusion"] = "failure")),
            annotations: undefined,
          }),
          candidate(),
        ],
      }),
    );
    assert.equal(d.runId, "202");
  });

  it("accepts a change under specs/ and a rename out of specs/: the lookup is reached", () => {
    for (const changed of [
      ["specs/0287-staged-reusable-workflows.md"],
      ["docs/a.md", "specs/new/nested/file.md"],
      // git diff --no-renames lists both paths of a rename.
      ["docs/moved.md", "specs/old.md"],
    ]) {
      assert.deepEqual(nextCall(input({ changed, runs: undefined, candidates: [] })), {
        kind: "runs",
      });
      const d = decided(input({ changed }));
      assert.equal(d.reuse, true, JSON.stringify(changed));
      assert.equal(d.runId, String(DRAFT_ID));
    }
  });

  it("R40 item 18, the git failure: a changed-files list that cannot be read is a miss with its cause and no request", async () => {
    assertMiss(
      decided(input({ changed: null, runs: undefined, candidates: [] })),
      /the changed files are unreadable/,
    );
    const h = await drive(
      worldOf(),
      {},
      {
        readChanged: () => {
          throw new Error("fatal: bad revision 'HEAD^1'");
        },
      },
    );
    assert.equal(h.code, 0);
    assert.deepEqual(h.urls, [], "zero API calls");
    assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    assert.match(h.summary, /the changed files are unreadable/);
  });

  it("accepts a selection that names skill-evals-attestation: the lookup is reached", () => {
    for (const selected of [
      ",skill-evals-attestation,",
      ",docs-index,skill-evals-attestation,lint-markdown,",
    ]) {
      const annotations = annotationsOf(evidence({ selected }));
      assert.deepEqual(
        nextCall(input({ self: self({ selected }), runs: undefined, candidates: [] })),
        { kind: "runs" },
        selected,
      );
      const d = decided(
        input({ self: self({ selected }), candidates: [candidate({ annotations })] }),
      );
      assert.equal(d.reuse, true, selected);
      assert.equal(d.runId, String(DRAFT_ID));
    }
  });
});

describe("R40 items 20 and 21 and the request order: the binding of a candidate to its pull request and its merge commit", () => {
  const other = "a".repeat(40);
  it("R40 item 20: a merge commit whose tree differs while the evidence tree matches, or a referenced_workflows entry that is absent, disagreeing or naming another pull request, is skipped", () => {
    // (a) The tree GitHub recorded for the merge commit differs from this run's tree: skipped after the one commit request,
    // even though the evidence annotation (which would be read next) names this tree.
    const mismatch = input({
      candidates: [candidate({ commit: commitOf(MERGE_SHA, OTHER_TREE) })],
    });
    assertMiss(decided(mismatch), /no candidate run has a merge commit of this tree/);
    // The candidate carries no jobs: a decision was reached without asking for them.
    // With a second candidate, the skip moves on to it: its commit is the next request.
    const two = input({
      runs: listing(runOf(401), runOf(402)),
      candidates: [{ commit: commitOf(MERGE_SHA, OTHER_TREE) }],
    });
    assert.deepEqual(nextCall(two), { kind: "commit", index: 1, sha: MERGE_SHA });
    // (b) The entry of this pull request's merge ref is absent: nothing is requested for the candidate.
    const noEntry: unknown[] = [
      undefined,
      [],
      "x",
      null,
      {},
      [
        {
          path: `${REPO}/.github/workflows/_ci-gate.yml@${MERGE_SHA}`,
          sha: MERGE_SHA,
          ref: "refs/heads/main",
        },
      ],
      [
        {
          path: `${REPO}/.github/workflows/_ci-gate.yml@${MERGE_SHA}`,
          sha: MERGE_SHA,
          ref: `refs/pull/${PR_NUMBER}/head`,
        },
      ],
      [null, 3, "x"],
    ];
    for (const referenced_workflows of noEntry)
      assertMiss(
        decided(
          input({ runs: listing(runOf(DRAFT_ID, { referenced_workflows })), candidates: [] }),
        ),
        /no candidate run has a merge commit/,
      );
    // (c) Entries that disagree on the sha, or that name another pull request, are not a merge commit of this one.
    const disagree = [...refsOf(MERGE_SHA), ...refsOf(other)];
    assertMiss(
      decided(
        input({
          runs: listing(runOf(DRAFT_ID, { referenced_workflows: disagree })),
          candidates: [],
        }),
      ),
    );
    const anotherPr = refsOf(MERGE_SHA, "9999");
    assertMiss(
      decided(
        input({
          runs: listing(runOf(DRAFT_ID, { referenced_workflows: anotherPr })),
          candidates: [],
        }),
      ),
    );
    for (const ref of [
      `refs/pull/${PR_NUMBER}0/merge`,
      `refs/pull/1${PR_NUMBER}/merge`,
      `refs/pull/${PR_NUMBER}/merge/`,
      `REFS/PULL/${PR_NUMBER}/MERGE`,
    ])
      assertMiss(
        decided(
          input({
            runs: listing(
              runOf(DRAFT_ID, {
                referenced_workflows: refsOf(MERGE_SHA).map((e) => ({ ...e, ref })),
              }),
            ),
            candidates: [],
          }),
        ),
        undefined,
      );
    // Malformed entries of this pull request: a sha that is not hex, a path that does not end @<sha>, another repository.
    const bad: Obj[][] = [
      refsOf(MERGE_SHA).map((e) => ({
        ...e,
        sha: "xyz",
        path: `${REPO}/.github/workflows/_ci-gate.yml@xyz`,
      })),
      refsOf(MERGE_SHA).map((e) => ({
        ...e,
        path: `${REPO}/.github/workflows/_ci-gate.yml@${other}`,
      })),
      refsOf(MERGE_SHA).map((e) => ({ ...e, path: `${REPO}/.github/workflows/_ci-gate.yml` })),
      refsOf(MERGE_SHA, PR_NUMBER, "someone/else"),
      refsOf(MERGE_SHA).map((e) => ({ ...e, sha: MERGE_SHA.toUpperCase() })),
      refsOf(MERGE_SHA).map((e) => ({ ...e, sha: 12 })),
      [...refsOf(MERGE_SHA), { ref: `refs/pull/${PR_NUMBER}/merge`, sha: MERGE_SHA }],
    ];
    for (const referenced_workflows of bad)
      assertMiss(
        decided(
          input({ runs: listing(runOf(DRAFT_ID, { referenced_workflows })), candidates: [] }),
        ),
      );
    // The entries of other refs are ignored: one entry of this merge ref is enough.
    const mixed = [...refsOf(other, "9999"), ...refsOf(MERGE_SHA)];
    assert.deepEqual(
      nextCall(
        input({ runs: listing(runOf(DRAFT_ID, { referenced_workflows: mixed })), candidates: [] }),
      ),
      {
        kind: "commit",
        index: 0,
        sha: MERGE_SHA,
      },
    );
    // (d) A commit answer that is not this commit's, or has no usable tree, binds nothing.
    for (const commit of [
      null,
      "x",
      {},
      commitOf(other, TREE),
      { ...commitOf(), tree: null },
      { ...commitOf(), tree: {} },
      commitOf(MERGE_SHA, 12),
      commitOf(MERGE_SHA, TREE.toUpperCase()),
      commitOf(MERGE_SHA, ""),
    ])
      assertMiss(decided(input({ candidates: [candidate({ commit })] })), undefined);
    // The bound candidate is accepted, and the merge commit is named in the reason.
    assert.match(decided(input()).reason, new RegExp(MERGE_SHA));
  });

  it("R40 item 20, the commit read fails: an HTTP error, a 404 or a timeout on git/commits ends the lookup as a miss after two requests", async () => {
    for (const error of [
      new Error("a request answered HTTP 404 (Not Found)"),
      new Error("a request answered HTTP 500"),
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    ]) {
      const h = await drive(
        worldOf({
          listing: listing(runOf(301), runOf(302)),
          commits: { [MERGE_SHA]: commitOf() },
        }),
        {},
        { fetchJson: failOn("commit", error) },
      );
      assert.equal(h.code, 0);
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
      assert.match(h.stderr, new RegExp(error.message.slice(0, 20)));
    }
    // The lookup ends: the second candidate is not tried. The listing and the one failed commit request are the only two.
    const urls: string[] = [];
    const h = await drive(
      worldOf({ listing: listing(runOf(301), runOf(302)) }),
      {},
      {
        fetchJson: async (url) => {
          urls.push(url);
          if (url.includes("/git/commits/")) throw new Error("a request answered HTTP 404");
          return listing(runOf(301), runOf(302));
        },
      },
    );
    assert.equal(urls.length, 2);
    assert.ok(!urls.some((u) => u.includes("/jobs?") || u.includes("/annotations")));
    assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    // A commit that the world does not hold is an HTTP 404 of the fake: the same end.
    const missing = await drive(worldOf({ commits: {} }));
    assert.equal(missing.urls.length, 2);
    assert.deepEqual(missing.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
  });

  it("R40 item 21: pull_requests[] empty, absent, of another pull request or of another base ref is a miss", () => {
    const cases: [string, unknown][] = [
      ["empty (a closed or merged pull request, or a fork)", []],
      ["absent", undefined],
      ["null", null],
      ["not a list", { number: Number(PR_NUMBER) }],
      ["another pull request", [prOf(9999)]],
      ["the number as a string", [prOf(PR_NUMBER)]],
      ["another base ref", [prOf(Number(PR_NUMBER), "release/1.0")]],
      ["a base ref of another case", [prOf(Number(PR_NUMBER), "Main")]],
      ["no base", [{ ...prOf(), base: undefined }]],
      ["a base with no ref", [{ ...prOf(), base: {} }]],
      [
        "entries of other pull requests and bases only",
        [prOf(9999), prOf(Number(PR_NUMBER), "other"), null, 3],
      ],
    ];
    for (const [, pull_requests] of cases)
      assertMiss(
        decided(input({ runs: listing(runOf(DRAFT_ID, { pull_requests })), candidates: [] })),
        /no successful pull_request run/,
      );
    assert.deepEqual(keptRuns([runOf(DRAFT_ID, { pull_requests: [] })], self()), []);
    // One entry that names this pull request and this base is enough, among others.
    const among = [prOf(9999), prOf(), prOf(Number(PR_NUMBER), "other")];
    assert.equal(
      decided(input({ runs: listing(runOf(DRAFT_ID, { pull_requests: among })) })).reuse,
      true,
    );
    // A candidate of another pull request is skipped for the next one; nothing is requested for it.
    const next = input({
      runs: listing(runOf(401, { pull_requests: [prOf(9999)] }), runOf(402)),
      candidates: [],
    });
    assert.deepEqual(nextCall(next), { kind: "commit", index: 0, sha: MERGE_SHA });
    assert.deepEqual(
      keptRuns((next.runs as { workflow_runs: unknown[] }).workflow_runs, self()).map((k) => k.id),
      [402],
    );
  });

  it("a malformed PR_NUMBER or BASE_REF is a miss before any request", async () => {
    for (const self_ of [
      self({ prNumber: "" }),
      self({ prNumber: "0" }),
      self({ prNumber: "012" }),
      self({ prNumber: "12a" }),
      self({ prNumber: "-1" }),
      self({ prNumber: " 12" }),
      self({ baseRef: "" }),
      self({ baseRef: "a b" }),
      self({ baseRef: "x;y" }),
      self({ baseRef: "x\ny" }),
      self({ baseRef: "$(id)" }),
    ])
      assertMiss(
        decided(input({ self: self_, runs: undefined, candidates: [] })),
        /PR_NUMBER|BASE_REF/,
      );
    for (const baseRef of ["main", "release/1.0", "release/x_y-z", "feature.1"])
      assert.deepEqual(
        nextCall(input({ self: self({ baseRef }), runs: undefined, candidates: [] })),
        { kind: "runs" },
        baseRef,
      );
    for (const env of [
      { PR_NUMBER: undefined },
      { PR_NUMBER: "" },
      { PR_NUMBER: "abc" },
      { BASE_REF: undefined },
      { BASE_REF: "a b" },
    ]) {
      const h = await drive(worldOf(), env);
      assert.deepEqual(h.urls, [], JSON.stringify(env));
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"], JSON.stringify(env));
    }
  });

  it("the request order is the listing, then the commit, then the jobs, then the annotations of each candidate", () => {
    const first = input({ runs: listing(runOf()), candidates: [] });
    assert.deepEqual(nextCall({ ...first, runs: undefined }), { kind: "runs" });
    assert.deepEqual(nextCall(first), { kind: "commit", index: 0, sha: MERGE_SHA });
    assert.deepEqual(nextCall({ ...first, candidates: [{ commit: commitOf() }] }), {
      kind: "jobs",
      index: 0,
      runId: DRAFT_ID,
    });
    assert.deepEqual(nextCall({ ...first, candidates: [{ commit: commitOf(), jobs: jobsOf() }] }), {
      kind: "annotations",
      index: 0,
      jobId: JOB_ID,
    });
    // A candidate whose commit has another tree never costs a jobs or an annotations request.
    const second = input({
      runs: listing(runOf(401), runOf(402)),
      candidates: [{ commit: commitOf(MERGE_SHA, OTHER_TREE) }],
    });
    assert.deepEqual(nextCall(second), { kind: "commit", index: 1, sha: MERGE_SHA });
  });

  it("the worst case through decide() is 10 requests: a commit tree that matches, an anchor that passes and evidence that differs, three times", async () => {
    const ids = [501, 502, 503, 504];
    const jobIds = [21, 22, 23, 24];
    const world = worldOf({
      listing: listing(...ids.map((id) => runOf(id))),
      jobs: Object.fromEntries(ids.map((id, i) => [id, jobsOf(undefined, jobIds[i])])),
      annotations: Object.fromEntries(
        jobIds.map((j) => [j, annotationsOf(evidence({ tree: OTHER_TREE }))]),
      ),
    });
    const h = await drive(world);
    const kinds = h.urls.map((u) =>
      u.includes("/git/commits/")
        ? "c"
        : u.includes("/jobs?")
          ? "j"
          : u.includes("/annotations")
            ? "a"
            : "l",
    );
    assert.equal(kinds.join(""), "lcjacjacja");
    assert.equal(h.urls.length, MAX_CALLS);
    // Three commits that differ cost the listing and three commit requests only.
    const tree = await drive(
      worldOf({
        listing: listing(...ids.map((id) => runOf(id))),
        commits: { [MERGE_SHA]: commitOf(MERGE_SHA, OTHER_TREE) },
      }),
    );
    assert.equal(tree.urls.length, 4);
    assert.deepEqual(tree.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
  });

  it("mergeShaOf() and treeOfCommit() read what GitHub wrote, and nothing else", () => {
    assert.equal(mergeShaOf(runOf(), self()), MERGE_SHA);
    assert.equal(
      mergeShaOf(runOf(DRAFT_ID, { referenced_workflows: refsOf(other) }), self()),
      other,
    );
    assert.equal(
      mergeShaOf(runOf(DRAFT_ID, { referenced_workflows: refsOf(MERGE_SHA, "1") }), self()),
      undefined,
    );
    assert.equal(mergeShaOf({}, self()), undefined);
    assert.equal(treeOfCommit(commitOf(), MERGE_SHA), TREE);
    assert.equal(treeOfCommit(commitOf(), other), undefined, "an answer for another commit");
    assert.equal(treeOfCommit(undefined, MERGE_SHA), undefined);
  });
});

describe("R40 item 20: the base commit (issue #2639): a merge commit of the same tree but other parents is not reused", () => {
  const mergeOf = (...parents: unknown[]): Obj => commitOf(MERGE_SHA, TREE, parentsOf(...parents));
  const SECOND_MERGE = "a".repeat(40);
  /** Parents that are not exactly [BASE, HEAD], all on a commit whose tree matches. */
  const WRONG: [string, unknown][] = [
    ["another first parent: the base advanced", parentsOf(OTHER_BASE, HEAD)],
    ["another second parent", parentsOf(BASE, OTHER_HEAD)],
    ["swapped parents", parentsOf(HEAD, BASE)],
    ["no parent", []],
    ["one parent, the base", parentsOf(BASE)],
    ["one parent, the head", parentsOf(HEAD)],
    ["three parents that start with the pair", parentsOf(BASE, HEAD, OTHER_BASE)],
    ["three parents that end with the pair", parentsOf(OTHER_BASE, BASE, HEAD)],
    ["null", null],
    ["not a list", { sha: BASE }],
    ["a string", `${BASE} ${HEAD}`],
    ["entries that are bare strings", [BASE, HEAD]],
    ["a null entry", [null, { sha: HEAD }]],
    ["an entry with no sha", [{ sha: BASE }, {}]],
    ["a sha that is not a string", parentsOf(BASE, 12)],
    ["a sha that is not hex", parentsOf(BASE, "z".repeat(40))],
    ["an uppercase sha", parentsOf(BASE.toUpperCase(), HEAD)],
    ["the pair followed by a malformed entry", [...parentsOf(BASE, HEAD), null]],
  ];

  it("the happy commit merges exactly the base commit then the head SHA, in the shape of the fixture", () => {
    assert.deepEqual(COMMIT["parents"] && (COMMIT["parents"] as Obj[])[0], { sha: BASE });
    assert.equal((COMMIT["parents"] as Obj[]).length, 2);
    assert.deepEqual(parentsOfCommit(commitOf(), MERGE_SHA), [BASE, HEAD]);
  });

  it("every other list of parents is a miss with the matching tree, and no further request is named for the candidate", () => {
    for (const [label, parents] of WRONG) {
      const commit = commitOf(MERGE_SHA, TREE, parents);
      // With the jobs and the evidence at hand: nothing else would refuse this candidate.
      const full = decide(input({ candidates: [candidate({ commit })] }));
      assert.equal(full.done && full.decision.reuse, false, label);
      // With the commit alone: the candidate is dropped before its jobs.
      assert.equal(decide(input({ candidates: [{ commit }] })).done, true, label);
    }
    const { parents: _parents, ...absent } = commitOf();
    assertMiss(decided(input({ candidates: [candidate({ commit: absent })] })), /no candidate run/);
    assert.equal(decide(input({ candidates: [{ commit: absent }] })).done, true);
  });

  it("the base of this run is what is compared: the same commit answer is a miss for a run on another base", () => {
    assertMiss(decided(input({ self: self({ base: OTHER_BASE }) })), /no candidate run/);
    const d = decided(
      input({
        self: self({ base: OTHER_BASE }),
        candidates: [candidate({ commit: mergeOf(OTHER_BASE, HEAD) })],
      }),
    );
    assert.equal(d.reuse, true);
  });

  it("the next candidate is asked for and accepted after one is skipped for its parents", () => {
    const runs = listing(runOf(401), runOf(402, { referenced_workflows: refsOf(SECOND_MERGE) }));
    const skipped = { commit: mergeOf(OTHER_BASE, HEAD) };
    assert.deepEqual(nextCall(input({ runs, candidates: [skipped] })), {
      kind: "commit",
      index: 1,
      sha: SECOND_MERGE,
    });
    const good = candidate({ commit: commitOf(SECOND_MERGE) });
    const d = decided(input({ runs, candidates: [skipped, good] }));
    assert.deepEqual([d.reuse, d.runId], [true, "402"]);
  });

  it("main(): a skipped candidate costs its commit alone, and the next one is accepted", async () => {
    const h = await drive(
      worldOf({
        listing: listing(runOf(401), runOf(402, { referenced_workflows: refsOf(SECOND_MERGE) })),
        commits: {
          [MERGE_SHA]: mergeOf(OTHER_BASE, HEAD),
          [SECOND_MERGE]: commitOf(SECOND_MERGE),
        },
        jobs: { 402: jobsOf() },
      }),
    );
    assert.deepEqual(h.urls, [
      listingUrl(self()),
      commitUrl(self(), MERGE_SHA),
      commitUrl(self(), SECOND_MERGE),
      jobsUrl(self(), 402),
      annotationsUrl(self(), JOB_ID),
    ]);
    assert.deepEqual(h.outputWrites, ["reuse=true\nreuse-run-id=402\n"]);
  });

  it("an unreadable or malformed base is refused before any request", () => {
    for (const base of [null, "", "HEAD^1", BASE.slice(0, 39), BASE.toUpperCase(), `${BASE}\n`])
      assertMiss(
        decided(input({ self: self({ base }), runs: undefined, candidates: [] })),
        /base commit is unreadable/,
      );
  });

  it("main(): a base that readBase cannot read, or reads as garbage, is a miss with its cause and zero API calls", async () => {
    for (const readBase of [
      (): string => {
        throw new Error("fatal: ambiguous argument 'HEAD^1'");
      },
      () => "",
      () => "not-a-sha",
    ]) {
      const h = await drive(worldOf(), {}, { readBase });
      assert.equal(h.code, 0);
      assert.deepEqual(h.urls, [], "zero API calls");
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
      assert.match(h.summary, /base commit is unreadable/);
    }
  });

  it("parentsOfCommit() gives the parent SHAs in order, or undefined for another commit or a malformed list", () => {
    for (const shas of [[], [BASE], [BASE, HEAD], [HEAD, BASE], [BASE, HEAD, OTHER_BASE]])
      assert.deepEqual(parentsOfCommit(mergeOf(...shas), MERGE_SHA), shas);
    assert.equal(parentsOfCommit(commitOf(), "a".repeat(40)), undefined, "another commit");
    const { parents: _parents, ...absent } = commitOf();
    for (const body of [
      absent,
      undefined,
      null,
      "x",
      {},
      commitOf(MERGE_SHA, TREE, null),
      commitOf(MERGE_SHA, TREE, { sha: BASE }),
      commitOf(MERGE_SHA, TREE, [BASE, HEAD]),
      commitOf(MERGE_SHA, TREE, [{ sha: BASE }, null]),
      commitOf(MERGE_SHA, TREE, [{ sha: BASE }, {}]),
      mergeOf(BASE, 12),
      mergeOf(BASE, HEAD.toUpperCase()),
    ])
      assert.equal(parentsOfCommit(body, MERGE_SHA), undefined, JSON.stringify(body));
  });
});

describe("R40 item 17: the evidence line over 4,096 bytes is refused by the encoder", () => {
  const PREFIX = `::notice title=${EVIDENCE_TITLE}::`;
  /** A selection that makes the whole line exactly `bytes` long (one long id is a valid list). */
  const selectedForBytes = (bytes: number): string => {
    const base = Buffer.byteLength(
      encodeEvidence({ head: HEAD, tree: TREE, selected: "," }),
      "utf8",
    );
    return `,${"a".repeat(bytes - base - 1)},`;
  };
  const line = (selected: string): string => encodeEvidence({ head: HEAD, tree: TREE, selected });

  it("R40 item 17: a line of 4,097 bytes is refused with its size, and a line of 4,096 bytes is written", () => {
    assert.equal(LINE_MAX_BYTES, 4096);
    const ok = line(selectedForBytes(4096));
    assert.equal(Buffer.byteLength(ok, "utf8"), 4096);
    assert.throws(() => line(selectedForBytes(4097)), /4097 bytes, the limit is 4096/);
    assert.throws(() => line(selectedForBytes(5000)), /5000 bytes/);
    assert.equal(Buffer.byteLength(line(selectedForBytes(4095)), "utf8"), 4095);
  });
  it("the longest realistic selection, 160 ids of about 3,153 bytes, is written and read back", () => {
    const ids = Array.from({ length: 160 }, (_, i) => `capability-${String(i).padStart(3, "0")}`);
    const selected = `,${ids.join(",")},`;
    const written = line(selected);
    assert.ok(Buffer.byteLength(written) < LINE_MAX_BYTES);
    assert.equal(parseEvidence(written.slice(PREFIX.length)).selected, selected);
  });
  it("the byte count is the byte length of the whole line, prefix included", () => {
    const sel = selectedForBytes(4096);
    assert.equal(Buffer.byteLength(line(sel)) - Buffer.byteLength(line(",")), sel.length - 1);
  });
  it("the golden line: the encoder writes exactly the committed evidence-line.txt, and the parser reads it back", () => {
    const written = encodeEvidence({ head: HEAD, tree: TREE, selected: SELECTED });
    assert.equal(`${written}\n`, GOLDEN);
    assert.ok(written.startsWith(PREFIX));
    assert.deepEqual(parseEvidence(written.slice(PREFIX.length)), evidence());
    assert.equal(written.split("\n").length, 1, "one line");
  });
  it("the encoder refuses a field that fails its grammar, so no line is written", () => {
    for (const bad of [
      { head: "xyz", tree: TREE, selected: SELECTED },
      { head: HEAD, tree: TREE.toUpperCase(), selected: SELECTED },
      { head: HEAD, tree: "", selected: SELECTED },
      { head: HEAD, tree: TREE, selected: "docs-index" },
      { head: HEAD, tree: TREE, selected: ",a\nb," },
      { head: HEAD, tree: TREE, selected: ",a%0Ab," },
    ])
      assert.throws(() => encodeEvidence(bad), /not a|is not/, JSON.stringify(bad));
  });
  it("a SHA-256 object id (64 hex digits) is within the grammar; 39 and 65 digits are not", () => {
    const sha256 = "a".repeat(64);
    assert.doesNotThrow(() => encodeEvidence({ head: sha256, tree: sha256, selected: SELECTED }));
    assert.throws(() => encodeEvidence({ head: "a".repeat(39), tree: TREE, selected: SELECTED }));
    assert.throws(() => encodeEvidence({ head: "a".repeat(65), tree: TREE, selected: SELECTED }));
  });
  it("the grammars: run id without a leading zero, selection empty, all or framed", () => {
    for (const ok of ["1", "50609686340"]) assert.match(ok, RUN_ID_GRAMMAR);
    for (const bad of ["", "0", "01", "-1", "1.0", "1e3", " 1"])
      assert.doesNotMatch(bad, RUN_ID_GRAMMAR);
    for (const ok of ["", "all", ",", ",a,", ",a,b-1,"]) assert.match(ok, SELECTED_GRAMMAR);
    for (const bad of ["a", ",a", "a,", ",a,,b,", ", ,", "ALL", ",A,", "all,", ",all"]) {
      assert.doesNotMatch(bad, SELECTED_GRAMMAR, bad);
    }
  });
});

describe("a bare `,` selection (a selection that names nothing)", () => {
  // plan.ts selectedValue() writes `,` when no capability is selected and not every one is: a reachable value, not a
  // fail-open one (a failed plan writes `all` or nothing). It is a list with no id, so it is neither empty nor `all`.
  const bare = ",";
  it("is the lone comma the plan writes for an empty selection, and it fits the grammar", () => {
    assert.match(bare, SELECTED_GRAMMAR);
    assert.doesNotThrow(() => encodeEvidence({ head: HEAD, tree: TREE, selected: bare }));
  });
  it("is NOT refused by item 13: with a draft run of the same tree and the same `,` the lookup accepts it", () => {
    const ev = annotationsOf(evidence({ selected: bare }));
    const d = decided(
      input({ self: self({ selected: bare }), candidates: [candidate({ annotations: ev })] }),
    );
    assert.equal(d.reuse, true, "reusable");
    assert.equal(d.runId, String(DRAFT_ID));
  });
  it("is still refused when the draft carried another selection", () => {
    assertMiss(decided(input({ self: self({ selected: bare }) })), undefined);
  });
});

// ---- main() under injected dependencies ----

interface World {
  listing: unknown;
  /** The answers of GET git/commits/{sha}, by sha. */
  commits: Record<string, unknown>;
  jobs: Record<number, unknown>;
  annotations: Record<number, unknown>;
}
/** The happy world: one matching draft run, its jobs and its annotations. */
function worldOf(over: Partial<World> = {}): World {
  return {
    listing: listing(runOf()),
    commits: { [MERGE_SHA]: commitOf() },
    jobs: { [DRAFT_ID]: jobsOf() },
    annotations: { [JOB_ID]: annotationsOf(evidence()) },
    ...over,
  };
}
const ENV: Record<string, string | undefined> = {
  GITHUB_REPOSITORY: REPO,
  GITHUB_RUN_ID: SELF_RUN,
  GITHUB_OUTPUT: "/out/github_output",
  GITHUB_STEP_SUMMARY: "/out/summary.md",
  GITHUB_TOKEN: "ghs_not_a_real_token",
  HEAD_SHA: HEAD,
  SELECTED,
  TIER: "ready",
  PR_NUMBER,
  BASE_REF,
};
interface Harness {
  code: number;
  urls: string[];
  writes: { path: string; text: string }[];
  outputWrites: string[];
  summary: string;
  stderr: string;
  stdout: string;
  timers: number[];
  signals: AbortSignal[];
  controllers: Map<number, AbortController[]>;
}
/** Answers the three requests of a lookup from `world`; an unknown URL is an HTTP error. */
function answerFrom(world: World, urls: string[]): Deps["fetchJson"] {
  return async (url) => {
    urls.push(url);
    if (url === listingUrl(self())) return world.listing;
    const commit = /\/git\/commits\/([0-9a-f]+)$/.exec(url);
    if (commit !== null && world.commits[commit[1] ?? ""] !== undefined)
      return world.commits[commit[1] ?? ""];
    const jobs = /\/actions\/runs\/(\d+)\/jobs\?/.exec(url);
    if (jobs !== null && world.jobs[Number(jobs[1])] !== undefined)
      return world.jobs[Number(jobs[1])];
    const ann = /\/check-runs\/(\d+)\/annotations\?/.exec(url);
    if (ann !== null && world.annotations[Number(ann[1])] !== undefined)
      return world.annotations[Number(ann[1])];
    throw new Error(`a request answered HTTP 404 (${url})`);
  };
}
/** A fetch that answers from the world but throws `error` on the request of the named kind. */
const failOn =
  (kind: "listing" | "commit" | "jobs" | "annotations", error: Error): Deps["fetchJson"] =>
  async (url) => {
    const is = url.includes("/workflows/")
      ? "listing"
      : url.includes("/git/commits/")
        ? "commit"
        : url.includes("/jobs?")
          ? "jobs"
          : "annotations";
    if (is === kind) throw error;
    return answerFrom(worldOf(), [])(url, new AbortController().signal);
  };
/** Runs main() with fakes: no git, no network, no clock. `over` replaces any dependency. */
async function drive(
  world: World,
  env: Record<string, string | undefined> = {},
  over: Partial<Deps> | ((h: Harness) => Partial<Deps>) = {},
  evidenceMode = false,
): Promise<Harness> {
  const h: Harness = {
    code: -1,
    urls: [],
    writes: [],
    outputWrites: [],
    summary: "",
    stderr: "",
    stdout: "",
    timers: [],
    signals: [],
    controllers: new Map(),
  };
  const deps: Deps = {
    readTree: () => TREE,
    readBase: () => BASE,
    readChanged: () => ["docs/guide.md"],
    abortAfter: (ms) => {
      h.timers.push(ms);
      const c = new AbortController();
      h.controllers.set(ms, [...(h.controllers.get(ms) ?? []), c]);
      return c.signal;
    },
    fetchJson: async (url, signal) => {
      h.signals.push(signal);
      return answerFrom(world, h.urls)(url, signal);
    },
    appendFile: (p, text) => {
      h.writes.push({ path: p, text });
    },
    ...(typeof over === "function" ? over(h) : over),
  };
  const err = mock.method(process.stderr, "write", (c: unknown) => {
    h.stderr += String(c);
    return true;
  });
  const out = mock.method(process.stdout, "write", (c: unknown) => {
    h.stdout += String(c);
    return true;
  });
  try {
    h.code = await main({ ...ENV, ...env } as NodeJS.ProcessEnv, deps, evidenceMode);
  } finally {
    err.mock.restore();
    out.mock.restore();
  }
  h.outputWrites = h.writes.filter((w) => w.path === "/out/github_output").map((w) => w.text);
  h.summary = h.writes
    .filter((w) => w.path === "/out/summary.md")
    .map((w) => w.text)
    .join("");
  return h;
}
const lastIsOutput = (h: Harness): boolean => h.writes.at(-1)?.path === "/out/github_output";

describe("main(): the lookup end to end under injected dependencies", () => {
  it("the happy path: four requests in order (listing, commit, jobs, annotations), reuse=true and the run id written once and last, the summary first", async () => {
    const h = await drive(worldOf());
    assert.equal(h.code, 0);
    assert.deepEqual(h.urls, [
      listingUrl(self()),
      commitUrl(self(), MERGE_SHA),
      jobsUrl(self(), DRAFT_ID),
      annotationsUrl(self(), JOB_ID),
    ]);
    assert.deepEqual(h.outputWrites, [`reuse=true\nreuse-run-id=${DRAFT_ID}\n`]);
    assert.ok(lastIsOutput(h), "the outputs are the last write");
    assert.equal(h.writes.length, 2);
    assert.equal(h.writes[0]?.path, "/out/summary.md");
    assert.match(h.summary, new RegExp(`draft run \`${DRAFT_ID}\``));
    assert.match(h.summary, new RegExp(TREE));
    assert.match(h.stdout, new RegExp(`reuse=true`));
  });

  it("the newest run wins: with two matching draft runs the first listed is accepted, and the older one is never read", async () => {
    const newer = 50609686999;
    const world = worldOf({
      listing: listing(runOf(newer), runOf(DRAFT_ID)),
      jobs: { [newer]: jobsOf(undefined, 77), [DRAFT_ID]: jobsOf() },
      annotations: { 77: annotationsOf(evidence()), [JOB_ID]: annotationsOf(evidence()) },
    });
    const h = await drive(world);
    assert.deepEqual(h.outputWrites, [`reuse=true\nreuse-run-id=${newer}\n`]);
    assert.equal(h.urls.length, 4);
    assert.ok(!h.urls.some((u) => u.includes(`/runs/${DRAFT_ID}/`)), "the older run is not read");
  });

  it("newest wins only among matches: a newer run that does not match is passed over for an older one that does", async () => {
    const newer = 50609686999;
    const world = worldOf({
      listing: listing(runOf(newer), runOf(DRAFT_ID)),
      jobs: { [newer]: jobsOf(undefined, 77), [DRAFT_ID]: jobsOf() },
      annotations: {
        77: annotationsOf(evidence({ tree: OTHER_TREE })),
        [JOB_ID]: annotationsOf(evidence()),
      },
    });
    const h = await drive(world);
    assert.deepEqual(h.outputWrites, [`reuse=true\nreuse-run-id=${DRAFT_ID}\n`]);
    assert.equal(h.urls.length, 7);
  });

  it("the worst case is 10 requests: one listing, then commit, jobs and annotations of three candidates, and the fourth is never read", async () => {
    const ids = [301, 302, 303, 304];
    const jobIds = [11, 12, 13, 14];
    const world = worldOf({
      listing: listing(...ids.map((id) => runOf(id))),
      jobs: Object.fromEntries(ids.map((id, i) => [id, jobsOf(undefined, jobIds[i])])),
      annotations: Object.fromEntries(
        jobIds.map((jobId) => [jobId, annotationsOf(evidence({ tree: OTHER_TREE }))]),
      ),
    });
    const h = await drive(world);
    assert.equal(h.code, 0);
    assert.equal(h.urls.length, 10);
    assert.equal(h.urls.length, MAX_CALLS);
    assert.ok(!h.urls.some((u) => u.includes("/runs/304/") || u.includes("/check-runs/14/")));
    assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    assert.match(h.summary, /examined bound/);
  });

  it("a candidate whose anchor fails costs its commit and its jobs, and no annotations request", async () => {
    const world = worldOf({
      listing: listing(runOf(301), runOf(302)),
      jobs: { 301: jobsOf((j) => void (j["conclusion"] = "failure")), 302: jobsOf() },
    });
    const h = await drive(world);
    assert.equal(h.urls.length, 6);
    assert.equal(h.urls.filter((u) => u.includes("/annotations")).length, 1);
    assert.deepEqual(h.outputWrites, [`reuse=true\nreuse-run-id=302\n`]);
  });

  it("a full annotation page is skipped: its end may be cut off, so a hundred annotations are never trusted", async () => {
    const filler = (n: number): unknown[] =>
      Array.from({ length: n }, (_, i) => ({ ...(ANNOTATIONS[0] as Obj), start_line: i + 10 }));
    const full = [...filler(ANNOTATIONS_PER_PAGE - 1), ...annotationsOf(evidence()).slice(1)];
    assert.equal(full.length, ANNOTATIONS_PER_PAGE);
    const h = await drive(worldOf({ annotations: { [JOB_ID]: full } }));
    assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"], "100 annotations: skipped");
    // One fewer is a page that ended by itself: the same evidence is accepted.
    const short = [...filler(ANNOTATIONS_PER_PAGE - 2), ...annotationsOf(evidence()).slice(1)];
    assert.equal(short.length, ANNOTATIONS_PER_PAGE - 1);
    const ok = await drive(worldOf({ annotations: { [JOB_ID]: short } }));
    assert.deepEqual(ok.outputWrites, [`reuse=true\nreuse-run-id=${DRAFT_ID}\n`]);
    // The same through decide().
    assertMiss(decided(input({ candidates: [candidate({ annotations: full })] })));
  });

  it("a miss writes reuse=false with an empty run id, and the summary names the reason", async () => {
    const h = await drive(worldOf({ listing: listing() }));
    assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    assert.match(h.summary, /Not reused: no successful pull_request run/);
    assert.equal(h.urls.length, 1);
  });

  it("the refusals of items 12 and 13 make no request at all and still write the outputs", async () => {
    for (const env of [
      { TIER: "draft" },
      { TIER: "queue" },
      { TIER: "push" },
      { TIER: "full" },
      { TIER: "" },
      { SELECTED: "" },
      { SELECTED: "all" },
    ]) {
      const h = await drive(worldOf(), env);
      assert.deepEqual(h.urls, [], JSON.stringify(env));
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"], JSON.stringify(env));
    }
  });

  it("a change under specs/ and a selection naming skill-evals-attestation reuse, and the summary names the delta", async () => {
    const selected = ",skill-evals-attestation,";
    const h = await drive(
      worldOf({ annotations: { [JOB_ID]: annotationsOf(evidence({ selected })) } }),
      { SELECTED: selected },
      { readChanged: () => ["specs/a.md"] },
    );
    assert.equal(h.urls.length, 4);
    assert.deepEqual(h.outputWrites, [`reuse=true\nreuse-run-id=${DRAFT_ID}\n`]);
    for (const check of ["lint-specs", "check-spec-id-reserved", "skill-evals-attestation"])
      assert.ok(h.summary.includes(check), check);
  });

  it("an unusable input is a miss before any request: a missing repository, run id or head SHA, an unreadable tree", async () => {
    for (const env of [
      { GITHUB_REPOSITORY: undefined },
      { GITHUB_REPOSITORY: "not-a-repo" },
      { GITHUB_REPOSITORY: "a/b/c" },
      { GITHUB_RUN_ID: undefined },
      { GITHUB_RUN_ID: "abc" },
      { GITHUB_RUN_ID: "012" },
      { HEAD_SHA: undefined },
      { HEAD_SHA: "abc123" },
    ]) {
      const h = await drive(worldOf(), env);
      assert.deepEqual(h.urls, [], JSON.stringify(env));
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"], JSON.stringify(env));
    }
    for (const readTree of [
      () => "",
      () => "not a sha",
      () => {
        throw new Error("not a git repository");
      },
    ]) {
      const h = await drive(worldOf(), {}, { readTree });
      assert.deepEqual(h.urls, []);
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    }
  });

  it("every dependency that throws still ends in exit 0 and exactly one last write of reuse=false", async () => {
    const boom = (what: string) => () => {
      throw new Error(what);
    };
    const cases: [string, Partial<Deps>, RegExp][] = [
      ["readTree", { readTree: boom("tree exploded") }, /a miss|unreadable|the tree/],
      ["readChanged", { readChanged: boom("diff exploded") }, /changed files are unreadable/],
      ["abortAfter", { abortAfter: boom("clock exploded") }, /clock exploded/],
      [
        "fetchJson (rejects)",
        { fetchJson: () => Promise.reject(new Error("network exploded")) },
        /network exploded/,
      ],
      [
        "fetchJson (throws synchronously)",
        { fetchJson: boom("sync exploded") as unknown as Deps["fetchJson"] },
        /sync exploded/,
      ],
    ];
    for (const [name, over, summary] of cases) {
      const h = await drive(worldOf(), {}, over);
      assert.equal(h.code, 0, name);
      assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"], name);
      assert.ok(lastIsOutput(h), `${name}: the output is the last write`);
      assert.match(`${h.stderr}${h.summary}`, summary, name);
    }
  });

  it("a throwing summary write does not discard a decision, and a throwing output write still exits 0", async () => {
    const written: string[] = [];
    const h = await drive(
      worldOf(),
      {},
      {
        appendFile: (p, text) => {
          if (p === "/out/summary.md") throw new Error("summary denied");
          written.push(text);
        },
      },
    );
    assert.equal(h.code, 0);
    assert.deepEqual(
      written,
      [`reuse=true\nreuse-run-id=${DRAFT_ID}\n`],
      "the hit survives a cosmetic failure",
    );
    assert.match(h.stderr, /summary denied/);
    const h2 = await drive(
      worldOf(),
      {},
      {
        appendFile: () => {
          throw new Error("disk full");
        },
      },
    );
    assert.equal(h2.code, 0);
    assert.match(h2.stderr, /disk full/);
  });

  it("a missing or empty GITHUB_OUTPUT: exit 0, no output written, the cause on stderr, the summary still written", async () => {
    for (const GITHUB_OUTPUT of [undefined, ""]) {
      const h = await drive(worldOf(), { GITHUB_OUTPUT });
      assert.equal(h.code, 0);
      assert.deepEqual(h.outputWrites, []);
      assert.match(h.stderr, /GITHUB_OUTPUT is not set/);
      assert.match(h.summary, /Reused/);
    }
  });

  it("a missing GITHUB_STEP_SUMMARY still writes the outputs, once, last", async () => {
    const h = await drive(worldOf(), { GITHUB_STEP_SUMMARY: undefined });
    assert.equal(h.code, 0);
    assert.deepEqual(
      h.writes.map((w) => w.path),
      ["/out/github_output"],
    );
  });

  it("reuse is true only together with a run id: the one hit writes a non-empty id, every miss an empty one", async () => {
    const hit = await drive(worldOf());
    assert.match(hit.outputWrites[0] ?? "", /^reuse=true\nreuse-run-id=[1-9][0-9]*\n$/);
    const miss = await drive(worldOf({ listing: listing() }));
    assert.match(miss.outputWrites[0] ?? "", /^reuse=false\nreuse-run-id=\n$/);
  });

  it("the deadline: a lookup that has used its 6 s makes no further request and is a miss with the cause", async () => {
    const h = await drive(worldOf(), {}, (self) => ({
      fetchJson: async (url) => {
        // The listing answers, then the deadline passes while the response is in flight.
        for (const c of self.controllers.get(DEADLINE_MS) ?? []) c.abort();
        self.urls.push(url);
        return worldOf().listing;
      },
    }));
    assert.equal(h.code, 0);
    assert.equal(h.urls.length, 1, "no request after the deadline");
    assert.deepEqual(h.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    assert.match(h.stderr, /the lookup exceeded its 6 s deadline/);
    assert.ok(lastIsOutput(h));
  });

  it("the timers: one deadline of 6 s, then a request timeout of 3 s per request, each request signal joined to the deadline", async () => {
    const h = await drive(worldOf());
    assert.deepEqual(h.timers, [DEADLINE_MS, REQUEST_MS, REQUEST_MS, REQUEST_MS, REQUEST_MS]);
    assert.equal(h.signals.length, 4);
    // Aborting the deadline aborts the signal of the request in flight (AbortSignal.any), and the lookup is a miss.
    const h2 = await drive(worldOf(), {}, (self) => ({
      fetchJson: (_url, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted by the deadline")));
          // A microtask, not a timer: stdout is mocked while main() runs, and the test runner must not flush into it.
          queueMicrotask(() => {
            for (const c of self.controllers.get(DEADLINE_MS) ?? []) c.abort();
          });
        }),
    }));
    assert.equal(h2.code, 0);
    assert.deepEqual(h2.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    assert.match(h2.stderr, /aborted by the deadline/);
    // The request timer aborts it too.
    const h3 = await drive(worldOf(), {}, (self) => ({
      fetchJson: (_url, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("request timed out")));
          // A microtask, not a timer: stdout is mocked while main() runs, and the test runner must not flush into it.
          queueMicrotask(() => {
            for (const c of self.controllers.get(REQUEST_MS) ?? []) c.abort();
          });
        }),
    }));
    assert.deepEqual(h3.outputWrites, ["reuse=false\nreuse-run-id=\n"]);
    assert.match(h3.stderr, /request timed out/);
  });

  it("the token is never put in a URL, a summary or an output", async () => {
    const h = await drive(worldOf());
    const all = [...h.urls, h.summary, ...h.outputWrites, h.stdout, h.stderr].join("\n");
    assert.ok(!all.includes(ENV["GITHUB_TOKEN"] ?? "?"));
  });
});

describe("main() --evidence: the draft run writes one line, or refuses (R38, item 17)", () => {
  it("writes the golden line on stdout and returns 0", async () => {
    const h = await drive(worldOf(), {}, {}, true);
    assert.equal(h.code, 0);
    assert.equal(h.stdout, GOLDEN);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.urls, []);
  });
  it("returns 1 with the cause and no line when the line is over 4,096 bytes", async () => {
    const huge = `,${"a".repeat(LINE_MAX_BYTES)},`;
    const h = await drive(worldOf(), { SELECTED: huge }, {}, true);
    assert.equal(h.code, 1);
    assert.equal(h.stdout, "");
    assert.match(
      h.stderr,
      /the evidence is not written: the evidence line is \d+ bytes, the limit is 4096/,
    );
  });
  it("returns 1 with no line when the tree cannot be read, or a value fails its grammar", async () => {
    for (const [env, over] of [
      [
        {},
        {
          readTree: () => {
            throw new Error("no git");
          },
        },
      ],
      [{ HEAD_SHA: "xyz" }, {}],
      [{ HEAD_SHA: undefined }, {}],
      [{ SELECTED: "docs-index" }, {}],
    ] as [Record<string, string | undefined>, Partial<Deps>][]) {
      const h = await drive(worldOf(), env, over, true);
      assert.equal(h.code, 1, JSON.stringify(env));
      assert.equal(h.stdout, "");
    }
  });
  it("an empty selection and `all` are written as they are (the lookup, not the encoder, refuses them)", async () => {
    for (const SELECTED_ of ["", "all", ","]) {
      const h = await drive(worldOf(), { SELECTED: SELECTED_ }, {}, true);
      assert.equal(h.code, 0, JSON.stringify(SELECTED_));
      assert.match(h.stdout, /^::notice title=ci-draft-evidence::\{/);
    }
  });
});

// ---- the script as a process: a real git repository and a loopback HTTP server ----

interface Proc {
  code: number | null;
  stdout: string;
  stderr: string;
}
/** Runs a command asynchronously (the loopback server lives in this process, so no spawnSync). */
function exec(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<Proc> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { cwd, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : null;
        resolve({ code, stdout, stderr });
      },
    );
  });
}
/** The environment without the GIT_* variables a hook run would leak into the temporary repository. */
const cleanEnv = (extra: Record<string, string | undefined>): NodeJS.ProcessEnv => {
  const base: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env))
    if (!k.startsWith("GIT_") && !/^(GITHUB_|HEAD_SHA$|SELECTED$|TIER$)/.test(k)) base[k] = v;
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) base[k] = v;
  return base;
};
/** A temporary repository of two commits; the second writes `second`. Returns its dir, the tree of HEAD and HEAD^1. */
async function repoWith(
  second: Record<string, string>,
): Promise<{ dir: string; tree: string; base: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-draft-reuse-"));
  const git = (...args: string[]) =>
    exec(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      dir,
      cleanEnv({}),
    );
  await git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "base.txt"), "base\n");
  await git("add", "-A");
  await git("commit", "-q", "-m", "base");
  for (const [rel, text] of Object.entries(second)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  await git("add", "-A");
  await git("commit", "-q", "-m", "change");
  const tree = (await git("rev-parse", "HEAD^{tree}")).stdout.trim();
  const base = (await git("rev-parse", "HEAD^1")).stdout.trim();
  return { dir, tree, base };
}
/** A loopback API that answers the three requests from `world` and records each request. */
async function serve(world: World, status = 200) {
  const seen: { url: string; auth: string | undefined; accept: string | undefined }[] = [];
  const server = http.createServer((req, res) => {
    seen.push({
      url: req.url ?? "",
      auth: req.headers.authorization,
      accept: req.headers.accept,
    });
    const url = req.url ?? "";
    let body: unknown = { message: "Not Found" };
    let code = status;
    if (url.includes("/actions/workflows/build.yml/runs")) body = world.listing;
    else if (/\/git\/commits\/[0-9a-f]+$/.test(url))
      body = world.commits[/commits\/([0-9a-f]+)$/.exec(url)?.[1] ?? ""];
    else if (/\/actions\/runs\/\d+\/jobs/.test(url))
      body = world.jobs[Number(/runs\/(\d+)\//.exec(url)?.[1])];
    else if (/\/check-runs\/\d+\/annotations/.test(url))
      body = world.annotations[Number(/check-runs\/(\d+)\//.exec(url)?.[1])];
    else code = 404;
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? null));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const { port } = server.address() as { port: number };
  return {
    seen,
    root: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
const scriptEnv = (dir: string, extra: Record<string, string | undefined>): NodeJS.ProcessEnv =>
  cleanEnv({
    GITHUB_REPOSITORY: REPO,
    GITHUB_RUN_ID: SELF_RUN,
    GITHUB_OUTPUT: path.join(dir, "out.txt"),
    GITHUB_STEP_SUMMARY: path.join(dir, "summary.md"),
    GITHUB_TOKEN: "ghs_not_a_real_token",
    HEAD_SHA: HEAD,
    SELECTED,
    TIER: "ready",
    PR_NUMBER,
    BASE_REF,
    ...extra,
  });
const NODE = [process.execPath, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT];
const cleanup = (dir: string): void => fs.rmSync(dir, { recursive: true, force: true });
/** git in `dir`, with a fixed identity and no signing; fails the test when git does. */
const gitIn =
  (dir: string) =>
  async (...args: string[]): Promise<Proc> => {
    const config = ["user.name=t", "user.email=t@example.com", "commit.gpgsign=false"];
    const r = await exec("git", [...config.flatMap((c) => ["-c", c]), ...args], dir, cleanEnv({}));
    assert.equal(r.code, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r;
  };

describe("scripts/ci-draft-reuse.ts as a process (real git, a loopback API)", () => {
  it("--evidence prints the line of the tree of HEAD and exits 0; an oversized selection exits 1 and prints nothing", async () => {
    const { dir, tree } = await repoWith({ "docs/a.md": "a\n" });
    try {
      const ok = await exec(
        NODE[0] as string,
        [...NODE.slice(1), "--evidence"],
        dir,
        scriptEnv(dir, {}),
      );
      assert.equal(ok.code, 0, ok.stderr);
      assert.equal(ok.stdout, `${encodeEvidence({ head: HEAD, tree, selected: SELECTED })}\n`);
      const big = await exec(
        NODE[0] as string,
        [...NODE.slice(1), "--evidence"],
        dir,
        scriptEnv(dir, { SELECTED: `,${"a".repeat(5000)},` }),
      );
      assert.equal(big.code, 1);
      assert.equal(big.stdout, "");
      assert.match(big.stderr, /the evidence is not written/);
    } finally {
      cleanup(dir);
    }
  });

  it("the lookup accepts a draft run of the same tree over real HTTP, with the token only in the Authorization header", async () => {
    const { dir, tree, base } = await repoWith({ "docs/a.md": "a\n" });
    const api = await serve(
      worldOf({
        commits: { [MERGE_SHA]: commitOf(MERGE_SHA, tree, parentsOf(base, HEAD)) },
        annotations: { [JOB_ID]: annotationsOf(evidence({ tree })) },
      }),
    );
    try {
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: api.root }),
      );
      assert.equal(r.code, 0, r.stderr);
      assert.equal(
        fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
        `reuse=true\nreuse-run-id=${DRAFT_ID}\n`,
      );
      assert.equal(api.seen.length, 4);
      for (const s of api.seen) {
        assert.equal(s.auth, "Bearer ghs_not_a_real_token");
        assert.equal(s.accept, "application/vnd.github+json");
        assert.ok(!s.url.includes("ghs_"));
      }
      assert.ok(!r.stdout.includes("ghs_") && !r.stderr.includes("ghs_"));
      assert.match(fs.readFileSync(path.join(dir, "summary.md"), "utf8"), /Reused/);
    } finally {
      await api.close();
      cleanup(dir);
    }
  });

  it("real git: a commit that changes a file under specs/ reaches the lookup and is accepted", async () => {
    const { dir, tree, base } = await repoWith({ "specs/0001-x.md": "spec\n", "docs/a.md": "a\n" });
    const api = await serve(
      worldOf({
        commits: { [MERGE_SHA]: commitOf(MERGE_SHA, tree, parentsOf(base, HEAD)) },
        annotations: { [JOB_ID]: annotationsOf(evidence({ tree })) },
      }),
    );
    try {
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: api.root }),
      );
      assert.equal(r.code, 0, r.stderr);
      assert.equal(
        fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
        `reuse=true\nreuse-run-id=${DRAFT_ID}\n`,
      );
      assert.equal(api.seen.length, 4);
    } finally {
      await api.close();
      cleanup(dir);
    }
  });

  it("real git: a rename out of specs/ reaches the lookup and is accepted, and both paths are listed", async () => {
    // A spec file renamed to docs/: with rename detection `git diff --name-only` lists the destination only. The script
    // passes --no-renames, so both paths are listed (spec 0329 R38).
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-draft-reuse-"));
    const git = (...args: string[]) =>
      exec(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        dir,
        cleanEnv({}),
      );
    await git("init", "-q", "-b", "main");
    fs.mkdirSync(path.join(dir, "specs"));
    fs.writeFileSync(path.join(dir, "specs", "0001-x.md"), "# a spec\n".repeat(40));
    await git("add", "-A");
    await git("commit", "-q", "-m", "base");
    fs.mkdirSync(path.join(dir, "docs"));
    await git("mv", "specs/0001-x.md", "docs/0001-x.md");
    await git("commit", "-q", "-m", "move the spec out of specs/");
    // The premise of the case: with rename detection on, the old path is not listed.
    const detected = (await git("diff", "--name-only", "HEAD^1", "HEAD")).stdout.trim();
    assert.equal(detected, "docs/0001-x.md");
    const tree = (await git("rev-parse", "HEAD^{tree}")).stdout.trim();
    const base = (await git("rev-parse", "HEAD^1")).stdout.trim();
    const api = await serve(
      worldOf({
        commits: { [MERGE_SHA]: commitOf(MERGE_SHA, tree, parentsOf(base, HEAD)) },
        annotations: { [JOB_ID]: annotationsOf(evidence({ tree })) },
      }),
    );
    try {
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: api.root }),
      );
      assert.equal(r.code, 0, r.stderr);
      assert.equal(
        fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
        `reuse=true\nreuse-run-id=${DRAFT_ID}\n`,
      );
      assert.equal(api.seen.length, 4);
      // defaultDeps lists both paths of the rename.
      const probe = `
        import { defaultDeps } from ${JSON.stringify(SCRIPT)};
        console.log(JSON.stringify(defaultDeps({}).readChanged()));`;
      const listed = await exec(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", probe],
        dir,
        cleanEnv({}),
      );
      assert.deepEqual((JSON.parse(listed.stdout) as string[]).sort(), [
        "docs/0001-x.md",
        "specs/0001-x.md",
      ]);
    } finally {
      await api.close();
      cleanup(dir);
    }
  });

  it("R40 item 18, the git failure with real git: a repository whose HEAD has no parent is a miss with zero API calls", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-draft-reuse-"));
    const git = (...args: string[]) =>
      exec(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        dir,
        cleanEnv({}),
      );
    await git("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
    await git("add", "-A");
    await git("commit", "-q", "-m", "only");
    const tree = (await git("rev-parse", "HEAD^{tree}")).stdout.trim();
    const api = await serve(
      worldOf({
        commits: { [MERGE_SHA]: commitOf(MERGE_SHA, tree) },
        annotations: { [JOB_ID]: annotationsOf(evidence({ tree })) },
      }),
    );
    try {
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: api.root }),
      );
      assert.equal(r.code, 0, r.stderr);
      assert.equal(
        fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
        "reuse=false\nreuse-run-id=\n",
      );
      assert.deepEqual(api.seen, []);
      assert.match(
        fs.readFileSync(path.join(dir, "summary.md"), "utf8"),
        /the changed files are unreadable/,
      );
    } finally {
      await api.close();
      cleanup(dir);
    }
  });

  it("an HTTP error, a missing token and a refused connection are misses with exit 0 and no secret in the output", async () => {
    const { dir, tree, base } = await repoWith({ "docs/a.md": "a\n" });
    const world = worldOf({
      commits: { [MERGE_SHA]: commitOf(MERGE_SHA, tree, parentsOf(base, HEAD)) },
      annotations: { [JOB_ID]: annotationsOf(evidence({ tree })) },
    });
    const bad = await serve(world, 500);
    try {
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: bad.root }),
      );
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stderr, /HTTP 500/);
      assert.ok(!r.stderr.includes("ghs_") && !r.stdout.includes("ghs_"));
      assert.equal(
        fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
        "reuse=false\nreuse-run-id=\n",
      );
    } finally {
      await bad.close();
    }
    const good = await serve(world);
    try {
      fs.rmSync(path.join(dir, "out.txt"), { force: true });
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: good.root, GITHUB_TOKEN: "" }),
      );
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stderr, /GITHUB_TOKEN is not set/);
      assert.deepEqual(good.seen, [], "no request without a token");
      assert.equal(
        fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
        "reuse=false\nreuse-run-id=\n",
      );
    } finally {
      await good.close();
    }
    fs.rmSync(path.join(dir, "out.txt"), { force: true });
    const refused = await exec(
      NODE[0] as string,
      NODE.slice(1),
      dir,
      scriptEnv(dir, { GITHUB_API_URL: "http://127.0.0.1:1" }),
    );
    assert.equal(refused.code, 0, refused.stderr);
    assert.equal(
      fs.readFileSync(path.join(dir, "out.txt"), "utf8"),
      "reuse=false\nreuse-run-id=\n",
    );
    cleanup(dir);
  });

  it("defaultDeps reads the tree and the changed files of the repository it runs in", async () => {
    const { dir, tree } = await repoWith({ "docs/a.md": "a\n", "specs/0002-y.md": "s\n" });
    try {
      const probe = `
        import { defaultDeps } from ${JSON.stringify(SCRIPT)};
        const d = defaultDeps({});
        console.log(JSON.stringify({ tree: d.readTree(), changed: d.readChanged() }));`;
      const r = await exec(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", probe],
        dir,
        cleanEnv({}),
      );
      assert.equal(r.code, 0, r.stderr);
      const got = JSON.parse(r.stdout) as { tree: string; changed: string[] };
      assert.equal(got.tree, tree);
      assert.deepEqual([...got.changed].sort(), ["docs/a.md", "specs/0002-y.md"]);
    } finally {
      cleanup(dir);
    }
    assert.equal(typeof defaultDeps({}).fetchJson, "function");
  });

  it("real git: defaultDeps reads HEAD^1 as the base commit, and throws when HEAD has no parent", async () => {
    const { dir, base } = await repoWith({ "docs/a.md": "a\n" });
    const probe = `
      import { defaultDeps } from ${JSON.stringify(SCRIPT)};
      let base = null;
      try { base = defaultDeps({}).readBase(); } catch {}
      console.log(JSON.stringify({ base }));`;
    const read = async (): Promise<unknown> => {
      const r = await exec(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", probe],
        dir,
        cleanEnv({}),
      );
      assert.equal(r.code, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    try {
      assert.deepEqual(await read(), { base });
      await gitIn(dir)("checkout", "-q", base);
      assert.deepEqual(await read(), { base: null }, "the root commit has no first parent");
    } finally {
      cleanup(dir);
    }
  });

  it("real git: the base gained part of the same change, so the merged tree is identical and the draft result is not reused", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-draft-reuse-"));
    const git = gitIn(dir);
    const out = async (...args: string[]): Promise<string> => (await git(...args)).stdout.trim();
    const write = (rel: string, text: string): void => fs.writeFileSync(path.join(dir, rel), text);
    const commit = async (message: string): Promise<void> => {
      await git("add", "-A");
      await git("commit", "-q", "-m", message);
    };
    /** The merge ref of the pull request: detached at `base`, the head merged in. */
    const mergeOnto = async (base: string): Promise<string> => {
      await git("checkout", "-q", "--detach", base);
      await git("merge", "-q", "--no-ff", "-m", "merge", "feature");
      return out("rev-parse", "HEAD");
    };
    await git("init", "-q", "-b", "main");
    write("version.txt", "1\n");
    write("code.txt", "old\n");
    await commit("base");
    const draftBase = await out("rev-parse", "HEAD");
    // The pull request bumps the version and changes the code.
    await git("checkout", "-q", "-b", "feature");
    write("version.txt", "2\n");
    write("code.txt", "new\n");
    await commit("change");
    const head = await out("rev-parse", "HEAD");
    const draftMerge = await mergeOnto(draftBase);
    const tree = await out("rev-parse", "HEAD^{tree}");
    // Between the draft run and the ready run, main gains the same version bump.
    await git("checkout", "-q", "main");
    write("version.txt", "2\n");
    await commit("the same bump");
    const readyBase = await out("rev-parse", "HEAD");

    const world = worldOf({
      listing: listing(
        runOf(DRAFT_ID, { head_sha: head, referenced_workflows: refsOf(draftMerge) }),
      ),
      commits: { [draftMerge]: commitOf(draftMerge, tree, parentsOf(draftBase, head)) },
      annotations: { [JOB_ID]: annotationsOf(evidence({ head, tree })) },
    });
    const api = await serve(world);
    const lookupRun = async (): Promise<string> => {
      fs.rmSync(path.join(dir, "out.txt"), { force: true });
      api.seen.length = 0;
      const r = await exec(
        NODE[0] as string,
        NODE.slice(1),
        dir,
        scriptEnv(dir, { GITHUB_API_URL: api.root, HEAD_SHA: head }),
      );
      assert.equal(r.code, 0, r.stderr);
      return fs.readFileSync(path.join(dir, "out.txt"), "utf8");
    };
    try {
      // The control: on the base of the draft run, the same answers are reused.
      await git("checkout", "-q", "--detach", draftMerge);
      assert.equal(await lookupRun(), `reuse=true\nreuse-run-id=${DRAFT_ID}\n`);

      const readyMerge = await mergeOnto(readyBase);
      // The premise of the case: the same head and the same merged tree, on another base commit.
      assert.notEqual(readyMerge, draftMerge);
      assert.equal(await out("rev-parse", "HEAD^{tree}"), tree);
      assert.equal(await out("rev-parse", "HEAD^1"), readyBase);
      assert.notEqual(readyBase, draftBase);
      assert.equal(await out("rev-parse", "HEAD^2"), head);

      assert.equal(await lookupRun(), "reuse=false\nreuse-run-id=\n");
      assert.equal(
        api.seen.length,
        2,
        "the listing and the commit: the candidate is dropped there",
      );
    } finally {
      await api.close();
      cleanup(dir);
    }
  });
});

it("runs through a symbolic link to the repository (#2642)", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "entry-link-"));
  const link = path.join(tmp, "repo");
  let made = false;
  try {
    try {
      fs.symlinkSync(path.resolve(import.meta.dirname, "..", ".."), link, "junction");
      made = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EPERM")
        return t.skip("no privilege to create a link");
      throw e;
    }
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(link, "scripts", "ci-draft-reuse.ts"),
      ],
      {
        cwd: tmp,
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"] ?? "",
          ...(process.env["SystemRoot"] !== undefined && { SystemRoot: process.env["SystemRoot"] }),
        },
      },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /reuse=false: this run is tier '', not ready/);
  } finally {
    if (made) {
      if (process.platform === "win32") fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmdirSync(tmp);
  }
});
