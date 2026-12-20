// Tests the generated image of `ci:queue-only --linux` (spec 0279 R24(i)2, R24(i)3; acceptance 18, 25, 26, 27, 28, 32):
// the Dockerfile text and its tag for the real pins and for fixture pins, and the justification of every apt package
// against the real CI reference and the real task bodies. Pure functions plus one fake-docker run: no real Docker.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { docOf, readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import type { CapRecord } from "../lib/ci-parity/state.ts";
import {
  TOOLSET,
  ARM64_PINS,
  NODE_PIN,
  dockerfileText,
  nativePlatform,
  imageTag,
  readPins,
  type AptPackage,
} from "../lib/ci-pre-push/queue-only-image.ts";
import { fakeDocker, makeQueueRepo, runLinux } from "./lib/queue-only-fake-docker.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const pins = readPins(REPO);
const text = dockerfileText(pins.task, pins.yq);
const hex = (c: string): string => c.repeat(64);

/** The two stages of a text: the lines from each `FROM`. */
const stages = (t: string): string[][] => {
  const lines = t.split("\n");
  const at = lines.flatMap((l, i) => (l.startsWith("FROM ") ? [i] : []));
  return at.map((from, i) => lines.slice(from, at[i + 1] ?? lines.length));
};
const finalStage = (t: string): string => (stages(t).at(-1) ?? []).join("\n");
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe("the tag follows the text (acceptance 18)", () => {
  it("is crewrig-queue-only: plus the first 12 hex of the sha256 of the Dockerfile text", () => {
    const sha = createHash("sha256").update(text).digest("hex");

    assert.equal(imageTag(text), `crewrig-queue-only:${sha.slice(0, 12)}`);
    assert.match(imageTag(text), /^crewrig-queue-only:[0-9a-f]{12}$/);
    assert.equal(imageTag(dockerfileText(pins.task, pins.yq)), imageTag(text));
  });

  it("changes when the task pin or a yq pin changes, and not otherwise", () => {
    const [yqVersion = ""] = Object.keys(pins.yq);
    const taskDigest = { ...pins.task, sha256: { ...pins.task.sha256, linux_amd64: hex("a") } };
    const taskVersion = { ...pins.task, version: "9.9.9" };
    const yqDigest = { ...pins.yq, [yqVersion]: hex("b") };
    const tags = [
      imageTag(text),
      imageTag(dockerfileText(taskDigest, pins.yq)),
      imageTag(dockerfileText(taskVersion, pins.yq)),
      imageTag(dockerfileText(pins.task, yqDigest)),
    ];

    assert.equal(new Set(tags).size, 4);
  });
});

describe("the native platform (#2502)", () => {
  const arm = dockerfileText(pins.task, pins.yq, "linux/arm64");

  it("picks linux/arm64 on an arm64 host and linux/amd64 elsewhere, and honours an override", () => {
    assert.equal(nativePlatform("arm64", {}), "linux/arm64");
    assert.equal(nativePlatform("x64", {}), "linux/amd64");
    assert.equal(
      nativePlatform("x64", { CREWRIG_QUEUE_ONLY_PLATFORM: "linux/arm64" }),
      "linux/arm64",
    );
    assert.equal(
      nativePlatform("arm64", { CREWRIG_QUEUE_ONLY_PLATFORM: "nonsense" }),
      "linux/arm64",
    );
  });

  it("says so on stderr when the override is not one of the two platforms", () => {
    const written: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      nativePlatform("x64", { CREWRIG_QUEUE_ONLY_PLATFORM: "nonsense" });
    } finally {
      process.stderr.write = real;
    }
    assert.match(written.join(""), /CREWRIG_QUEUE_ONLY_PLATFORM=nonsense is not .*ignored/);
  });

  it("writes two linux/arm64 stages that download and verify the arm64 artifacts", () => {
    assert.deepEqual(
      arm.split("\n").filter((l) => /^FROM /.test(l)),
      [
        "FROM --platform=linux/arm64 ubuntu:24.04 AS fetch",
        "FROM --platform=linux/arm64 ubuntu:24.04",
      ],
    );
    assert.ok(arm.includes(`node-v${NODE_PIN.version}-linux-arm64.tar.xz`));
    assert.ok(
      arm.includes(
        `echo "${NODE_PIN.sha256Arm64}  /tmp/node-v${NODE_PIN.version}-linux-arm64.tar.xz"`,
      ),
    );
    assert.ok(arm.includes(`echo "${ARM64_PINS.task.sha256}  /tmp/task_linux_arm64.tar.gz"`));
    for (const [v, sum] of Object.entries(ARM64_PINS.yq).filter(([v]) => v in pins.yq))
      assert.ok(
        arm.includes(`echo "${sum}  /opt/yq/${v}/yq"`) && arm.includes(`/v${v}/yq_linux_arm64`),
      );
    assert.ok(!/amd64|linux-x64/.test(arm.replace(/linux\/amd64/g, "")), "no amd64 artifact left");
    assert.notEqual(imageTag(arm), imageTag(text));
  });

  it("carries an arm64 digest for every pinned yq version and the pinned task version", () => {
    assert.equal(ARM64_PINS.task.version, pins.task.version);
    for (const v of Object.keys(pins.yq)) assert.match(ARM64_PINS.yq[v] ?? "", /^[0-9a-f]{64}$/, v);
  });

  it("fails closed naming the file to complete when a pin has no arm64 digest", () => {
    assert.throws(
      () => dockerfileText({ ...pins.task, version: "9.9.9" }, pins.yq, "linux/arm64"),
      /task 9\.9\.9.*ARM64_PINS/,
    );
    assert.throws(
      () => dockerfileText(pins.task, { ...pins.yq, "9.9.9": hex("c") }, "linux/arm64"),
      /yq 9\.9\.9.*ARM64_PINS/,
    );
    assert.doesNotThrow(() => dockerfileText({ ...pins.task, version: "9.9.9" }, pins.yq));
  });
});

