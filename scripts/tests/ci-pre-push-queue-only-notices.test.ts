// Tests the hint, the notices and the dispatch of `ci:queue-only` (spec 0279 R24a, R24c, R24f, R24i; acceptance 16, 26):
// the hint line, the base, tree and dirty-tree lines in both modes (--linux with a stub container, --list only), the
// working-tree notice, no file written under the repository, and a remote named `queue-only` still being a push.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { ContainerApi } from "../lib/ci-pre-push/queue-only-run.ts";
import { git } from "./lib/governance-git-fixture.ts";
import { REPO } from "./lib/governance-sandbox.ts";
import { fakeTask, makeRepo, sharedRepo, runQ, type CapSpec } from "./lib/queue-only-fixture.ts";

const POSIX = { skip: process.platform === "win32" };
const caps = (...ids: string[]): CapSpec[] => ids.map((id) => ({ id, group: "governance" }));
const text = (r: { out: string[] }): string => r.out.join("\n");

describe("the hint line (acceptance 16)", () => {
  async function onPlatform(platform: string, hasDocker: boolean, argv: string[] = []) {
    const repo = sharedRepo({ caps: caps("a", "b", "c") });
    const real = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
    Object.defineProperty(process, "platform", { value: platform });
    try {
      return await runQ(repo.top, argv, {
        deps: {
          hasDocker: () => hasDocker,
          container: () => {
            throw new Error("no container may start without --linux");
          },
        },
      });
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  }
  const hints = (r: { out: string[] }): string[] => r.out.filter((l) => l.includes("hint:"));

  it("prints the hint once, with the to-run count, off Linux with docker on the PATH", async () => {
    const r = await onPlatform("darwin", true);
    assert.deepEqual(hints(r), [
      "ci-queue-only: hint: --linux runs the 3 capabilities to run in a Linux container, where those that skip themselves off Linux are checked",
    ]);
    assert.equal(r.code, 0);
  });

  it("prints no hint without docker, on Linux, or with --list on Linux", async () => {
    assert.deepEqual(hints(await onPlatform("darwin", false)), []);
    assert.deepEqual(hints(await onPlatform("linux", true)), []);
    assert.equal(hints(await onPlatform("darwin", true, ["--list"])).length, 1);
  });
});

describe("the notices (R24c, R24f)", () => {
  const base12 = (sha: string): string => sha.slice(0, 12);
  const toolset = {
    hasTool: () => true,
    nodeMajor: 24,
    pythonVersion: "3.12",
    yqVersions: ["4.54.1"],
  };
  const stubContainer = {
    readPins: () => ({ task: "3.54.0", yq: "4.54.1" }),
    imageToolset: () => toolset,
    dockerfileText: () => "FROM x",
    imageTag: () => "crewrig-queue-only:abc123abc123",
    PLATFORM: "linux/arm64",
    NODE_PIN: { version: "24.24.0" },
    dockerCli: () => {
      throw new Error("--list must not reach docker");
    },
  } as unknown as ContainerApi;

  it("prints the base line and the working-tree line in host mode, and the dirty notice only when dirty", async () => {
    const repo = makeRepo({ caps: caps("a") });
    const clean = await runQ(repo.top, ["--list"]);
    fs.writeFileSync(path.join(repo.top, "scratch.txt"), "x\n");
    const dirty = await runQ(repo.top, ["--list"]);
    fs.rmSync(path.join(repo.top, "scratch.txt"));

    const mb = base12(repo.sha("origin/main"));
    assert.ok(clean.out.includes(`ci-queue-only: base: ${mb}, merge-base of HEAD and origin/main`));
    assert.ok(
      clean.out.includes(`ci-queue-only: tree: working tree at ${base12(repo.sha("HEAD"))}`),
    );
    assert.ok(clean.out.includes("ci-queue-only: mode: host"));
    const note = "ci-queue-only: the working tree is dirty: the checks see uncommitted changes";
    assert.ok(!clean.out.includes(note));
    assert.ok(dirty.out.includes(note));
  });

  it("in --linux mode the base line stays, the tree is the merge result, and the dirty notice says not included", async () => {
    const repo = makeRepo({ caps: caps("a") });
    git(repo.top, ["checkout", "-q", "main"]);
    fs.writeFileSync(path.join(repo.top, "later.md"), "later\n");
    git(repo.top, ["add", "-A"]);
    git(repo.top, ["commit", "-q", "-m", "main advanced"]);
    git(repo.top, ["fetch", "-q", "origin"]);
    git(repo.top, ["checkout", "-q", "feature"]);
    fs.writeFileSync(path.join(repo.top, "scratch.txt"), "x\n");

    const r = await runQ(repo.top, ["--linux", "--list"], {
      deps: { container: async () => stubContainer },
    });

    const head = base12(repo.sha("HEAD"));
    const target = base12(repo.sha("origin/main"));
    assert.equal(r.code, 0, r.err.join("\n"));
    assert.ok(
      r.out.includes("ci-queue-only: mode: linux-container crewrig-queue-only:abc123abc123"),
    );
    assert.ok(r.out.includes(`ci-queue-only: tree: merge of ${head} into ${target}`));
    assert.ok(r.out.includes("ci-queue-only: node: image linux/arm64, Node 24.24.0"));
    assert.ok(
      r.out.some((l) =>
        /^ci-queue-only: base: [0-9a-f]{12}, merge-base of HEAD and origin\/main$/.test(l),
      ),
    );
    assert.ok(r.out.some((l) => /dirty: uncommitted changes are not included in --linux/.test(l)));
  });

  it("reports files a capability changed in the shared working tree as a notice, not a failure", async () => {
    const repo = makeRepo({ caps: caps("a") });
    const r = await runQ(repo.top, [], {
      deps: {
        hostRunner: (o) => async (id, logPath) => {
          fs.writeFileSync(logPath, "");
          fs.writeFileSync(path.join(o.cwd, "generated.txt"), id);
          return { code: 0, timedOut: false };
        },
      },
    });
    fs.rmSync(path.join(repo.top, "generated.txt"));

    assert.equal(r.code, 0);
    assert.match(
      text(r),
      /notice: the capability runs changed 1 file\(s\) of the shared working tree: generated\.txt/,
    );
  });

  it("removes the ignored paths a host run created, keeps what existed and node_modules (#2502)", async () => {
    const repo = makeRepo({ caps: caps("a") });
    const put = (rel: string, body: string): void => {
      fs.mkdirSync(path.dirname(path.join(repo.top, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo.top, rel), body);
    };
    put(".gitignore", "build/\ndist-*/\nold-cache/\nnode_modules/\n");
    put("old-cache/keep.txt", "k");
    const r = await runQ(repo.top, [], {
      deps: {
        hostRunner: (o) => async (_id, logPath) => {
          fs.writeFileSync(logPath, "");
          for (const rel of ["build/x.txt", "dist-plugin/y.txt", "node_modules/m/i.js"]) {
            fs.mkdirSync(path.dirname(path.join(o.cwd, rel)), { recursive: true });
            fs.writeFileSync(path.join(o.cwd, rel), "z");
          }
          return { code: 0, timedOut: false };
        },
      },
    });
    const exists = (rel: string): boolean => fs.existsSync(path.join(repo.top, rel));
    const gone = { build: !exists("build"), dist: !exists("dist-plugin") };
    const kept = { old: exists("old-cache/keep.txt"), modules: exists("node_modules/m/i.js") };
    fs.rmSync(path.join(repo.top, "old-cache"), { recursive: true, force: true });
    fs.rmSync(path.join(repo.top, "node_modules"), { recursive: true, force: true });

    assert.equal(r.code, 0);
    assert.deepEqual(gone, { build: true, dist: true });
    assert.deepEqual(kept, { old: true, modules: true });
    assert.match(text(r), /notice: removed 2 ignored path\(s\).*build\/, dist-plugin\//);
  });

  it("keeps a directory whose ignored content existed before the run, and a nested node_modules (#2502)", async () => {
    const repo = makeRepo({ caps: caps("a") });
    const put = (rel: string, body: string): void => {
      fs.mkdirSync(path.dirname(path.join(repo.top, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo.top, rel), body);
    };
    put(".gitignore", "*.log\nnode_modules/\n");
    put("foo/keep.log", "k");
    put("foo/x.txt", "x");
    const r = await runQ(repo.top, [], {
      deps: {
        hostRunner: (o) => async (_id, logPath) => {
          fs.writeFileSync(logPath, "");
          // x.txt goes: the status then shows the whole directory `foo/` as one ignored entry.
          fs.rmSync(path.join(o.cwd, "foo/x.txt"));
          fs.mkdirSync(path.join(o.cwd, "ext/node_modules"), { recursive: true });
          fs.writeFileSync(path.join(o.cwd, "ext/node_modules/m.js"), "m");
          return { code: 0, timedOut: false };
        },
      },
    });
    const kept = {
      keep: fs.existsSync(path.join(repo.top, "foo/keep.log")),
      nested: fs.existsSync(path.join(repo.top, "ext/node_modules/m.js")),
    };
    for (const p of ["foo", "ext"])
      fs.rmSync(path.join(repo.top, p), { recursive: true, force: true });

    assert.equal(r.code, 0);
    assert.deepEqual(kept, { keep: true, nested: true });
    assert.doesNotMatch(text(r), /notice: removed/);
  });

  it("keeps an ignored file listed by name after the run when its directory was one entry before (#2502)", async () => {
    const repo = makeRepo({ caps: caps("a") });
    const put = (rel: string, body: string): void => {
      fs.mkdirSync(path.dirname(path.join(repo.top, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo.top, rel), body);
    };
    put(".gitignore", "*.log\n");
    put("foo/keep.log", "k");
    const r = await runQ(repo.top, [], {
      deps: {
        hostRunner: (o) => async (_id, logPath) => {
          fs.writeFileSync(logPath, "");
          // An untracked file beside the ignored one: the status now lists `foo/keep.log` by name.
          fs.writeFileSync(path.join(o.cwd, "foo/new.txt"), "n");
          return { code: 0, timedOut: false };
        },
      },
    });
    const kept = fs.existsSync(path.join(repo.top, "foo/keep.log"));
    fs.rmSync(path.join(repo.top, "foo"), { recursive: true, force: true });

    assert.equal(r.code, 0);
    assert.equal(kept, true);
    assert.doesNotMatch(text(r), /notice: removed/);
  });

  it("(26) writes no file under the repository: the status, ignored files included, is unchanged", async () => {
    const repo = sharedRepo({ caps: caps("a", "b") });
    const status = (): string =>
      git(repo.top, ["status", "--porcelain", "--ignored", "--untracked-files=all"]);
    const before = status();

    const r = await runQ(repo.top, [], { runs: { a: { exit: 1, out: "x\n" } } });

    assert.equal(r.code, 1);
    assert.equal(status(), before);
    assert.doesNotMatch(text(r), /the capability runs changed/);
  });
});

describe("the subcommand dispatch of scripts/ci-pre-push.ts (R24a)", POSIX, () => {
  /** The wrapper, run from a fixture repository with a fake task first on the PATH. */
  function wrapper(args: string[], extra: Record<string, string> = {}) {
    const repo = sharedRepo({
      caps: caps("a"),
      baseFiles: { "ci/pre-push-tier.json": "{}\n" },
    });
    const fake = fakeTask(["ci:a"]);
    const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
    delete env["CREWRIG_PRE_PUSH_REFS"];
    for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
    Object.assign(env, extra);
    env["PATH"] = `${fake.bin}${path.delimiter}${process.env["PATH"] ?? ""}`;
    return spawnSync(process.execPath, [path.join(REPO, "scripts", "ci-pre-push.ts"), ...args], {
      cwd: repo.top,
      env,
      encoding: "utf8",
    });
  }

  it("runs the subcommand when queue-only is the first argument followed by options", () => {
    const r = wrapper(["queue-only", "--list"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^ci-queue-only: base: /m);
    assert.doesNotMatch(r.stdout, /^ci-pre-push: /m);
  });

  it("treats a remote named queue-only as a push (the hook passes the remote first, then its URL)", () => {
    const r = wrapper(["queue-only", "https://example.invalid/repo.git"]);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /ci-queue-only:/);
    assert.match(r.stdout, /^ci-pre-push: /m);
  });

  it("treats the argument list as a push when the hook exports CREWRIG_PRE_PUSH_REFS", () => {
    const r = wrapper(["queue-only", "--list"], { CREWRIG_PRE_PUSH_REFS: "" });
    assert.doesNotMatch(r.stdout + r.stderr, /ci-queue-only:/);
  });
});
