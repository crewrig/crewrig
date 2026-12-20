// Tests the plan of `ci:queue-only` (spec 0279 R24b, R24c, R24e; acceptance 4, 6): the queue set, the diff adapter, the
// pull request selection against the real ci-paths-gate, the unresolved base, the job map and the longest-first order.
// Every repository is a mkdtemp fixture; nothing is fetched and no capability runs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { git } from "./lib/governance-git-fixture.ts";
import { REPO } from "./lib/governance-sandbox.ts";
import { hostJobNames, orderLongestFirst } from "../lib/ci-pre-push/queue-only-order.ts";
import {
  diffAdapter,
  loadReference,
  planQueueOnly,
  queueSet,
  resolveBase,
} from "../lib/ci-pre-push/queue-only-plan.ts";
import { makeRepo, runQ, sharedRepo, type CapSpec } from "./lib/queue-only-fixture.ts";

const CAPS: CapSpec[] = [
  { id: "docs-check", group: "governance", paths: ["docs/**"] },
  { id: "src-check", group: "governance", paths: ["src/**"] },
  { id: "slow", group: "modules", paths: ["src/**"] },
  { id: "pr-only", group: "modules", push: false },
  { id: "standalone-push", paths: ["src/**"] },
  { id: "windows-svc", group: "windows", paths: ["src/**"] },
];

describe("the queue set (R24b)", () => {
  it("keeps the grouped capabilities with a push trigger, windows included, and drops the others", () => {
    const repo = sharedRepo({ caps: CAPS });
    const ids = queueSet(loadReference(repo.top).caps);
    assert.deepEqual(ids.sort(), ["docs-check", "slow", "src-check", "windows-svc"]);
  });
});

describe("the diff adapter (R24c)", () => {
  it("answers git diff --name-only HEAD^1 HEAD with the files and throws on any other call", async () => {
    const git1 = diffAdapter(["a.md", "b/c.ts"]);
    assert.equal(await git1(["diff", "--name-only", "HEAD^1", "HEAD"]), "a.md\nb/c.ts");
    await assert.rejects(git1(["diff", "--name-only", "HEAD~1", "HEAD"]), /adapter answers/);
    await assert.rejects(git1(["log"]), /adapter answers/);
  });
});

describe("planQueueOnly (R24c)", () => {
  it("splits the members into the pull request selection and the queue-only set", async () => {
    const repo = sharedRepo({ caps: CAPS });
    const ref = loadReference(repo.top);

    const plan = await planQueueOnly(ref.text, ["src/x.ts"]);

    assert.deepEqual(plan.prSelected.sort(), ["slow", "src-check", "windows-svc"]);
    assert.deepEqual(plan.queueOnly, ["docs-check"]);
    assert.equal(plan.members.length, 4);
  });

  it("reports an empty queue-only set when the changeset selects every member", async () => {
    const repo = sharedRepo({ caps: [{ id: "only", group: "governance", paths: ["src/**"] }] });
    const plan = await planQueueOnly(loadReference(repo.top).text, ["src/a.ts"]);
    assert.deepEqual(plan.queueOnly, []);
  });
});