describe("the text of the real pins (acceptance 25, 27)", () => {
  it("has exactly two stages, each FROM --platform=linux/amd64 ubuntu:24.04", () => {
    const froms = text.split("\n").filter((l) => /^FROM /.test(l));

    assert.deepEqual(froms, [
      "FROM --platform=linux/amd64 ubuntu:24.04 AS fetch",
      "FROM --platform=linux/amd64 ubuntu:24.04",
    ]);
  });

  it("verifies Node from the constant, task and every yq from the pin files, each with sha256sum -c", () => {
    const taskPin = JSON.parse(fs.readFileSync(path.join(REPO, "ci", "task-pin.json"), "utf8")) as {
      sha256: Record<string, string>;
    };
    const yqPin = JSON.parse(
      fs.readFileSync(path.join(REPO, "ci", "yq-pin.json"), "utf8"),
    ) as Record<string, string>;
    const first = (stages(text)[0] ?? []).join("\n");

    assert.ok(
      first.includes(
        `echo "${NODE_PIN.sha256}  /tmp/node-v${NODE_PIN.version}-linux-x64.tar.xz" | sha256sum -c -`,
      ),
    );
    assert.ok(
      first.includes(
        `echo "${taskPin.sha256["linux_amd64"]}  /tmp/task_linux_amd64.tar.gz" | sha256sum -c -`,
      ),
    );
    for (const [v, sum] of Object.entries(yqPin))
      assert.ok(first.includes(`echo "${sum}  /opt/yq/${v}/yq" | sha256sum -c -`), `yq ${v}`);
    assert.equal(count(first, "sha256sum -c"), 2 + Object.keys(yqPin).length);
  });

  it("installs the final-stage apt packages in one RUN with --no-install-recommends, ending with the lists removal", () => {
    const last = finalStage(text);
    const runs = last.split("\n").filter((l) => l.startsWith("RUN "));
    const apt = runs.filter((l) => l.includes("apt-get install"));

    assert.equal(runs.length, 1);
    assert.equal(apt.length, 1);
    assert.ok(apt[0]?.includes("apt-get install -y --no-install-recommends "));
    assert.ok(apt[0]?.endsWith("&& rm -rf /var/lib/apt/lists/*"));
    assert.ok(!/build-essential|gcc|wget/.test(last));
    assert.equal(
      count(last, "curl"),
      1,
      "curl only as the justified package of the task-pin suite",
    );
    for (const p of new Set(TOOLSET.map((x) => x.name))) assert.ok(apt[0]?.includes(` ${p}`), p);
  });
});

/** The text of the task `id`: its key at the indent of a task under `tasks:` up to the next sibling key. */
function taskBody(files: readonly string[], id: string): string | null {
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    const start = lines.findIndex((l) => l === `  ${id}:`);
    if (start < 0) continue;
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^ {2}[A-Za-z0-9_-]+:/.test(l));
    return rest.slice(0, end < 0 ? rest.length : end).join("\n");
  }
  return null;
}

