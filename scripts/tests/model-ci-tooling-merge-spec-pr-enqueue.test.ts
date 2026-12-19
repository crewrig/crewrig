// model-ci-tooling-merge-spec-pr-enqueue.test.ts — the queue route of scripts/merge-spec-pr.ts
// (spec 0262 R14, R22; issue #2462): head binding, accepted arguments and GraphQL failures. The
// stub `gh` of ./model-ci-tooling-merge-spec-pr-harness.ts is the only gh; no network, no remote.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  calls,
  MUTATION,
  runEntry,
  SKIP,
  viewArgv,
  viewJson,
  withBox,
  writeQueueList,
} from "./model-ci-tooling-merge-spec-pr-harness.ts";
import type { Box } from "./model-ci-tooling-merge-spec-pr-harness.ts";

const OK = '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"position":1,"state":"QUEUED"}}}}';
const SHA = "b".repeat(40);

/** A box on a spec/ branch whose queue list holds `main`. */
function queueBox<T>(body: (box: Box) => T, branch = "spec/0999-x"): T {
  return withBox({ branch }, (box) => {
    writeQueueList(box, "main\n");
    return body(box);
  });
}

describe("merge-spec-pr queue route", { skip: SKIP }, () => {
  const forms: [string, string[], string[]][] = [
    ["--x y", ["--match-head-commit", SHA], []],
    ["--x=y", [`--match-head-commit=${SHA}`], []],
    ["PR number first", ["42", "--match-head-commit", SHA], ["42"]],
    [
      "-R owner/repo 42",
      ["-R", "owner/repo", "42", `--match-head-commit=${SHA}`],
      ["42", "--repo", "owner/repo"],
    ],
  ];
  for (const [name, args, view] of forms) {
    it(`binds --match-head-commit (${name}) to oid=`, () => {
      queueBox((box) => {
        const r = runEntry(box, args, { viewOut: viewJson(box), gqlOut: OK });

        assert.equal(r.status, 0, r.err);
        assert.deepEqual(calls(box), [
          viewArgv(...view),
          ["api", "graphql", "-f", `query=${MUTATION}`, "-f", "id=PR_node42", "-f", `oid=${SHA}`],
        ]);
        assert.match(r.out, new RegExp(`bound to ${SHA}`));
      });
    });
  }

  it("binds to the head read from the PR and prints the notice when no flag is given", () => {
    queueBox((box) => {
      const r = runEntry(box, [], { viewOut: viewJson(box), gqlOut: OK });

      assert.equal(r.status, 0, r.err);
      assert.match(
        r.out,
        /No --match-head-commit given: binding to the head read from the pull request/,
      );
      assert.deepEqual(calls(box)[1], [
        "api",
        "graphql",
        "-f",
        `query=${MUTATION}`,
        "-f",
        "id=PR_node42",
        "-f",
        `oid=${box.head}`,
      ]);
    });
  });

  it("refuses a local HEAD different from the PR head on a spec/ branch", () => {
    queueBox((box) => {
      const r = runEntry(box, [], { viewOut: viewJson(box, { headRefOid: SHA }), gqlOut: OK });

      assert.equal(r.status, 1);
      assert.match(r.err, /local HEAD .* is not the pull request head/);
      assert.deepEqual(calls(box), [viewArgv()], "no mutation");
    });
  });

  it("surfaces the GraphQL error message when the head moved, with no pr merge fallback", () => {
    queueBox((box) => {
      const r = runEntry(box, ["--match-head-commit", SHA], {
        viewOut: viewJson(box),
        gqlOut: '{"errors":[{"message":"Head branch was modified"}]}',
        gqlStatus: 1,
      });

      assert.equal(r.status, 1);
      assert.match(r.err, /merge queue refused the enqueue: Head branch was modified/);
      const c = calls(box);
      assert.equal(c.length, 2);
      assert.equal(
        c.some((a) => a[1] === "merge"),
        false,
      );
    });
  });

  it("fails on a stderr-only GraphQL error and on a null mergeQueueEntry", () => {
    queueBox((box) => {
      const r = runEntry(box, [], { viewOut: viewJson(box), gqlErr: "boom", gqlStatus: 1 });

      assert.equal(r.status, 1);
      assert.match(r.err, /merge queue refused the enqueue: boom/);
    });
    queueBox((box) => {
      const r = runEntry(box, [], {
        viewOut: viewJson(box),
        gqlOut: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":null}}}',
      });

      assert.equal(r.status, 1);
      assert.match(r.err, /returned no queue entry for PR #42/);
      assert.doesNotMatch(r.out, /Enqueued/);
    });
  });

  for (const extra of [["--admin"], ["--auto"], ["-d"], ["--squash"], ["42", "43"]]) {
    it(`refuses ${extra.join(" ")} on the queue route after the view`, () => {
      queueBox((box) => {
        const r = runEntry(box, extra, { viewOut: viewJson(box), gqlOut: OK });

        assert.equal(r.status, 1);
        assert.match(r.err, /is not accepted on a queue-protected base \(main\)/);
        assert.deepEqual(calls(box), [
          viewArgv(...extra.filter((a) => !a.startsWith("-")).slice(0, 1)),
        ]);
      });
    });
  }

  it("refuses a malformed --match-head-commit", () => {
    queueBox((box) => {
      const r = runEntry(box, ["--match-head-commit", "abc123"], {
        viewOut: viewJson(box),
        gqlOut: OK,
      });

      assert.equal(r.status, 1);
      assert.match(r.err, /must be a 40-character commit SHA, got abc123/);
      assert.equal(calls(box).length, 1, "no mutation");
    });
  });
});
