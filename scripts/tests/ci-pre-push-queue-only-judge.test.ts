// Tests the skip reasons of `ci:queue-only` (spec 0279 R24d, R24i2; acceptance 1, 5, 8, 22, 31, and the yq part of 32):
// the closed order, the network table, the NOTICE reclassification, the toolset of the image and the host yq cases.
// Probes are injected, so no test depends on a tool installed on the machine that runs it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyOutput,
  containerProbes,
  hostProbes,
  judge,
  NETWORK_SKIPS,
  NO_TASK_REASONS,
  type Mode,
  type Probes,
} from "../lib/ci-pre-push/queue-only-judge.ts";
import { settle } from "../lib/ci-pre-push/queue-only-pool.ts";
import { loadReference, queueSet } from "../lib/ci-pre-push/queue-only-plan.ts";
import { loadTaskfileTree } from "../lib/ci-pre-push/normalize.ts";
import type { CapRecord } from "../lib/ci-parity/state.ts";
import { linuxOnlyNotice } from "./lib/linux-only-notice.ts";
import { makeSandbox, REPO } from "./lib/governance-sandbox.ts";
import {
  fakeTask,
  fullProbes,
  hermeticPath,
  sharedRepo,
  runQ,
  type CapSpec,
} from "./lib/queue-only-fixture.ts";

const SPECS: CapSpec[] = [
  { id: "windows-svc", group: "windows", tools: ["nope"] },
  { id: "no-task", group: "governance", tools: ["nope"] },
  { id: "needs-tesseract", group: "governance", tools: ["tesseract"] },
  { id: "needs-yq", group: "governance", tools: ["yq"] },
  { id: "yq-old", group: "governance", tools: ["yq"], yq: "4.44.3", runtime: ["node@99"] },
  { id: "yq-default", group: "governance", tools: ["yq"], yq: "4.54.1" },
  { id: "node-old", group: "governance", runtime: ["node@22"] },
  { id: "node-24", group: "governance", runtime: ["node@24"] },
  { id: "node-future", group: "governance", runtime: ["node@99"] },
  { id: "py-312", group: "governance", runtime: ["python@3.12"] },
  { id: "py-313", group: "governance", runtime: ["python@3.13"] },
  { id: "mempalace", group: "integration", historyFull: true },
  { id: "needs-history", group: "governance", historyFull: true },
  { id: "plain", group: "governance" },
];

const caps = new Map<string, CapRecord>(
  loadReference(sharedRepo({ caps: SPECS }).top).caps.map((c) => [c.id, c]),
);
const tasks = new Set(SPECS.map((s) => s.id).filter((id) => id !== "no-task"));
const probes = (over: Partial<Probes> = {}): Probes => fullProbes({ tasks, ...over });
const reasonOf = (id: string, p: Probes, mode: Mode = "host"): string | null =>
  judge(caps.get(id) as CapRecord, p, mode)?.reason ?? null;