describe("resolveBase (R24c, acceptance 4)", () => {
  it("resolves the merge-base, the committed changes and the ancestry of the target", () => {
    const repo = sharedRepo({ caps: CAPS, branchFiles: { "docs/a.md": "x\n" } });
    const base = resolveBase(repo.top, {});
    assert.equal(base.target, "origin/main");
    assert.equal(base.mergeBase, repo.sha("origin/main"));
    assert.equal(base.headSha, repo.sha("HEAD"));
    assert.deepEqual(base.files, ["docs/a.md"]);
    assert.equal(base.ancestor, true);
  });

  it("reports a rename by its new path only, as the pull request run's git diff --name-only does", () => {
    const repo = makeRepo({
      caps: CAPS,
      baseFiles: { "notes.md": "a long enough line to be recognised as a rename\n".repeat(5) },
      branchFiles: { "other.md": "x\n" },
    });
    fs.mkdirSync(path.join(repo.top, "docs"), { recursive: true });
    git(repo.top, ["mv", "notes.md", "docs/notes.md"]);
    git(repo.top, ["commit", "-q", "-m", "rename"]);

    const base = resolveBase(repo.top, {});

    assert.ok(base.files.includes("docs/notes.md"));
    assert.ok(!base.files.includes("notes.md"), "the old path of a rename is not a changed file");
  });

  it("is not an ancestor once the target advanced, and CREWRIG_PRE_PUSH_BASE names another target", () => {
    const repo = makeRepo({ caps: CAPS });
    git(repo.top, ["checkout", "-q", "main"]);
    fs.writeFileSync(path.join(repo.top, "later.md"), "later\n");
    git(repo.top, ["add", "-A"]);
    git(repo.top, ["commit", "-q", "-m", "main advanced"]);
    git(repo.top, ["fetch", "-q", "origin"]);
    git(repo.top, ["checkout", "-q", "feature"]);

    const base = resolveBase(repo.top, {});
    const named = resolveBase(repo.top, { CREWRIG_PRE_PUSH_BASE: "main" });

    assert.equal(base.ancestor, false);
    assert.deepEqual(base.files, ["README.md"], "the target's own commit is not part of the diff");
    assert.equal(named.target, "main");
  });

  it("(4) an unresolved target exits 1 naming the cause and the fix, with and without --list, and runs nothing", async () => {
    const repo = sharedRepo({ caps: CAPS, noOrigin: true });
    for (const argv of [[], ["--list"]]) {
      const r = await runQ(repo.top, argv);

      assert.equal(r.code, 1);
      assert.match(
        r.err.join("\n"),
        /ci-queue-only: the target ref 'origin\/main' does not resolve locally/,
      );
      assert.match(r.err.join("\n"), /git fetch origin main/);
      assert.deepEqual(r.ran, []);
      assert.equal(r.probesCalled, false);
      assert.deepEqual(r.out, []);
    }
  });

  it("(4) a CREWRIG_PRE_PUSH_BASE that does not resolve fails the same way", async () => {
    const repo = sharedRepo({ caps: CAPS });
    const r = await runQ(repo.top, ["--list"], { env: { CREWRIG_PRE_PUSH_BASE: "no-such-ref" } });
    assert.equal(r.code, 1);
    assert.match(r.err.join("\n"), /'no-such-ref' does not resolve locally/);
  });

  it("fails closed, naming the fix, when ci/ci-durations.json is malformed", async () => {
    const repo = sharedRepo({ caps: CAPS, baseFiles: { "ci/ci-durations.json": "{" } });
    const r = await runQ(repo.top, ["--list"]);
    assert.equal(r.code, 1);
    assert.match(r.err.join("\n"), /ci-durations\.json is malformed.*fix: restore it/);
  });
});

describe("equivalence with ci-paths-gate --all (acceptance 6)", () => {
  it("(6) members selected + queue-only + non-members equal the capabilities of the gate's pull_request plan", async () => {
    const refDir = path.join(REPO, "ci", "capabilities");
    const baseFiles = Object.fromEntries(
      fs
        .readdirSync(refDir)
        .map((n) => [`ci/capabilities/${n}`, fs.readFileSync(path.join(refDir, n), "utf8")]),
    );
    const repo = sharedRepo({
      caps: [],
      baseFiles,
      merge: true,
      branchFiles: { "docs/merge-queue.md": "x\n", "scripts/lib/ci-pre-push/queue-only.ts": "x\n" },
    });
    const gate = spawnSync(
      process.execPath,
      [
        path.join(REPO, "scripts", "ci-paths-gate.ts"),
        "--all",
        "--json",
        "--event",
        "pull_request",
      ],
      {
        cwd: repo.top,
        encoding: "utf8",
        env: { ...process.env, REPO_DIR: REPO, TEST_SELECT_TIMEOUT_MS: "1", GITHUB_OUTPUT: "" },
      },
    );
    assert.equal(gate.status, 0, gate.stderr);
    const decisions = (JSON.parse(gate.stdout) as { decisions: Record<string, boolean> }).decisions;
    const ref = loadReference(repo.top);
    const base = resolveBase(repo.top, {});

    const plan = await planQueueOnly(ref.text, base.files);

    const all = ref.caps.map((c) => c.id);
    const nonMembers = all.filter((id) => !plan.members.includes(id));
    assert.deepEqual([...Object.keys(decisions)].sort(), [...all].sort());
    assert.deepEqual(
      [...plan.prSelected, ...plan.queueOnly, ...nonMembers].sort(),
      Object.keys(decisions).sort(),
    );
    assert.deepEqual(
      plan.prSelected.sort(),
      plan.members.filter((id) => decisions[id] === true).sort(),
    );
    assert.deepEqual(
      plan.queueOnly.sort(),
      plan.members.filter((id) => decisions[id] !== true).sort(),
    );
    assert.ok(plan.queueOnly.length > 0 && plan.prSelected.length > 0, "a non-trivial split");
  });
});