/** The packages with no justification (R24(i)2): a capability declaration, the clone, or a source-(c) entry that holds. */
function unjustified(
  packages: readonly AptPackage[],
  caps: readonly CapRecord[],
  files: readonly string[],
): string[] {
  const holds = (p: AptPackage): boolean => {
    const why = p.why;
    if (why.from === "clone") return p.name === "git";
    if (why.from === "tool") return caps.some((c) => c.tools.includes(why.tool));
    if (why.from === "runtime") return caps.some((c) => c.runtime.includes(why.runtime));
    if (why.reason.trim() === "" || why.needle === "" || !caps.some((c) => c.id === why.id))
      return false;
    return taskBody(files, why.id)?.includes(why.needle) === true;
  };
  return packages.filter((p) => !holds(p)).map((p) => p.name);
}

describe("every apt package is justified (acceptance 28)", () => {
  const caps = readCapabilities(docOf(readReference(REPO)));
  const files = [
    path.join(REPO, "taskfiles", "ci.yml"),
    ...fs
      .readdirSync(path.join(REPO, "taskfiles", "ci"))
      .filter((f) => f.endsWith(".yml"))
      .map((f) => path.join(REPO, "taskfiles", "ci", f)),
  ];

  it("leaves no package of the toolset without a declaration, the clone or a holding source-(c) entry", () => {
    assert.deepEqual(unjustified(TOOLSET, caps, files), []);
    assert.ok(TOOLSET.some((p) => p.why.from === "capability"));
    for (const p of TOOLSET)
      if (p.why.from === "capability") assert.ok(p.why.reason.length > 0, p.name);
  });

  it("fails a package nothing justifies, and a source-(c) entry whose id, needle or reason does not hold", () => {
    const cap = (needle: string, id = "mempalace", reason = "because"): AptPackage => ({
      name: "p",
      why: { from: "capability", id, needle, reason },
    });
    const bad: AptPackage[] = [
      { name: "gcc", why: { from: "tool", tool: "gcc" } },
      { name: "curl", why: { from: "runtime", runtime: "python@2.7", tool: "python3" } },
      { name: "not-git", why: { from: "clone" } },
      cap("needle-absent-from-the-task-body"),
      cap("pip", "no-such-capability"),
      cap("pip", "mempalace", " "),
    ];

    assert.deepEqual(unjustified(bad, caps, files), ["gcc", "curl", "not-git", "p", "p", "p"]);
    assert.deepEqual(unjustified([cap("pip")], caps, files), []);
  });
});

describe("one download and one check per yq version (acceptance 32)", () => {
  const fixture: Record<string, string> = { "4.10.0": hex("1"), "4.20.0": hex("2") };

  it("holds one download and one sha256sum -c per version of a fixture pin file", () => {
    const t = dockerfileText(pins.task, fixture);

    for (const [v, sum] of Object.entries(fixture)) {
      assert.equal(count(t, `/releases/download/v${v}/yq_linux_amd64`), 1, v);
      assert.equal(count(t, `echo "${sum}  /opt/yq/${v}/yq" | sha256sum -c -`), 1, v);
    }
    assert.equal(count(t, "yq_linux_amd64"), 2);
  });

  it("changes the text and the tag when a version is added", () => {
    const before = dockerfileText(pins.task, fixture);
    const after = dockerfileText(pins.task, { ...fixture, "4.30.0": hex("3") });

    assert.notEqual(after, before);
    assert.notEqual(imageTag(after), imageTag(before));
    assert.equal(count(after, "yq_linux_amd64"), 3);
    assert.equal(count(after, "sha256sum -c"), count(before, "sha256sum -c") + 1);
  });
});

/** Every path under `dir` except .git and the node_modules link, relative and sorted. */
function walk(dir: string, rel = ""): string[] {
  return fs
    .readdirSync(path.join(dir, rel), { withFileTypes: true })
    .flatMap((e) => {
      const r = path.join(rel, e.name);
      if (e.name === ".git" || e.name === "node_modules") return [];
      return e.isDirectory() ? [r, ...walk(dir, r)] : [r];
    })
    .sort();
}

describe("no file is written under the repository (acceptance 26)", () => {
  it("leaves the fixture tree unchanged across a whole --linux run that builds the image", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "queue-only-image-"));
    try {
      fs.mkdirSync(path.join(root, "repo"));
      const repo = makeQueueRepo(path.join(root, "repo"));
      const fd = fakeDocker(path.join(root, "fd"), {});
      const before = walk(repo.dir);

      const run = await runLinux(repo, fd, []);

      assert.equal(run.code, 0, run.err.join("\n"));
      assert.ok(fd.calls().some((c) => c.argv[0] === "build"));
      assert.deepEqual(walk(repo.dir), before);
      assert.ok(!walk(repo.dir).some((f) => /dockerfile/i.test(f)));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