describe("each skip reason in the closed order (acceptance 1)", () => {
  it("reports windows-only before no-task and missing-tool, a capability matching none runs", () => {
    const p = probes({ hasTool: (t) => t !== "tesseract" && t !== "nope" });
    assert.equal(reasonOf("windows-svc", p), "windows-only");
    assert.equal(reasonOf("no-task", p), "no-task");
    assert.equal(reasonOf("needs-tesseract", p), "missing-tool");
    assert.equal(reasonOf("plain", p), null);
  });

  it("reports a yq that is not the mikefarah yq as missing-tool", () => {
    assert.equal(reasonOf("needs-yq", probes({ mikefarahYq: false })), "missing-tool");
  });

  it("reports tool-version before runtime-version, and only for a non-default requires.yq", () => {
    const p = probes({ hostYqVersion: "4.54.1" });
    assert.equal(reasonOf("yq-old", p), "tool-version");
    assert.equal(reasonOf("yq-default", probes({ hostYqVersion: "4.60.0" })), null);
    assert.match(
      judge(caps.get("yq-old") as CapRecord, p, "host")?.detail ?? "",
      /4\.44\.3.*4\.54\.1/,
    );
  });

  it("reports runtime-version: below the Node floor needs that major, above it needs at least it", () => {
    assert.equal(reasonOf("node-old", probes({ nodeMajor: 26 })), "runtime-version");
    assert.equal(reasonOf("node-old", probes({ nodeMajor: 22 })), null);
    assert.equal(reasonOf("node-24", probes({ nodeMajor: 26 })), null);
    assert.equal(reasonOf("node-future", probes({ nodeMajor: 26 })), "runtime-version");
    assert.equal(reasonOf("py-312", probes({ pythonVersion: "3.12" })), null);
    assert.equal(reasonOf("py-313", probes({ pythonVersion: "3.12" })), "runtime-version");
    assert.equal(reasonOf("py-312", probes({ pythonVersion: "" })), "runtime-version");
  });

  it("reports network from the table, after runtime-version and before shallow-history", () => {
    assert.equal(reasonOf("mempalace", probes({ shallow: true })), "network");
    assert.equal(reasonOf("needs-history", probes({ shallow: true })), "shallow-history");
    assert.equal(reasonOf("needs-history", probes({ shallow: false })), null);
  });

  it("prints every skip with its reason and detail, runs the rest and exits 0", async () => {
    const repo = sharedRepo({ caps: SPECS });
    const r = await runQ(repo.top, [], { probes: probes({ hasTool: (t) => t !== "nope" }) });

    assert.equal(r.code, 0, r.err.join("\n"));
    const skips = r.out.filter((l) => l.startsWith("ci-queue-only: skipped "));
    assert.ok(skips.some((l) => /^ci-queue-only: skipped windows-svc windows-only: \S/.test(l)));
    assert.ok(skips.some((l) => /^ci-queue-only: skipped no-task no-task: \S/.test(l)));
    assert.ok(skips.some((l) => /^ci-queue-only: skipped yq-old tool-version: \S/.test(l)));
    assert.ok(skips.some((l) => /^ci-queue-only: skipped mempalace network: \S/.test(l)));
    assert.ok(!r.ran.includes("windows-svc") && !r.ran.includes("mempalace"));
    assert.ok(r.ran.includes("plain"));
    assert.match(r.out.join("\n"), /to run \d+, skipped \d+/);
  });
});

describe("the network table (acceptance 5)", () => {
  it("lists only capabilities of the real reference, each with a non-empty reason", () => {
    const ids = new Set(loadReference(REPO).caps.map((c) => c.id));
    assert.ok(Object.keys(NETWORK_SKIPS).length > 0);
    for (const [id, why] of Object.entries(NETWORK_SKIPS)) {
      assert.ok(ids.has(id), `${id} is a capability of ci/capabilities`);
      assert.ok(why.trim().length > 0, `${id} has a reason`);
    }
  });
});

describe("the queue members without a task (#2498)", () => {
  const real = loadReference(REPO).caps;
  const ids = new Set(real.map((c) => c.id));
  const tree = loadTaskfileTree(REPO);

  it("records a non-empty reason only for real capabilities that have no task", () => {
    assert.ok(Object.keys(NO_TASK_REASONS).length > 0);
    for (const [id, why] of Object.entries(NO_TASK_REASONS)) {
      assert.ok(ids.has(id), `${id} is a capability of ci/capabilities`);
      assert.ok(why.trim().length > 0, `${id} has a reason`);
      assert.ok(!tree.byName.has(`ci:${id}`), `${id} has a task: drop its entry`);
    }
  });

  it("pins the members without a task to pr-scope, ci-result, push-dedupe and runtime-foundations (#2506)", () => {
    assert.deepEqual(Object.keys(NO_TASK_REASONS).sort(), [
      "ci-result",
      "pr-scope",
      "push-dedupe",
      "runtime-foundations",
    ]);
  });

  it("gives the two members shipped by #2506 their ci task, and no table entry", () => {
    for (const id of ["check-feedback-routing", "test-harness-curate"]) {
      assert.ok(tree.byName.has(`ci:${id}`), `ci:${id} is listed by the Taskfile tree`);
      assert.ok(!Object.hasOwn(NO_TASK_REASONS, id), `${id} is not in NO_TASK_REASONS`);
    }
  });

  it("gives every Linux queue member a ci task or a recorded reason", () => {
    const bare = queueSet(real).filter(
      (id) =>
        !id.startsWith("windows-") &&
        !tree.byName.has(`ci:${id}`) &&
        !Object.hasOwn(NO_TASK_REASONS, id),
    );
    // The grouped jobs `usage-checks`, `repo-checks` and `integration-units` hold member capabilities, not a command.
    const grouped = new Set(["usage-checks", "repo-checks", "integration-units"]);
    assert.deepEqual(
      bare.filter((id) => !grouped.has(id)),
      [],
    );
  });

  it("states the recorded reason in the no-task skip detail", () => {
    const cap = real.find((c) => c.id === "ci-result");
    assert.ok(cap !== undefined);
    const p = { ...fullProbes(), tasks: new Set<string>() };
    const skip = judge(cap, p, "host");
    assert.equal(skip?.reason, "no-task");
    assert.match(skip?.detail ?? "", /by decision.*GitHub Actions run/);
  });
});