describe("the job map and the longest-first order (R24e)", () => {
  const files: Record<string, string> = {
    ".github/workflows/build.yml": `name: build
jobs:
  ratchet:
    name: ratchet
    runs-on: ubuntu-latest
    steps:
      - uses: ./.github/actions/ci-job
        with:
          id: footprint-ratchet
  governance:
    uses: ./.github/workflows/_ci-governance.yml
`,
    ".github/workflows/_ci-governance.yml": `name: g
on: workflow_call
jobs:
  taskfile-tree:
    runs-on: ubuntu-latest
    steps:
      - run: task ci:taskfile-tree
  repo-checks:
    name: repo checks
    runs-on: ubuntu-latest
    steps:
      - uses: ./.github/actions/ci-job
        with:
          id: lint-specs
`,
  };
  const read = (rel: string): string | null => files[rel] ?? null;

  it("maps a capability to the job named by its key or its ci-job step, prefixed by the caller", () => {
    const m = hostJobNames(read, ["taskfile-tree", "lint-specs", "footprint-ratchet", "unhosted"]);
    assert.deepEqual(m.notices, []);
    assert.equal(m.jobOf.get("taskfile-tree"), "governance / taskfile-tree");
    assert.equal(m.jobOf.get("lint-specs"), "governance / repo checks");
    assert.equal(m.jobOf.get("footprint-ratchet"), "ratchet");
    assert.equal(m.jobOf.has("unhosted"), false);
  });

  it("gives a notice and an empty map when the workflow graph is unreadable", () => {
    const m = hostJobNames(() => null, ["a"]);
    assert.equal(m.jobOf.size, 0);
    assert.match(m.notices.join(), /job graph is unreadable.*id order/);
  });

  it("orders by p90 descending, with unmapped and unrecorded capabilities last in id order", () => {
    const jobOf = new Map([
      ["a", "ja"],
      ["b", "jb"],
      ["c", "jc"],
      ["tie1", "jt"],
      ["tie2", "jt"],
      ["norecord", "jx"],
    ]);
    const jobs = {
      ja: { p50_s: 1, p90_s: 10 },
      jb: { p50_s: 1, p90_s: 300 },
      jc: { p50_s: 1, p90_s: 50 },
      jt: { p50_s: 1, p90_s: 50 },
    } as never;
    const ids = ["z-unmapped", "a", "norecord", "tie2", "b", "c", "tie1"];

    assert.deepEqual(orderLongestFirst(ids, jobOf, jobs), [
      "b",
      "c",
      "tie1",
      "tie2",
      "a",
      "norecord",
      "z-unmapped",
    ]);
  });

  it("runs the capabilities longest first through the real workflow files of a fixture", async () => {
    const specs: CapSpec[] = [
      { id: "quick", group: "governance", paths: ["docs/**"] },
      { id: "long", group: "governance", paths: ["docs/**"] },
      { id: "middle", group: "modules", paths: ["docs/**"] },
    ];
    const repo = sharedRepo({
      caps: specs,
      durations: { "governance / quick": 5, "governance / long": 600, "modules / middle": 60 },
    });
    const r = await runQ(repo.top, ["--jobs", "1"]);
    assert.equal(r.code, 0, r.err.join("\n"));
    assert.deepEqual(r.ran, ["long", "middle", "quick"]);
  });
});
