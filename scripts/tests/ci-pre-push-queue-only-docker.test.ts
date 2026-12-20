// Tests the Docker side of `ci:queue-only --linux` (spec 0279 R24(i), acceptance 17, 19 to 24, 29, 30 and the
// container side of 22, 31 and 32). `queueOnlyMain` runs in this process over a mkdtemp fixture repository with a fake
// `docker` executable alone on PATH (scripts/tests/lib/queue-only-fake-docker.ts): no real Docker, no network, and a
// fake `task` that records any host capability process, which must never start.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { WORK_DIR } from "../lib/ci-pre-push/queue-only-docker.ts";
import { dockerfileText, imageTag, readPins } from "../lib/ci-pre-push/queue-only-image.ts";
import {
  CAP_IDS,
  capOf,
  execOf,
  fakeDocker,
  makeQueueRepo,
  runLinux,
  type Call,
  type FakeDocker,
  type LinuxRun,
  type QueueRepo,
  type Scenario,
} from "./lib/queue-only-fake-docker.ts";
import { execs, gitCmds, hasCmd, indexOf, interrupted, subs } from "./lib/queue-only-docker-rig.ts";

const NOTICE = "NOTICE: task ci:cap-notice checked no golden on darwin: Linux only.\n";
const MIXED: Scenario = {
  exec: { "cap-fail": { code: 1, out: "boom\n" }, "cap-notice": { out: NOTICE } },
};

let root = "";
let repo: QueueRepo;
let n = 0;

/** A fake docker of its own directory under the fixture root. */
const fake = (scenario: Scenario, withDocker = true): FakeDocker =>
  fakeDocker(fs.mkdtempSync(path.join(root, `fd${(n += 1)}-`)), scenario, { withDocker });

interface Case {
  fd: FakeDocker;
  run: LinuxRun;
}
const cases: Record<string, Case> = {};

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "queue-only-docker-"));
  fs.mkdirSync(path.join(root, "repo"));
  repo = makeQueueRepo(path.join(root, "repo"));
  const start = async (
    name: string,
    scenario: Scenario,
    args: string[] = [],
    env: NodeJS.ProcessEnv = {},
    withDocker = true,
  ): Promise<void> => {
    const fd = fake(scenario, withDocker);
    cases[name] = { fd, run: await runLinux(repo, fd, args, env) };
  };
  await Promise.all([
    // the target is not an ancestor, the image is absent, one capability fails and one prints the NOTICE
    start("merge", MIXED, ["--timeout", "77"], {
      GIT_DIR: "/nonexistent",
      CREWRIG_PR_DRAFT: "true",
    }),
    start("ancestor", { imagePresent: true }, [], { CREWRIG_PRE_PUSH_BASE: "base" }),
    start("list", { imagePresent: false }, ["--list"]),
    start("conflict", {
      git: { merge: { code: 1, out: "CONFLICT" } },
      conflictFiles: ["a.md", "b.md"],
    }),
    start("nodocker", {}, [], {}, false),
    start("info", { infoExit: 1 }),
    start("build", { buildExit: 1 }),
    start("start", { runExit: 125 }),
    (async () => {
      const fd = fake({ exec: { "cap-plain": { hang: true } } });
      const code = await interrupted(fd, repo.dir);
      cases["sigint"] = { fd, run: { code: code ?? -1, out: [], err: [], hostRuns: [] } };
    })(),
  ]);
});

after(() => fs.rmSync(root, { recursive: true, force: true }));

const c = (name: string): Case => cases[name] as Case;
const tagOf = (): string => {
  const pins = readPins(repo.dir);
  return imageTag(dockerfileText(pins.task, pins.yq));
};