describe("the NOTICE reclassification (acceptance 8)", () => {
  const notice = linuxOnlyNotice("golden", ["a", "b"], "darwin") ?? "";

  it("classifies an exit 0 with the NOTICE block as linux-only-suites, host mode only", () => {
    assert.equal(classifyOutput(`start\n${notice}`, "host", 0), "linux-only-suites");
    assert.equal(classifyOutput(`start\n${notice}`, "host", 1), null);
    assert.equal(classifyOutput("all green\n", "host", 0), null);
    assert.equal(classifyOutput(`log: ${notice.replace(/\n/g, " ")}`, "host", 0), null);
  });

  it("classifies the NOTICE of an image run as not-linux, whatever the exit", () => {
    assert.equal(classifyOutput(notice, "linux", 0), "not-linux");
    assert.equal(classifyOutput(notice, "linux", 1), "not-linux");
  });

  it("settles a NOTICE run as skipped, never passed, and a container NOTICE run as failed (acceptance 22)", () => {
    const r = { id: "golden", code: 0, timedOut: false, seconds: 1, logPath: "/x" };
    assert.deepEqual(
      [settle(r, notice, "host").status, settle(r, notice, "host").reason],
      ["skipped", "linux-only-suites"],
    );
    assert.deepEqual(
      [settle(r, notice, "linux").status, settle(r, notice, "linux").reason],
      ["failed", "not-linux"],
    );
  });

  it("reports the run in the summary as skipped and exits 0", async () => {
    const repo = sharedRepo({ caps: [{ id: "golden", group: "governance" }] });
    const r = await runQ(repo.top, [], { runs: { golden: { out: notice } } });
    assert.equal(r.code, 0);
    assert.match(r.out.join("\n"), /skipped golden linux-only-suites: .*--linux/);
    assert.match(r.out.join("\n"), /0 passed, 0 failed, 1 skipped/);
  });

  it("keeps a non-zero exit with the NOTICE a failure", async () => {
    const repo = sharedRepo({ caps: [{ id: "golden", group: "governance" }] });
    const r = await runQ(repo.top, [], { runs: { golden: { out: notice, exit: 3 } } });
    assert.equal(r.code, 1);
    assert.match(r.out.join("\n"), /0 passed, 1 failed, 0 skipped/);
  });
});

