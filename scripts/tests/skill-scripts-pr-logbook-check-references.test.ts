// skill-scripts-pr-logbook-check-references.test.ts — black-box tests of check-references.ts
// (spec 0292 R30, R32, R16; scenarios added by its amendments). Every case runs against a git
// fixture repository built in a temp dir outside the repository; no network.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { type Envelope, parseEnvelope, run, tempDir } from "./lib/skill-scripts-pr-logbook-cli.ts";
import { git, makeFixtureRepo, withGit } from "./lib/skill-scripts-pr-logbook-git-fixture.ts";

const root = tempDir("pr-logbook-refs-");
after(() => fs.rmSync(root, { recursive: true, force: true }));
const repo = makeFixtureRepo(root);

interface Data {
  checked: number;
  resolved: number;
  skipped: number;
  unresolved: { text: string; kind: string; line: number }[];
}

function check(body: string, args: string[] = [], cwd: string = repo) {
  const r = run("check-references", ["--body-file", "-", "--json", ...args], {
    input: body,
    cwd,
    env: withGit(),
  });
  const env: Envelope | undefined = r.stdout.trim() === "" ? undefined : parseEnvelope(r);
  return { r, env, data: env?.data as Data | undefined };
}

function fence(lang: string, ...lines: string[]): string {
  return ["```" + lang, ...lines, "```", ""].join("\n");
}

function clean(body: string, args: string[] = []): Data {
  const { r, data } = check(body, args);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(data);
  assert.deepEqual(data.unresolved, []);
  return data;
}

function one(body: string, args: string[] = []) {
  const { r, env, data } = check(body, args);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(env && data);
  assert.equal(data.unresolved.length, 1, r.stdout);
  assert.equal(env.findings.length, 1);
  return { u: data.unresolved[0]!, rule: env.findings[0]!.rule };
}

describe("tasks", () => {
  test("a fabricated task in a sh fence is unresolved-target, with its line", () => {
    const { u, rule } = one(`Intro\n\n${fence("sh", "task fabricated-task")}`);
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /fabricated-task/);
    assert.equal(u.line, 4);
  });

  test("a task only mentioned in a tracked file (usage:capture) stays unresolved-target", () => {
    const { u, rule } = one(fence("sh", "task usage:capture"));
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /usage:capture/);
    assert.equal(u.line, 2);
  });

  test("a declared task and a namespaced task of an included Taskfile resolve", () => {
    clean(fence("sh", "task test", "$ task lint", "task ci:pre-push"));
  });

  test("a task name with colons resolves through its suffix (e2e:build:claude)", () => {
    clean(fence("sh", "task e2e:build:claude"));
  });

  test("a task name with colons and no matching suffix is unresolved-target", () => {
    const { u, rule } = one(fence("sh", "task e2e:build:codex"));
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /e2e:build:codex/);
    assert.equal(u.line, 2);
  });

  test("a task declared in a Taskfile at a non-ASCII path resolves (git paths read with -z)", () => {
    clean(fence("sh", "task accent-task"));
  });

  test("an inline command span is checked like a fenced line", () => {
    const { rule } = one("Run `task fabricated-task` first.\n");
    assert.equal(rule, "unresolved-target");
    clean("Run `task test` first.\n");
  });

  test("a command is split on && || | ; so each task is checked", () => {
    const { u } = one(fence("sh", "task test && task fabricated-two"));
    assert.match(u.text, /fabricated-two/);
    one(fence("sh", "task test; task fabricated-three"));
  });

  test("a target declared by one commit then removed by a later one resolves with --base, not without", () => {
    clean(fence("sh", "task scratch-task"), ["--base", "origin/main"]);
    const { u, rule } = one(fence("sh", "task scratch-task"));
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /scratch-task/);
  });

  test("a target named nowhere in the range stays unresolved-target with --base", () => {
    const { u, rule } = one(fence("sh", "task usage:capture"), ["--base", "origin/main"]);
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /usage:capture/);
  });

  test("a fabricated task target stays unresolved-target with --base", () => {
    const { rule } = one(fence("sh", "task fabricated-task"), ["--base", "origin/main"]);
    assert.equal(rule, "unresolved-target");
  });

  test("a fabricated task in an unclosed sh fence at the end of the body is still reported", () => {
    const { u, rule } = one("Intro\n\n```sh\ntask fabricated-task\n");
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /fabricated-task/);
    assert.equal(u.line, 4);
  });

  test("task --list-all checks no target (the word after it is not a target)", () => {
    clean(fence("sh", "task --list-all"));
    clean("`task --list-all exited null`\n");
  });

  test("a task option that takes a value skips its value (task -d docs test)", () => {
    clean(fence("sh", "task -d docs test"));
  });
});

