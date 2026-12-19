// model-ci-tooling-merge-spec-pr.test.ts — routing of scripts/merge-spec-pr.ts (spec 0262 R14,
// R22; issue #2462): queue base enqueues, other bases delegate, drafts and unreadable state fail
// closed. The stub `gh` of ./model-ci-tooling-merge-spec-pr-harness.ts is the only gh; no network, no remote.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  calls,
  runEntry,
  SKIP,
  viewArgv,
  viewJson,
  withBox,
  writeQueueList,
} from "./model-ci-tooling-merge-spec-pr-harness.ts";

describe("merge-spec-pr routing", { skip: SKIP }, () => {
  it("enqueues a PR whose base is queue-protected", () => {
    withBox({}, (box) => {
      writeQueueList(box, "# bases\nmain\n");
      const r = runEntry(box, [], {
        viewOut: viewJson(box),
        gqlOut:
          '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"position":3,"state":"QUEUED"}}}}',
      });

      assert.equal(r.status, 0, r.err);
      assert.match(
        r.out,
        new RegExp(`Enqueued PR #42 at position 3 \\(QUEUED\\), bound to ${box.head}`),
      );
      const c = calls(box);
      assert.equal(c.length, 2);
      assert.equal(
        c.some((a) => a[1] === "merge"),
        false,
        "no pr merge on the queue route",
      );
    });
  });

  it("delegates a non-queue base to gh pr merge --squash with the args, propagating the status", () => {
    withBox({}, (box) => {
      writeQueueList(box, "main\n");
      const r = runEntry(box, ["42", "--delete-branch"], {
        viewOut: viewJson(box, { baseRefName: "release/1.0" }),
      });

      assert.equal(r.status, 7);
      assert.match(
        r.out,
        /Base release\/1\.0 is not queue-protected\. Delegating to gh pr merge\./,
      );
      assert.deepEqual(calls(box), [
        viewArgv("42"),
        ["pr", "merge", "--squash", "42", "--delete-branch"],
      ]);
    });
  });

  for (const base of ["main", "release/1.0"]) {
    it(`refuses a draft PR on base ${base} naming gh pr ready`, () => {
      withBox({}, (box) => {
        writeQueueList(box, "main\n");
        const r = runEntry(box, [], {
          viewOut: viewJson(box, { isDraft: true, baseRefName: base }),
        });

        assert.equal(r.status, 1);
        assert.match(r.err, /still a draft/);
        assert.match(r.err, /gh pr ready/);
        assert.deepEqual(calls(box), [viewArgv()], "only the view call: no merge, no mutation");
      });
    });
  }

  it("refuses a draft spec with the two ERROR lines before any gh call", () => {
    withBox({ status: "draft" }, (box) => {
      const r = runEntry(box, []);

      assert.equal(r.status, 1);
      assert.equal(
        r.err,
        "ERROR: Spec file specs/0999-x.md has 'status: draft' in its frontmatter.\n" +
          "       A draft spec cannot be merged. Please approve it first.\n",
      );
      calls(box, true);
    });
  });

  it("fails closed when gh pr view fails, prints junk or lacks a field", () => {
    const answers = [
      { viewOut: "", viewStatus: 1 },
      { viewOut: "not json" },
      { viewOut: '{"id":"x","number":1}' },
    ];
    for (const a of answers) {
      withBox({}, (box) => {
        writeQueueList(box, "main\n");
        const r = runEntry(box, [], a);

        assert.equal(r.status, 1, JSON.stringify(a));
        assert.match(r.err, /`gh pr view` (failed|returned no usable)/);
        assert.deepEqual(calls(box), [viewArgv()], "no merge, no mutation");
      });
    }
  });

  it("treats a missing queue list as no queue-protected base", () => {
    withBox({}, (box) => {
      const r = runEntry(box, [], { viewOut: viewJson(box) });

      assert.equal(r.status, 7);
      assert.match(r.out, /Base main is not queue-protected/);
      assert.equal(
        calls(box).some((a) => a[0] === "api"),
        false,
        "no graphql on the release route",
      );
    });
  });

  it("refuses a queue list holding a release/ line", () => {
    withBox({}, (box) => {
      writeQueueList(box, "main\nrelease/1.0\n");
      const r = runEntry(box, [], { viewOut: viewJson(box) });

      assert.equal(r.status, 1);
      assert.match(r.err, /lists the release branch release\/1\.0/);
      assert.deepEqual(calls(box), [viewArgv()]);
    });
  });

  it("skips the spec checks on a non-spec branch and still routes", () => {
    withBox({ branch: "feature/x" }, (box) => {
      const r = runEntry(box, [], { viewOut: viewJson(box, { baseRefName: "release/1.0" }) });

      assert.equal(r.status, 7);
      assert.match(r.out, /Not on a spec\/ branch\. The spec file checks are skipped\./);
      assert.match(r.out, /Delegating to gh pr merge/);
    });
  });

  it("exits 127 when gh is not on PATH", () => {
    withBox({ stub: false }, (box) => {
      const r = runEntry(box, []);

      assert.equal(r.status, 127);
      assert.match(r.err, /merge-spec-pr: gh:/);
      calls(box, true);
    });
  });
});