describe("the toolset of the image (acceptance 22, 32)", () => {
  const toolset = {
    hasTool: (t: string) => ["tesseract", "jq", "git", "yq", "task"].includes(t),
    nodeMajor: 24,
    pythonVersion: "3.12",
    yqVersions: ["4.44.3", "4.54.1"],
  };
  // The host has none of the tools, an old Node and no python3: only the image can run these.
  const bare = probes({ hasTool: () => false, nodeMajor: 22, pythonVersion: "", shallow: false });
  const image = containerProbes(bare, toolset);

  it("plans a tesseract or python@3.12 capability to run although the host lacks them", () => {
    assert.equal(reasonOf("needs-tesseract", bare), "missing-tool");
    assert.equal(reasonOf("needs-tesseract", image, "linux"), null);
    assert.equal(reasonOf("py-312", bare), "runtime-version");
    assert.equal(reasonOf("py-312", image, "linux"), null);
    assert.equal(reasonOf("node-24", image, "linux"), null);
  });

  it("keeps a node@M capability below the floor a runtime-version skip although the host is at M", () => {
    assert.equal(reasonOf("node-old", probes({ nodeMajor: 22 })), null);
    assert.equal(
      reasonOf("node-old", containerProbes(probes({ nodeMajor: 22 }), toolset), "linux"),
      "runtime-version",
    );
  });

  it("keeps the host-independent reasons and drops network and tool-version", () => {
    const hostSide = probes({ shallow: true });
    const img = containerProbes(hostSide, toolset);
    assert.equal(reasonOf("windows-svc", img, "linux"), "windows-only");
    assert.equal(reasonOf("no-task", img, "linux"), "no-task");
    assert.equal(reasonOf("needs-history", img, "linux"), "shallow-history");
    assert.equal(reasonOf("mempalace", containerProbes(probes(), toolset), "linux"), null);
    assert.equal(
      reasonOf("yq-old", img, "linux"),
      "runtime-version",
      "tool-version does not apply, the node@99 does",
    );
  });

  it("reports a declared yq version absent from the pin file as missing-tool naming it", () => {
    const only = containerProbes(probes(), { ...toolset, yqVersions: ["4.54.1"] });
    const s = judge(caps.get("yq-old") as CapRecord, only, "linux");
    assert.equal(s?.reason, "missing-tool");
    assert.match(s?.detail ?? "", /4\.44\.3/);
    assert.equal(reasonOf("yq-default", only, "linux"), null);
  });
});

describe("the host yq (acceptance 31)", () => {
  const repo = sharedRepo({ caps: SPECS });
  const SPEC_YQ = [{ id: "yq-pinned", group: "governance", tools: ["yq"], yq: "4.44.3" }];

  it("skips a requires.yq 4.44.3 capability on a 4.54.1 host and runs it on a 4.44.3 host", async () => {
    const yqRepo = sharedRepo({
      caps: [...SPEC_YQ, { id: "yq-free", group: "governance", tools: ["yq"] }],
    });
    const on454 = await runQ(yqRepo.top, [], { probes: fullProbes({ hostYqVersion: "4.54.1" }) });
    const on443 = await runQ(yqRepo.top, [], { probes: fullProbes({ hostYqVersion: "4.44.3" }) });

    assert.ok(
      on454.out.some((l) => l.startsWith("ci-queue-only: skipped yq-pinned tool-version: ")),
    );
    assert.deepEqual(on454.ran, ["yq-free"]);
    assert.deepEqual(on443.ran.sort(), ["yq-free", "yq-pinned"]);
  });

  it("runs a capability declaring no requires.yq with a host yq of another version, and prints the yq lines", async () => {
    const r = await runQ(repo.top, [], { probes: probes({ hostYqVersion: "4.60.0" }) });
    assert.ok(r.ran.includes("needs-yq"));
    assert.ok(r.ran.includes("yq-default"));
    assert.ok(r.out.includes("ci-queue-only: yq: host 4.60.0, default pin 4.54.1"));
    assert.ok(
      r.out.some((l) => /^ci-queue-only: yq: the host yq differs from the default pin/.test(l)),
    );
  });

  it("prints no differing notice when the host yq is the default pin", async () => {
    const r = await runQ(repo.top, ["--list"], { probes: probes({ hostYqVersion: "4.54.1" }) });
    assert.ok(r.out.includes("ci-queue-only: yq: host 4.54.1, default pin 4.54.1"));
    assert.equal(r.out.filter((l) => l.includes("differs from the default pin")).length, 0);
  });
});

describe("hostProbes on a hermetic PATH", () => {
  it("lists the ci: tasks of task --list-all --json and sees no tool outside the PATH", () => {
    const fake = fakeTask(["ci:a", "ci:b", "other"]);
    const p = hostProbes(makeSandbox("queue-only-top-"), { PATH: hermeticPath(fake) });
    assert.deepEqual([...p.tasks].sort(), ["a", "b"]);
    assert.equal(p.hasTool("yq"), false);
    assert.equal(p.hasTool("task"), true);
    assert.equal(p.mikefarahYq, false);
    assert.equal(p.hostYqVersion, "");
  });

  it("fails closed naming the fix when task is not on the PATH", () => {
    const top = makeSandbox("queue-only-top-");
    assert.throws(() => hostProbes(top, { PATH: top }), /task is not on PATH: install Task/);
  });
});