describe("image build and platform (acceptance 17, 19)", () => {
  it("builds only when image inspect misses, with the Dockerfile on stdin and the tag it inspected", () => {
    const calls = c("merge").fd.calls();
    const build = calls.filter((x) => x.argv[0] === "build");

    assert.equal(build.length, 1);
    assert.ok(
      indexOf(calls, (x) => x.argv[0] === "image") < indexOf(calls, (x) => x.argv[0] === "build"),
    );
    assert.deepEqual(calls[1]?.argv, ["image", "inspect", tagOf()]);
    assert.equal(build[0]?.stdin, dockerfileText(readPins(repo.dir).task, readPins(repo.dir).yq));
    assert.ok(c("merge").run.out.includes(`ci-queue-only: image: ${tagOf()} built in 0s`));
  });

  it("reuses a present tag with no build", () => {
    const calls = c("ancestor").fd.calls();

    assert.ok(!subs(calls).includes("build"));
    assert.ok(c("ancestor").run.out.some((l) => l.endsWith(`image: ${tagOf()} present, reused`)));
  });

  it("passes --platform linux/amd64 to build and run, and DOCKER_DEFAULT_PLATFORM to every call", () => {
    const calls = c("merge").fd.calls();
    const platformOf = (a: string[]): string | undefined => a[a.indexOf("--platform") + 1];

    assert.equal(platformOf(calls.find((x) => x.argv[0] === "build")?.argv ?? []), "linux/amd64");
    assert.equal(platformOf(calls.find((x) => x.argv[0] === "run")?.argv ?? []), "linux/amd64");
    assert.ok(calls.length > 8);
    for (const call of calls)
      assert.equal(call.env["DOCKER_DEFAULT_PLATFORM"], "linux/amd64", call.argv.join(" "));
  });
});

describe("one container per run, removed on every path (acceptance 20)", () => {
  it("records one run -d --init and one exec per runnable capability, then rm -f after a failed capability", () => {
    const { fd, run } = c("merge");
    const calls = fd.calls();
    const runs = calls.filter((x) => x.argv[0] === "run");
    const ran = execs(calls).map((x) => capOf(x));

    assert.equal(run.code, 1);
    assert.equal(runs.length, 1);
    assert.deepEqual(runs[0]?.argv.slice(0, 3), ["run", "-d", "--init"]);
    assert.deepEqual([...ran].sort(), CAP_IDS.filter((id) => id !== "cap-yq-absent").sort());
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
    assert.equal(calls[calls.length - 1]?.argv[2], execOf(execs(calls)[0] as Call)?.name);
    assert.equal(subs(calls).filter((s) => s === "rm").length, 1);
  });

  it("removes the container after success", () => {
    const calls = c("ancestor").fd.calls();

    assert.equal(c("ancestor").run.code, 0);
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
  });

  it("removes the container after SIGINT and exits 1", () => {
    const calls = c("sigint").fd.calls();

    assert.equal(c("sigint").run.code, 1);
    assert.ok(c("sigint").fd.hangStarted());
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
  });
});

describe("fail closed with no fallback to the host (acceptance 21)", () => {
  const closed: [string, string[], string[]][] = [
    ["nodocker", ["docker is not on PATH", "install Docker"], []],
    ["info", ["Docker daemon is unreachable", "start Docker"], ["info"]],
    ["build", ["image build failed", "check the network"], ["info", "image", "build"]],
    [
      "start",
      ["container did not start", "docker image inspect"],
      ["info", "image", "build", "run"],
    ],
  ];
  for (const [name, words, expected] of closed)
    it(`${name}: exit 1 naming the cause and the fix, no capability run on the host`, () => {
      const { fd, run } = c(name);

      assert.equal(run.code, 1);
      for (const w of words)
        assert.ok(run.err.join("\n").includes(w), `${w} in ${run.err.join("|")}`);
      assert.ok(run.err.every((l) => l.startsWith("ci-queue-only: ")));
      assert.deepEqual(subs(fd.calls()).slice(0, expected.length), expected);
      assert.deepEqual(execs(fd.calls()), []);
      assert.deepEqual(run.hostRuns, []);
      assert.deepEqual(fd.hostTasks(), []);
    });
});

describe("--list --linux (acceptance 23)", () => {
  it("starts no container, builds no image and names the mode with the image tag", () => {
    const { fd, run } = c("list");

    assert.equal(run.code, 0);
    assert.deepEqual(fd.calls(), []);
    assert.ok(run.out.includes(`ci-queue-only: mode: linux-container ${tagOf()}`));
    assert.deepEqual(run.hostRuns, []);
  });
});

describe("the environment of every exec (acceptance 24)", () => {
  it("carries BASE_REF, PIP_BREAK_SYSTEM_PACKAGES and PWD, no CREWRIG_PR_DRAFT and no GIT_*, and --timeout", () => {
    const list = execs(c("merge").fd.calls());

    assert.equal(list.length, 5);
    for (const call of list) {
      const e = execOf(call);
      assert.equal(e?.env["BASE_REF"], repo.mergeBase);
      assert.equal(e?.env["PIP_BREAK_SYSTEM_PACKAGES"], "1");
      assert.equal(e?.env["PWD"], WORK_DIR);
      assert.equal(e?.cwd, WORK_DIR);
      assert.deepEqual(e?.cmd.slice(0, 3), ["timeout", "--kill-after=10", "77"]);
      assert.ok(
        Object.keys(e?.env ?? {}).every((k) => k !== "CREWRIG_PR_DRAFT" && !k.startsWith("GIT_")),
      );
      // the parent exported GIT_DIR: the docker client process never sees it
      assert.deepEqual(
        Object.keys(call.env).filter((k) => k.startsWith("GIT_")),
        [],
      );
    }
  });
});

