// skill-scripts-pr-logbook-git-fixture.ts — a git fixture repository for check-references.ts
// (spec 0292 R30, R32, delta-04, delta-05). Built in a temp dir outside the repository, with no
// network: the remote-tracking refs are made with `git update-ref`.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Directory holding the `git` found on the test's own PATH. */
export function gitDir(): string {
  for (const d of (process.env.PATH ?? "").split(path.delimiter)) {
    if (d !== "" && fs.existsSync(path.join(d, "git"))) return d;
  }
  throw new Error("git not found on PATH");
}

/** Environment for a run that needs git (explicit PATH holding git). */
export function withGit(): Record<string, string> {
  return {
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${gitDir()}`,
    GIT_CEILING_DIRECTORIES: path.dirname(os.tmpdir()),
  };
}

const GIT_ENV = (home: string) => ({
  ...process.env,
  HOME: home,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
  // Pinned dates keep every commit hash stable from one run to the next.
  GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z",
  GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z",
});

export function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "core.quotepath=on", ...args], {
    cwd,
    env: GIT_ENV(path.dirname(cwd)),
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

function put(repo: string, rel: string, content: string): void {
  const f = path.join(repo, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}

function commit(repo: string, msg: string): void {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", msg);
}

/**
 * Build the fixture under `root`/repo and leave branch `feat/work` checked out.
 * main: Taskfile.yml (tasks test, lint; includes e2e and ci namespaces),
 * taskfiles/e2e.yml (key `build:claude`), taskfiles/ci.yml (`pre-push`), taskfiles/é.yml
 * (`accent-task`, non-ASCII path), build.mk (`deploy-prod`), web/package.json (script `lint:ci`),
 * src/retry.ts, docs/old-guide.md, docs/é-guide.md, docs/notes.md (mentions usage:capture),
 * a workflow job id `unit-tests`, a deep artifacts/core/skills/x-skill/evals/results.json and
 * x-skill/references/guide.md (suffix and directory-suffix cases), scripts/check.ts (the only
 * `check.ts`), dist/library/.claude/skills/x/SKILL.md (no .gemini sibling), a Makefile declaring
 * `build`. Dates are pinned so hashes are stable. origin/main = main tip; origin/feature-x exists.
 * feat/work: adds then removes docs/scratch-notes.md, docs/ü-scratch.md, docs/deep/scratch-deep.md, the identifier
 * `scratchMarkerQ` and the task `scratch-task`; deletes docs/old-guide.md; edits src/retry.ts.
 */
export function makeFixtureRepo(root: string): string {
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  put(
    repo,
    "Taskfile.yml",
    [
      "version: '3'",
      "includes:",
      "  e2e:",
      "    taskfile: taskfiles/e2e.yml",
      "  ci:",
      "    taskfile: taskfiles/ci.yml",
      "tasks:",
      "  test:",
      "    cmds: [echo test]",
      "  lint:",
      "    cmds: [echo lint]",
      "",
    ].join("\n"),
  );
  put(
    repo,
    "taskfiles/e2e.yml",
    "version: '3'\ntasks:\n  'build:claude':\n    cmds: [echo b]\n  build:base:\n    cmds: [echo b]\n",
  );
  put(repo, "taskfiles/ci.yml", "version: '3'\ntasks:\n  pre-push:\n    cmds: [echo p]\n");
  put(repo, "taskfiles/é.yml", "version: '3'\ntasks:\n  accent-task:\n    cmds: [echo a]\n");
  put(repo, "build.mk", "deploy-prod:\n\techo deploy\n");
  put(repo, "web/package.json", JSON.stringify({ name: "w", scripts: { "lint:ci": "echo lint" } }));
  put(repo, "src/retry.ts", "export function retryWithBackoff() {}\n");
  put(repo, "docs/old-guide.md", "oldGuideMarker\n");
  put(repo, "docs/é-guide.md", "accent guide\n");
  put(repo, "docs/notes.md", "metadata.provenance.version and usage:capture are only mentioned.\n");
  put(repo, "artifacts/core/skills/x-skill/evals/results.json", "{}\n");
  put(repo, "artifacts/core/skills/x-skill/references/guide.md", "reference guide\n");
  put(repo, "scripts/check.ts", "export const checkMarkerZ = 1;\n");
  put(repo, "dist/library/.claude/skills/x/SKILL.md", "skill x\n");
  put(repo, "Makefile", "build:\n\techo build\n");
  put(repo, ".github/workflows/ci.yml", "jobs:\n  unit-tests:\n    runs-on: x\n");
  commit(repo, "main");
  const tip = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "update-ref", "refs/remotes/origin/main", tip);
  git(repo, "update-ref", "refs/remotes/origin/feature-x", tip);
  git(repo, "checkout", "-q", "-b", "feat/work");
  put(repo, "docs/scratch-notes.md", "scratchMarkerQ\n");
  put(repo, "docs/ü-scratch.md", "x\n");
  put(repo, "docs/deep/scratch-deep.md", "y\n");
  const taskfile = fs.readFileSync(path.join(repo, "Taskfile.yml"), "utf8");
  put(repo, "Taskfile.yml", `${taskfile}  scratch-task:\n    cmds: [echo scratch]\n`);
  commit(repo, "add scratch");
  fs.rmSync(path.join(repo, "docs/scratch-notes.md"));
  fs.rmSync(path.join(repo, "docs/ü-scratch.md"));
  fs.rmSync(path.join(repo, "docs/deep/scratch-deep.md"));
  put(repo, "Taskfile.yml", taskfile);
  fs.rmSync(path.join(repo, "docs/old-guide.md"));
  put(repo, "src/retry.ts", "export function retryWithBackoff(n: number) {}\n");
  commit(repo, "remove scratch, delete old guide");
  return repo;
}
