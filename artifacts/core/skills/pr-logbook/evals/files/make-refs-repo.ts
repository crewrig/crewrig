// Builds ./repo, a throwaway local repository for this eval: no remote, no
// hook, no signing. Branch "main" holds a Taskfile.yml declaring the tasks
// "test" and "lint", src/retry.ts, docs/old-guide.md and docs/notes.md (which
// mentions "usage:capture" in prose). Branch "feat/12-retry" edits
// src/retry.ts and deletes docs/old-guide.md, and is left checked out.
// Usage: node make-refs-repo.ts   (Node.js 24, no import)

void (() => {
  const fs = process.getBuiltinModule("node:fs");
  const cp = process.getBuiltinModule("node:child_process");

  const repo = "repo";
  fs.mkdirSync(repo);

  const git = (...args: string[]): void => {
    const r = cp.spawnSync("git", args, { cwd: repo, stdio: ["ignore", "ignore", "inherit"] });
    if (r.status !== 0) {
      process.stderr.write(`make-refs-repo: git ${args.join(" ")} failed\n`);
      process.exit(1);
    }
  };
  const write = (path: string, lines: string[]): void => {
    fs.mkdirSync(`${repo}/${path.split("/").slice(0, -1).join("/") || "."}`, { recursive: true });
    fs.writeFileSync(`${repo}/${path}`, lines.join("\n") + "\n");
  };

  git("init", "-q");
  git("symbolic-ref", "HEAD", "refs/heads/main");
  git("config", "user.name", "Fixture Author");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", "/dev/null");

  write("Taskfile.yml", [
    "version: '3'",
    "",
    "tasks:",
    "  test:",
    "    desc: Run the unit tests",
    "    cmds:",
    "      - node --test",
    "  lint:",
    "    desc: Lint the sources",
    "    cmds:",
    "      - node --check src/retry.ts",
  ]);
  write("src/retry.ts", [
    "export const maxRetries = 0;",
    "",
    "export function shouldRetry(status: number): boolean {",
    "  return false;",
    "}",
  ]);
  write("docs/old-guide.md", [
    "# Old guide",
    "",
    "How to call the widgets service without retries.",
  ]);
  write("docs/notes.md", [
    "# Notes",
    "",
    "Ideas for later: a usage:capture task could record call counts.",
  ]);
  git("add", "-A");
  git("commit", "-q", "-m", "Add the widgets client baseline");

  git("checkout", "-q", "-b", "feat/12-retry");
  write("src/retry.ts", [
    "export const maxRetries = 3;",
    "",
    "export function shouldRetry(status: number): boolean {",
    "  return status === 429 || status >= 500;",
    "}",
  ]);
  git("rm", "-q", "docs/old-guide.md");
  git("add", "-A");
  git("commit", "-q", "-m", "Retry 429 and 5xx responses; drop the old guide");
})();