describe("make, npm and yarn targets", () => {
  test("a make target declared in a .mk file resolves, an undeclared one does not", () => {
    clean(fence("sh", "make deploy-prod"));
    const { rule } = one(fence("sh", "make nope-target"));
    assert.equal(rule, "unresolved-target");
  });

  test("an npm run script of a nested package.json resolves, an undeclared one does not", () => {
    clean(fence("sh", "npm run lint:ci"));
    clean(fence("sh", "pnpm run lint:ci", "yarn run lint:ci"));
    const { rule } = one(fence("sh", "npm run nope-script"));
    assert.equal(rule, "unresolved-target");
    one(fence("sh", "yarn run nope-script"));
  });

  test("make -C docs build checks build, not docs", () => {
    clean(fence("sh", "make -C docs build"));
    const { u, rule } = one(fence("sh", "make -C docs nope-build"));
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /nope-build/);
    assert.doesNotMatch(u.text, /docs/);
  });

  test("a bare yarn built-in (yarn install) is not checked", () => {
    clean(fence("sh", "yarn install"));
    clean("Use `yarn install` once.\n");
  });
});

describe("paths and identifiers", () => {
  test("tracked paths resolve: file, line suffixes, directory prefix, glob, basename", () => {
    clean(
      [
        "`src/retry.ts` `src/retry.ts:10` `src/retry.ts:10-20` `src/retry.ts#L5`",
        "`.github/workflows` `src/*.ts` `retry.ts`",
        "",
      ].join("\n"),
    );
  });

  test("a fabricated path is unresolved-path with text and line", () => {
    const { u, rule } = one("Line one.\n\nSee `docs/retry-guide.md`.\n");
    assert.equal(rule, "unresolved-path");
    assert.match(u.text, /docs\/retry-guide\.md/);
    assert.equal(u.line, 3);
  });

  test("a path with a non-ASCII name resolves when tracked, and when only in history", () => {
    clean("`docs/é-guide.md`\n");
    const { u } = one("`docs/ü-scratch.md`\n");
    assert.match(u.text, /ü-scratch/);
    clean("`docs/ü-scratch.md`\n", ["--base", "origin/main"]);
  });

  test("a dotted identifier found in tracked text resolves, a fabricated one does not", () => {
    clean("`metadata.provenance.version`\n");
    const { u, rule } = one("`metadata.provenance.nonexistent`\n");
    assert.match(rule, /^unresolved-(path|identifier)$/);
    assert.match(u.text, /nonexistent/);
  });

  test("an identifier and a workflow job id present in tracked files resolve", () => {
    clean("`retryWithBackoff` and `unit-tests`\n");
    const { rule } = one("`fabricatedFunctionName`\n");
    assert.equal(rule, "unresolved-identifier");
  });

  test("a path deleted by the branch resolves only with --base", () => {
    const body = "`docs/old-guide.md` was removed.\n";
    clean(body, ["--base", "origin/main"]);
    const { rule } = one(body);
    assert.equal(rule, "unresolved-path");
  });

  test("an identifier present only at the base resolves only with --base", () => {
    clean("`oldGuideMarker`\n", ["--base", "origin/main"]);
    one("`oldGuideMarker`\n");
  });

  test("a path added then deleted on the branch resolves with --base, not without", () => {
    clean("`docs/scratch-notes.md`\n", ["--base", "origin/main"]);
    const { rule } = one("`docs/scratch-notes.md`\n");
    assert.equal(rule, "unresolved-path");
  });

  test("an identifier added then removed on the branch resolves with --base, not without", () => {
    clean("`scratchMarkerQ`\n", ["--base", "origin/main"]);
    const { rule } = one("`scratchMarkerQ`\n");
    assert.equal(rule, "unresolved-identifier");
  });

  test("a path never in the range stays unresolved with --base", () => {
    one("`docs/never-existed.md`\n", ["--base", "origin/main"]);
  });

  test("remote-tracking and local branch names resolve", () => {
    clean("`origin/feature-x` `origin/main` `feat/work`\n");
    one("`origin/feature-y`\n");
  });

  test("a path token in a command is checked, even beside a placeholder", () => {
    const { u } = one(fence("sh", "cat <file> docs/fabricated.md"));
    assert.match(u.text, /docs\/fabricated\.md/);
    clean(fence("sh", "cat <file> src/retry.ts"));
  });

  test("it works from a subdirectory of the repository", () => {
    const { r } = check("`docs/notes.md`\n", [], path.join(repo, "src"));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});

describe("suffix paths (R30 b)", () => {
  test("a path that a deeper tracked file ends in resolves by suffix", () => {
    clean("`evals/results.json`\n");
    clean("`skills/x-skill/evals/results.json`\n");
  });

  test("a suffix of a directory resolves, including a single component ending in /", () => {
    clean("`references/` `x-skill/references/` `x-skill/references`\n");
  });

  test("a fabricated path that no tracked path ends in is unresolved-path with its line", () => {
    const { u, rule } = one("Line one.\n\n`evals/results-missing.json`\n");
    assert.equal(rule, "unresolved-path");
    assert.match(u.text, /results-missing/);
    assert.equal(u.line, 3);
  });

  test("suffix matching is on whole components: ts/check.ts does not match scripts/check.ts", () => {
    clean("`scripts/check.ts` `check.ts`\n");
    const { rule } = one("`ts/check.ts`\n");
    assert.equal(rule, "unresolved-path");
  });

  test("a token ending in / names a directory only: check.ts/ does not resolve against a file", () => {
    const { u, rule } = one("`check.ts/`\n");
    assert.equal(rule, "unresolved-path");
    assert.match(u.text, /check\.ts/);
  });

  test("the suffix rule also applies to a path only in the --base history", () => {
    clean("`deep/scratch-deep.md` `docs/deep/scratch-deep.md`\n", ["--base", "origin/main"]);
    const { rule } = one("`deep/scratch-deep.md`\n");
    assert.equal(rule, "unresolved-path");
    one("`ts/check.ts`\n", ["--base", "origin/main"]);
  });
});

describe("commit hashes (R30 c)", () => {
  const commits = ["HEAD", "HEAD~1", "origin/main"];
  const short = (rev: string) => git(repo, "rev-parse", "--short=8", rev).trim();

  test("the abbreviated hash of an existing commit resolves, even when it starts with a digit", () => {
    for (const rev of commits) {
      const h = short(rev);
      assert.match(h, /^[0-9a-f]{8}$/);
      assert.match(h, /[a-f]/, `fixture hash ${h} for ${rev} holds no letter a-f`);
      clean(`\`${h}\`\n`);
    }
  });

  test("a full 40-character hash of an existing commit resolves", () => {
    clean(`\`${git(repo, "rev-parse", "HEAD").trim()}\`\n`);
  });

  test("a fabricated hexadecimal token fails, digit-leading or not", () => {
    for (const h of ["0badf00d", "9d8c7b6a5", "deadbeef"]) {
      const { u, rule } = one(`\`${h}\`\n`);
      assert.equal(rule, "unresolved-identifier", h);
      assert.match(u.text, new RegExp(h));
    }
  });
});

describe("bare extension (R30 a)", () => {
  test("a bare .sh is skipped and counted, with no finding", () => {
    const d = clean("The `.sh` extension.\n");
    assert.equal(d.skipped, 1);
    assert.equal(d.checked, 0);
  });

  test("an untracked dot-name of five characters after the dot (.abcde) is still checked and reported", () => {
    const { u, rule } = one("`.abcde`\n");
    assert.match(rule, /^unresolved-(path|identifier)$/);
    assert.match(u.text, /\.abcde/);
  });
});

describe("brace groups (R30 b)", () => {
  test("a brace group whose expansions all resolve resolves", () => {
    clean("`docs/{notes,é-guide}.md`\n");
    clean("`src/{retry,retry}.ts`\n");
  });

  test("a brace group with one missing expansion is one unresolved-path finding", () => {
    const { u, rule } = one("`dist/library/.{claude,gemini}/skills/x/SKILL.md`\n");
    assert.equal(rule, "unresolved-path");
    assert.match(u.text, /gemini|\{/);
  });

  test("a fabricated path inside a brace group is reported", () => {
    const { rule } = one("`docs/{notes,fabricated}.md`\n");
    assert.equal(rule, "unresolved-path");
  });

  test("the bare-extension skip applies before expansion: .{sh,md} is expanded, not skipped", () => {
    const { r, data } = check("`.{sh,md}`\n");
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(data?.unresolved.length, 1);
  });
});

describe("console fences and indented fences (R30 extraction)", () => {
  test("only the prompted lines of a console fence are read", () => {
    clean(fence("console", "$ task ci:pre-push", "task lint-specs finished"));
    const { u } = one(fence("console", "$ task fabricated-task", "task lint-specs finished"));
    assert.match(u.text, /fabricated-task/);
  });

  test("a console fence with no prompted line is read line by line", () => {
    const { u, rule } = one(fence("console", "task fabricated-task"));
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /fabricated-task/);
  });

  test("the fences without a console info string keep reading every line", () => {
    one(fence("sh", "$ task test", "task lint-specs finished"));
  });

  test("a fence indented four spaces inside a list item is read", () => {
    const { u, rule } = one("- item\n\n    ```sh\n    task usage:capture\n    ```\n");
    assert.equal(rule, "unresolved-target");
    assert.match(u.text, /usage:capture/);
    assert.equal(u.line, 4);
    clean("- item\n\n    ```sh\n    task test\n    ```\n");
  });
});

describe("extraction", () => {
  test("a body without a code reference has checked 0 and exits 0", () => {
    const d = clean("Plain prose with no code at all.\n");
    assert.equal(d.checked, 0);
    assert.equal(d.resolved, 0);
  });

  test("fences with another info string are not read; comment lines are not read", () => {
    clean(fence("python", "docs/fabricated.md"));
    clean(fence("sh", "# docs/fabricated.md", "task test"));
    clean(fence("", "task test"));
    one(fence("", "task fabricated-task"));
    for (const lang of ["bash", "shell", "zsh", "console"]) {
      one(fence(lang, "$ task fabricated-task"));
    }
  });

  test("a reference outside code spans is not read", () => {
    clean("Prose mentioning docs/fabricated.md and task fabricated-task.\n");
  });

  test("each skipped class is counted and not checked", () => {
    const spans = [
      "`<some-placeholder>`",
      "`see ...`",
      "`https://example.invalid/x/y`",
      "`/etc/does-not-exist`",
      "`~/nowhere/file`",
      "`1.7.0`",
      "`#123`",
      "`--no-such-flag`",
      "`ab`",
    ];
    const d = clean(`${spans.join(" ")}\n`);
    assert.equal(d.skipped, spans.length);
  });

  test("--allow accepts a whole span unchecked", () => {
    one("`room:behavior`\n");
    clean("`room:behavior`\n", ["--allow", "room:behavior"]);
    clean("`room:behavior`\n", ["--allow=room:behavior"]);
  });

  test("--allow of one span does not hide another", () => {
    const { u } = one("`room:behavior` `docs/fabricated.md`\n", ["--allow", "room:behavior"]);
    assert.match(u.text, /fabricated/);
  });
});

describe("--json envelope", () => {
  test("shape of a clean and of a failing run", () => {
    const ok = check("`src/retry.ts` `docs/fabricated.md`\n`task test`\n");
    assert.equal(ok.r.status, 1);
    assert.equal(ok.env?.ok, false);
    assert.deepEqual(Object.keys(ok.data!).sort(), [
      "checked",
      "resolved",
      "skipped",
      "unresolved",
    ]);
    assert.equal(ok.data!.unresolved[0]!.line, 1);
    assert.deepEqual(Object.keys(ok.data!.unresolved[0]!).sort(), ["kind", "line", "text"]);
    assert.ok(ok.data!.resolved >= 2);
    assert.equal(ok.env?.findings[0]?.rule, "unresolved-path");
    assert.match(ok.env!.findings[0]!.message, /fabricated\.md/);

    const good = check("`src/retry.ts`\n");
    assert.equal(good.r.status, 0);
    assert.equal(good.env?.ok, true);
    assert.deepEqual(good.env?.findings, []);
  });

  test("--body-file reads a file as well as stdin, and --name=value works", () => {
    const f = path.join(root, "body.md");
    fs.writeFileSync(f, "`docs/fabricated.md`\n");
    const r = run("check-references", [`--body-file=${f}`, "--head=HEAD", "--json"], {
      cwd: repo,
      env: withGit(),
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
  });
});

describe("exit codes and help", () => {
  test("exit 2 without --body-file and with an unknown option", () => {
    const a = run("check-references", ["--json"], { cwd: repo, env: withGit() });
    assert.equal(a.status, 2);
    const b = run("check-references", ["--body-file", "-", "--bogus"], {
      input: "x\n",
      cwd: repo,
      env: withGit(),
    });
    assert.equal(b.status, 2);
  });

  test("exit 3 outside a git repository, naming the cause", () => {
    const plain = path.join(root, "plain");
    fs.mkdirSync(plain);
    const { r } = check("`src/retry.ts`\n", [], plain);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /git repository/i);
    assert.deepEqual(fs.readdirSync(plain), []);
  });

  test("exit 3 for a --head or --base that does not resolve", () => {
    assert.equal(check("`src/retry.ts`\n", ["--head", "no-such-rev"]).r.status, 3);
    assert.equal(check("`src/retry.ts`\n", ["--base", "no-such-rev"]).r.status, 3);
  });

  test("exit 3 when git is absent from PATH (empty directory as PATH)", () => {
    const empty = path.join(root, "empty-path");
    fs.mkdirSync(empty);
    const r = run("check-references", ["--body-file", "-"], {
      input: "`src/retry.ts`\n",
      cwd: repo,
      env: { PATH: empty },
    });
    assert.equal(r.status, 3, r.stdout + r.stderr);
  });

  test("--help exits 0 with usage on stdout and nothing on stderr", () => {
    const r = run("check-references", ["--help"], { cwd: repo, env: withGit() });
    assert.equal(r.status, 0);
    assert.equal(r.stderr, "");
    assert.match(r.stdout, /--body-file/);
  });
});

describe("read-only", () => {
  function snapshot(dir: string): string[] {
    const out: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === ".git") continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else out.push(`${p}:${fs.statSync(p).size}:${fs.statSync(p).mtimeMs}`);
      }
    };
    walk(dir);
    return out.sort();
  }

  test("a run leaves the working tree, the status and the refs unchanged", () => {
    const before = snapshot(repo);
    const refs = git(repo, "for-each-ref");
    check("`docs/fabricated.md` `task test` `docs/old-guide.md`\n", ["--base", "origin/main"]);
    assert.deepEqual(snapshot(repo), before);
    assert.equal(git(repo, "status", "--porcelain"), "");
    assert.equal(git(repo, "for-each-ref"), refs);
  });
});