describe("the tree of a run (acceptance 29, 30)", () => {
  it("checks out the target, merges HEAD, then npm ci, before the first capability exec", () => {
    const { fd, run } = c("merge");
    const calls = fd.calls();
    const at = (...w: string[]): number => indexOf(calls, (x) => hasCmd(x, ...w));
    const checkout = at("checkout", repo.targetSha);
    const merge = at("merge", repo.headSha);

    assert.deepEqual(gitCmds(calls).slice(0, 3), [
      `git clone --no-checkout /src.git ${WORK_DIR}`,
      `git checkout --detach ${repo.targetSha}`,
      `git merge --no-edit ${repo.headSha}`,
    ]);
    assert.ok(checkout > 0 && merge > checkout);
    assert.ok(at("npm", "ci") > merge);
    assert.ok(indexOf(calls, (x) => capOf(x) !== null) > at("npm", "ci"));
    assert.ok(
      run.out.includes(
        `ci-queue-only: tree: merge of ${repo.headSha.slice(0, 12)} into ${repo.targetSha.slice(0, 12)}`,
      ),
    );
  });

  it("runs HEAD alone, with no merge recorded, when the target is an ancestor", () => {
    const { fd, run } = c("ancestor");
    const calls = fd.calls();

    assert.deepEqual(gitCmds(calls).slice(1), [`git checkout --detach ${repo.headSha}`]);
    assert.ok(!calls.some((x) => hasCmd(x, "merge")));
    assert.ok(
      run.out.includes(`ci-queue-only: tree: ${repo.headSha.slice(0, 12)} (target is an ancestor)`),
    );
  });

  it("exits 1 on a merge conflict naming the files and the fix, with no capability, no host task, and rm -f", () => {
    const { fd, run } = c("conflict");
    const calls = fd.calls();
    const message = run.err.join("\n");

    assert.equal(run.code, 1);
    assert.ok(message.includes("conflicts in a.md, b.md"));
    assert.ok(message.includes("rebase the branch onto the base"));
    assert.deepEqual(execs(calls), []);
    assert.ok(!calls.some((x) => hasCmd(x, "npm")));
    assert.deepEqual(run.hostRuns, []);
    assert.deepEqual(fd.hostTasks(), []);
    assert.deepEqual(calls[calls.length - 1]?.argv.slice(0, 2), ["rm", "-f"]);
  });
});

describe("the yq of a capability and the NOTICE in the container (acceptance 22, 31, 32)", () => {
  const pathOf = (id: string): string =>
    execOf(execs(c("merge").fd.calls()).find((x) => capOf(x) === id) as Call)?.env["PATH"] ?? "";

  it("puts the declared yq first on PATH, else the default pin", () => {
    assert.ok(pathOf("cap-yq443").startsWith("/opt/yq/4.44.3:"));
    assert.ok(pathOf("cap-plain").startsWith("/opt/yq/4.54.1:"));
  });

  it("skips a declared yq absent from the pin file as missing-tool naming it, and execs nothing for it", () => {
    const { fd, run } = c("merge");

    assert.ok(
      run.out.some((l) => l.includes("skipped cap-yq-absent missing-tool") && l.includes("4.99.0")),
    );
    assert.ok(!execs(fd.calls()).some((x) => capOf(x) === "cap-yq-absent"));
  });

  it("plans a capability that needs tesseract although the host has none", () => {
    assert.ok(execs(c("merge").fd.calls()).some((x) => capOf(x) === "cap-ocr"));
  });

  it("fails a capability whose output carries the NOTICE block with the reason not-linux", () => {
    const text = c("merge").run.out.join("\n");

    assert.ok(text.includes("cap-notice failed (not-linux)"));
    assert.ok(
      text.includes("failed: cap-notice, cap-fail") ||
        text.includes("failed: cap-fail, cap-notice"),
    );
    assert.ok(!text.includes("linux-only-suites"));
  });
});
