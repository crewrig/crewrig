// skill-scripts-pr-reviewer-forges.test.ts — spec 0317 R22: the three pr-reviewer scripts
// (ci-preflight, iter-label, post-verdict) on GitHub, GitLab and Gitea. Each script runs from a copy
// of the skill directory outside the repository, with fake `gh`, `glab` and `tea` executables that
// log their exact argv (the key of an answer keeps `%2F`, so an encoded path is asserted verbatim)
// and a logging `git` wrapper around the real git. No test needs the network or a real forge CLI.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, describe, test } from "node:test";

import { detectForge } from "../lib/forge-detect.ts";
import { REPO_PATTERN } from "../lib/governance/seat-brief.ts";
import {
  SKILL_SOURCE,
  answerKey,
  copySkill,
  envelope,
  fakeForge,
  fakeGh,
  fakeGit,
  loggedArgv,
  loggedLines,
  run,
  tempDir,
  type Run,
} from "./lib/skill-scripts-pr-reviewer-cli.ts";

const root = tempDir("pr-reviewer-forges-");
after(() => fs.rmSync(root, { recursive: true, force: true }));
const skill = copySkill(root);
const gh = fakeGh(root);
const glab = fakeForge(root, "glab");
const tea = fakeForge(root, "tea");
const git = fakeGit(root);
const PATH = `${gh.bin}${path.delimiter}${path.dirname(process.execPath)}`;
const work = path.join(root, "work");
fs.mkdirSync(work);
const outside = path.join(work, "outside");
fs.mkdirSync(outside);

beforeEach(() => {
  for (const s of [gh.state, glab.state, tea.state, git.state])
    for (const f of fs.readdirSync(s)) fs.rmSync(path.join(s, f));
});

let counter = 0;
const file = (name: string, text: string): string => {
  const p = path.join(work, `${++counter}-${name}`);
  fs.writeFileSync(p, text);
  return p;
};
/** A real checkout whose remotes are `{name: url}`. */
function checkout(remotes: Record<string, string>): string {
  const dir = path.join(work, `co${++counter}`);
  fs.mkdirSync(dir);
  execFileSync("git", ["init", "-q", dir]);
  for (const [name, url] of Object.entries(remotes))
    execFileSync("git", ["-C", dir, "remote", "add", name, url]);
  return dir;
}
/** Runs a script; with no `cwd` it runs outside any checkout (git cannot climb above `work`). */
function go(
  script: string,
  args: readonly string[],
  cwd: string = outside,
  env: Record<string, string> = {},
): Run {
  return run(skill, script, args, {
    path: PATH,
    cwd,
    env: { GIT_CEILING_DIRECTORIES: work, ...env },
  });
}
const answer = (fake: { state: string }, key: string, out: string, rc = 0, err = ""): void => {
  fs.writeFileSync(path.join(fake.state, `${key}.out`), out);
  fs.writeFileSync(path.join(fake.state, `${key}.rc`), String(rc));
  if (err !== "") fs.writeFileSync(path.join(fake.state, `${key}.err`), err);
};
const answerJson = (fake: { state: string }, key: string, value: unknown): void =>
  answer(fake, key, JSON.stringify(value));
const ghHosts = (): string[] =>
  fs.readFileSync(path.join(gh.state, "gh-host.log"), "utf8").split("\n").slice(0, -1);
const teaCalls = (): string[][] => loggedArgv(tea.state);
const glabCalls = (): string[][] => loggedArgv(glab.state);
const ghCalls = (): string[] => loggedLines(gh.state);
const noForgeCli = (): void => {
  assert.deepEqual(ghCalls(), [], "gh was spawned");
  assert.deepEqual(glabCalls(), [], "glab was spawned");
  assert.deepEqual(teaCalls(), [], "tea was spawned");
};
const REMOTE_READ = "config --get-regexp ^remote\\..+\\.url$";
const dataOf = (r: Run): Record<string, unknown> => envelope(r).data as Record<string, unknown>;
const rulesOf = (r: Run): string[] => envelope(r).findings.map((f) => f.rule);
const messageOf = (r: Run): string =>
  envelope(r)
    .findings.map((f) => f.message)
    .join("\n");
const bucketsOf = (r: Run): Record<string, string> =>
  Object.fromEntries(
    (dataOf(r)["checks"] as { name: string; bucket: string }[]).map((c) => [c.name, c.bucket]),
  );
const dBody = (argv: string[]): Record<string, unknown> =>
  JSON.parse(argv[argv.indexOf("-d") + 1] as string) as Record<string, unknown>;

// ---------------------------------------------------------------------------------------------
// Fixtures per forge
// ---------------------------------------------------------------------------------------------
const GITEA = "https://git.example.org/o/p.git";
const GITLAB = "https://gitlab.example.com/g/p.git";
const GL = "projects/g%2Fp";
const SUB = "projects/g%2Fs%2Fp";
const PASS = file("pass.json", JSON.stringify([{ name: "a", bucket: "pass" }]));

const giteaPr = (n: string, extra: Record<string, unknown> = {}): void =>
  answerJson(tea, answerKey("GET", `repos/o/p/pulls/${n}`), {
    head: { sha: "abc123", ref: "fix/2137-slug" },
    title: "A change",
    body: "Refs #2137",
    user: { login: "author" },
    labels: [],
    ...extra,
  });
const giteaStatuses = (...statusPages: unknown[][]): void =>
  statusPages.forEach((p, i) =>
    answerJson(
      tea,
      answerKey("GET", `repos/o/p/commits/abc123/statuses?page=${i + 1}&limit=50`),
      p,
    ),
  );
const glMr = (iid: string, extra: Record<string, unknown> = {}, project = GL): void =>
  answerJson(glab, answerKey("GET", `${project}/merge_requests/${iid}`), {
    source_branch: "fix/2137-slug",
    title: "A change",
    description: "Refs #2137",
    head_pipeline: { id: 55 },
    ...extra,
  });
const glJobs = (jobs: unknown[], page = 1, project = GL): void =>
  answerJson(
    glab,
    answerKey("GET", `${project}/pipelines/55/jobs?per_page=100&page=${page}`),
    jobs,
  );
const glBridges = (bridges: unknown[], page = 1, project = GL): void =>
  answerJson(
    glab,
    answerKey("GET", `${project}/pipelines/55/bridges?per_page=100&page=${page}`),
    bridges,
  );
const verdictBody = (header = "## Verdict: APPROVE"): string =>
  file("v.md", `${header}\n\nLooks right.\n`);

// ---------------------------------------------------------------------------------------------
// R5 and R1(c): the remote decides the forge, and only that forge's CLI is called
// ---------------------------------------------------------------------------------------------
describe("R5 origin on Gitea, upstream on GitHub: tea against origin, gh never", () => {
  const remotes = { origin: GITEA, upstream: "https://github.com/crewrig/crewrig.git" };
  const assertTeaOnly = (): void => {
    assert.deepEqual(ghCalls(), [], "gh must never be called");
    assert.ok(teaCalls().length > 0, "tea must be called");
    for (const argv of teaCalls())
      assert.deepEqual(argv.slice(0, 3), ["api", "--remote", "origin"]);
    assert.ok(loggedLines(git.state).includes(REMOTE_READ), "git remotes were not read");
  };

  test("ci-preflight reads the commit statuses of the origin repository", () => {
    giteaPr("130");
    giteaStatuses([{ id: 1, context: "ci", status: "success" }]);
    const r = go("ci-preflight", ["--json", "130"], checkout(remotes));
    assert.deepEqual(ghCalls(), [], "gh must never be called");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(teaCalls()[0], ["api", "--remote", "origin", "repos/o/p/pulls/130"]);
    assert.deepEqual(teaCalls()[1], [
      "api",
      "--remote",
      "origin",
      "repos/o/p/commits/abc123/statuses?page=1&limit=50",
    ]);
    assertTeaOnly();
  });
  test("iter-label adds iter:1 through tea", () => {
    giteaPr("130");
    const r = go("iter-label", ["--json", "130"], checkout(remotes));
    assert.deepEqual(ghCalls(), [], "gh must never be called");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r), { iter: 1, applied: true });
    assertTeaOnly();
  });
  test("post-verdict posts the review through tea", () => {
    giteaPr("130");
    answerJson(tea, answerKey("GET", "user"), { login: "reviewer" });
    const r = go(
      "post-verdict",
      ["--json", "130", "--event", "approve", "--body-file", verdictBody()],
      checkout(remotes),
    );
    assert.deepEqual(ghCalls(), [], "gh must never be called");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["rung"], "review");
    assertTeaOnly();
  });
});

describe("R1 resolution order", () => {
  test("--forge beats the host of a URL", () => {
    glMr("3", {}, "projects/g%2Fp");
    glJobs([]);
    const r = go("ci-preflight", [
      "--json",
      "--forge",
      "gitlab",
      "https://git.example.org/g/p/-/merge_requests/3",
    ]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(glabCalls()[0], [
      "api",
      "--hostname",
      "git.example.org",
      "projects/g%2Fp/merge_requests/3",
    ]);
    noGhOrTea();
  });
  test("a URL beats the remote", () => {
    glMr("7", {}, SUB);
    glJobs([], 1, SUB);
    const r = go(
      "ci-preflight",
      ["--json", "https://gitlab.com/g/s/p/-/merge_requests/7"],
      checkout({ origin: "https://github.com/o/r.git" }),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(glabCalls()[0]?.[2], "gitlab.com");
    noGhOrTea();
  });
  test("--remote names the remote whose host and path are used", () => {
    glMr("7");
    glJobs([]);
    const r = go(
      "ci-preflight",
      ["--json", "--remote", "upstream", "7"],
      checkout({ origin: GITEA, upstream: "https://gitlab.com/g/p.git" }),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(glabCalls()[0], ["api", "--hostname", "gitlab.com", `${GL}/merge_requests/7`]);
    noGhOrTea();
  });
  test("ssh and scp-like remote URLs name the host", () => {
    for (const url of ["git@git.example.org:o/p.git", "ssh://git@git.example.org:2222/o/p.git"]) {
      giteaPr("5");
      giteaStatuses([]);
      const r = go("ci-preflight", ["--json", "5"], checkout({ origin: url }));
      assert.equal(r.status, 0, `${url}: ${r.stderr}`);
      assert.deepEqual(teaCalls()[0], ["api", "--remote", "origin", "repos/o/p/pulls/5"]);
    }
  });
  test("no checkout, or a --remote that does not exist: the old gh argv", () => {
    answer(gh, "pr_checks", JSON.stringify([{ name: "a", bucket: "pass" }]));
    for (const cwd of [outside, checkout({ origin: GITEA })]) {
      const args = cwd === outside ? ["--json", "5"] : ["--json", "--remote", "nope", "5"];
      const r = go("ci-preflight", args, cwd);
      assert.equal(r.status, 0, r.stderr);
    }
    assert.deepEqual(ghCalls(), [
      "pr checks 5 --json name,bucket,link,workflow,event",
      "pr checks 5 --json name,bucket,link,workflow,event",
    ]);
    assert.deepEqual(ghHosts(), ["", ""]);
    assert.deepEqual(glabCalls(), []);
    assert.deepEqual(teaCalls(), []);
  });
});
function noGhOrTea(): void {
  assert.deepEqual(ghCalls(), [], "gh was spawned");
  assert.deepEqual(teaCalls(), [], "tea was spawned");
}

// ---------------------------------------------------------------------------------------------
// GitHub unchanged (R1(d), R4)
// ---------------------------------------------------------------------------------------------
describe("GitHub path unchanged: no repository passed to gh, no GH_HOST", () => {
  const contexts: [string, () => string][] = [
    ["no checkout", () => outside],
    ["origin on github.com", () => checkout({ origin: "https://github.com/o/r.git" })],
  ];
  for (const [label, cwd] of contexts) {
    test(`ci-preflight, ${label}`, () => {
      answer(gh, "pr_checks", JSON.stringify([{ name: "a", bucket: "pass" }]));
      const r = go("ci-preflight", ["--json", "5", "--required"], cwd());
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(ghCalls(), [
        "pr checks 5 --required --json name,bucket,link,workflow,event",
      ]);
      assert.deepEqual(ghHosts(), [""]);
      assert.deepEqual([glabCalls(), teaCalls()], [[], []]);
    });
    test(`iter-label, ${label}`, () => {
      answer(gh, "pr_view", JSON.stringify({ labels: [] }));
      const r = go("iter-label", ["--json", "5"], cwd());
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(ghCalls(), ["pr view 5 --json labels", "pr edit 5 --add-label iter:1"]);
      assert.deepEqual(ghHosts(), ["", ""]);
      assert.deepEqual([glabCalls(), teaCalls()], [[], []]);
    });
    test(`post-verdict, ${label}`, () => {
      answer(gh, "api_user", "me\n");
      answer(gh, "pr_view", "someone\n");
      const body = verdictBody();
      const r = go(
        "post-verdict",
        ["--json", "5", "--event", "approve", "--body-file", body],
        cwd(),
      );
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(ghCalls(), [
        "api user --jq .login",
        "pr view 5 --json author --jq .author.login",
        `pr review 5 --approve --body-file ${body}`,
      ]);
      assert.deepEqual(ghHosts(), ["", "", ""]);
      assert.deepEqual([glabCalls(), teaCalls()], [[], []]);
    });
  }
  test("--repo is passed to gh unchanged on github.com", () => {
    answer(gh, "pr_checks", "[]");
    const r = go(
      "ci-preflight",
      ["--json", "5", "--repo", "o/r"],
      checkout({ origin: "https://github.com/o/r.git" }),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ghCalls(), ["pr checks 5 --repo o/r --json name,bucket,link,workflow,event"]);
  });
});

// ---------------------------------------------------------------------------------------------
// R23 host binding
// ---------------------------------------------------------------------------------------------
describe("R23 host binding", () => {
  test("--forge github with a remote on ghe.example.com: GH_HOST and --repo <host>/<path>", () => {
    const cwd = checkout({ origin: "https://ghe.example.com/o/r.git" });
    answer(gh, "pr_checks", "[]");
    assert.equal(go("ci-preflight", ["--json", "--forge", "github", "5"], cwd).status, 0);
    answer(gh, "pr_view", JSON.stringify({ labels: [] }));
    assert.equal(go("iter-label", ["--json", "--forge", "github", "5"], cwd).status, 0);
    const body = verdictBody();
    const r = go(
      "post-verdict",
      [
        "--json",
        "--forge",
        "github",
        "5",
        "--event",
        "approve",
        "--body-file",
        body,
        "--login",
        "a",
        "--author",
        "b",
      ],
      cwd,
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ghCalls(), [
      "pr checks 5 --repo ghe.example.com/o/r --json name,bucket,link,workflow,event",
      "pr view 5 --repo ghe.example.com/o/r --json labels",
      "pr edit 5 --repo ghe.example.com/o/r --add-label iter:1",
      `pr review 5 --repo ghe.example.com/o/r --approve --body-file ${body}`,
    ]);
    assert.deepEqual(ghHosts(), Array(4).fill("ghe.example.com"));
    assert.deepEqual([glabCalls(), teaCalls()], [[], []]);
  });
  test("a github.com URL gives --repo github.com/o/r, and gh api gets --hostname", () => {
    answer(gh, "pr_checks", "[]");
    assert.equal(go("ci-preflight", ["--json", "https://github.com/o/r/pull/9"]).status, 0);
    answer(gh, "api_--hostname", "me\n");
    answer(gh, "pr_view", "other\n");
    const body = verdictBody();
    const r = go("post-verdict", [
      "--json",
      "https://github.com/o/r/pull/9",
      "--event",
      "approve",
      "--body-file",
      body,
    ]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(ghCalls(), [
      "pr checks 9 --repo github.com/o/r --json name,bucket,link,workflow,event",
      "api --hostname github.com user --jq .login",
      "pr view 9 --repo github.com/o/r --json author --jq .author.login",
      `pr review 9 --repo github.com/o/r --approve --body-file ${body}`,
    ]);
    assert.deepEqual(ghHosts(), ["", "", "", ""]);
  });
  test("a GitHub Enterprise URL with --forge github runs gh with GH_HOST and --hostname", () => {
    answer(gh, "api_--hostname", "me\n");
    answer(gh, "pr_view", "other\n");
    const body = verdictBody();
    const r = go("post-verdict", [
      "--json",
      "--forge",
      "github",
      "https://ghe.example.com/o/r/pull/9",
      "--event",
      "comment",
      "--body-file",
      body,
    ]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(ghCalls()[0], "api --hostname ghe.example.com user --jq .login");
    assert.equal(
      ghCalls()[2],
      `pr review 9 --repo ghe.example.com/o/r --comment --body-file ${body}`,
    );
    assert.deepEqual(ghHosts(), Array(3).fill("ghe.example.com"));
  });
  test("an unlisted GHE host without --forge github is read as Gitea (documented, R3)", () => {
    const r = go("ci-preflight", ["--json", "https://ghe.example.com/o/r/pull/9"]);
    assert.equal(r.status, 2);
    assert.match(messageOf(r), /--forge github/);
    noForgeCli();
  });
  test("glab always receives --hostname, whatever the remotes", () => {
    glMr("7");
    glJobs([]);
    const cwd = checkout({ origin: GITLAB, other: GITEA });
    assert.equal(go("ci-preflight", ["--json", "7"], cwd).status, 0);
    for (const argv of glabCalls())
      assert.deepEqual(argv.slice(0, 3), ["api", "--hostname", "gitlab.example.com"]);
  });
  test("tea takes --remote of the resolving remote first, then any remote on the host", () => {
    giteaPr("5");
    giteaStatuses([]);
    const same = checkout({ origin: "https://git.example.org/x/y.git", upstream: GITEA });
    assert.equal(go("ci-preflight", ["--json", "--remote", "upstream", "5"], same).status, 0);
    assert.equal(teaCalls()[0]?.[2], "upstream");
    fs.rmSync(path.join(tea.state, "calls.log"));
    const fork = checkout({ origin: "https://elsewhere.example/o/p.git", fork: GITEA });
    const url = "https://git.example.org/o/p/pulls/5";
    assert.equal(go("ci-preflight", ["--json", url], fork).status, 0);
    assert.deepEqual(teaCalls()[0], ["api", "--remote", "fork", "repos/o/p/pulls/5"]);
  });
  test("tea falls back to the --login whose URL host matches, read once from tea login list", () => {
    answerJson(tea, "login-list", [
      { name: "other", url: "https://elsewhere.example" },
      { name: "mine", url: "https://Git.Example.org/" },
    ]);
    giteaPr("5");
    giteaStatuses([{ id: 1, context: "ci", status: "success" }]);
    const r = go("ci-preflight", ["--json", "https://git.example.org/o/p/pulls/5"]);
    assert.equal(r.status, 0, r.stderr);
    const calls = teaCalls();
    assert.deepEqual(calls[0], ["login", "list", "--output", "json"]);
    assert.deepEqual(calls[1], ["api", "--login", "mine", "repos/o/p/pulls/5"]);
    assert.equal(calls.filter((c) => c[0] === "login").length, 1);
  });
  const url = "https://git.example.org/owner/repo/pulls/5";
  const noLogin: [string, string[]][] = [
    ["ci-preflight", ["--json", url]],
    ["iter-label", ["--json", url]],
    [
      "post-verdict",
      ["--json", url, "--event", "approve", "--body-file", "BODY", "--login", "a", "--author", "b"],
    ],
  ];
  for (const [script, args] of noLogin)
    test(`${script}: no tea login for the host exits 3 naming it and makes no tea api call`, () => {
      answer(tea, "login-list", "[]");
      const body = verdictBody();
      const r = go(
        script,
        args.map((a) => (a === "BODY" ? body : a)),
      );
      assert.equal(r.status, 3, r.stderr);
      assert.match(messageOf(r), /git\.example\.org/);
      assert.deepEqual(rulesOf(r), ["precondition"]);
      assert.deepEqual(teaCalls(), [["login", "list", "--output", "json"]]);
      assert.deepEqual(ghCalls(), []);
    });
});

// ---------------------------------------------------------------------------------------------
// R2, R4: URL shapes and repository paths
// ---------------------------------------------------------------------------------------------
describe("R2 URL shapes and R4 repository path", () => {
  test("GitLab subgroups, Gitea and GitHub shapes resolve; the path stays percent-encoded", () => {
    glMr("4", {}, "projects/a%2Fb%2Fc");
    glJobs([], 1, "projects/a%2Fb%2Fc");
    assert.equal(
      go("ci-preflight", ["--json", "https://gitlab.example.com/a/b/c/-/merge_requests/4"]).status,
      0,
    );
    assert.deepEqual(glabCalls()[0], [
      "api",
      "--hostname",
      "gitlab.example.com",
      "projects/a%2Fb%2Fc/merge_requests/4",
    ]);
    assert.ok(!JSON.stringify(glabCalls()).includes("a/b/c"), "the path was decoded");
  });
  const unknown = [
    ["ci-preflight", ["--json", "https://example.org/owner/repo/tree/main"]],
    ["iter-label", ["--json", "https://example.org/owner/repo/tree/main"]],
    [
      "post-verdict",
      [
        "--json",
        "https://example.org/owner/repo/tree/main",
        "--event",
        "comment",
        "--body-file",
        "B",
      ],
    ],
    ["ci-preflight", ["--json", "https://git.example.org/o/p/pull/5"]],
  ] as const;
  for (const [script, args] of unknown)
    test(`${script}: ${args[1]} exits 2 and names the accepted shapes`, () => {
      const r = go(
        script,
        args.map((a) => (a === "B" ? verdictBody("## Verdict: COMMENT") : a)),
      );
      assert.equal(r.status, 2, r.stderr);
      const message = messageOf(r);
      for (const shape of ["/pull/", "/-/merge_requests/", "/pulls/"])
        assert.ok(message.includes(shape), `${shape} missing from: ${message}`);
      noForgeCli();
    });
  test("--forge gitea, a bare number and no readable remote: exit 2 naming --repo, the URL and the remote", () => {
    const r = go("ci-preflight", ["--json", "--forge", "gitea", "5"]);
    assert.equal(r.status, 2);
    assert.match(messageOf(r), /--repo/);
    assert.match(messageOf(r), /URL/);
    assert.match(messageOf(r), /remote/);
    noForgeCli();
  });
  test("a --repo with a .. segment, or one that differs from the URL repository, exits 2", () => {
    const cwd = checkout({ origin: GITEA });
    assert.equal(go("ci-preflight", ["--json", "--repo", "../x", "5"], cwd).status, 2);
    assert.equal(go("ci-preflight", ["--json", "--repo", "o/../x", "5"], cwd).status, 2);
    const url = "https://git.example.org/o/p/pulls/5";
    assert.equal(go("ci-preflight", ["--json", "--repo", "o/q", url], cwd).status, 2);
    assert.equal(go("ci-preflight", ["--json", "--forge", "bitbucket", "5"], cwd).status, 2);
    noForgeCli();
  });
  test("a non-numeric number on GitLab or Gitea exits 2", () => {
    assert.equal(
      go("ci-preflight", ["--json", "--repo", "o/p", "abc"], checkout({ origin: GITEA })).status,
      2,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// R3 parity with scripts/lib/forge-detect.ts
// ---------------------------------------------------------------------------------------------
describe("R3 host to forge mapping equals forge-detect.ts detectForge", () => {
  const LIST = "Git.Corp.Example, other.example";
  const hosts: [string, Record<string, string>][] = [
    ["github.com", {}],
    ["GitHub.COM", {}],
    ["gitlab.com", {}],
    ["gitlab.example.org", {}],
    ["GITLAB.Corp.Example", {}],
    ["gitlab-ci.example.com", {}],
    ["git.example.org", {}],
    ["codeberg.org", {}],
    ["ghe.example.com", {}],
    ["git.corp.example", {}],
    ["git.corp.example", { CREWRIG_GITLAB_HOSTS: LIST }],
    ["OTHER.example", { CREWRIG_GITLAB_HOSTS: LIST }],
    ["third.example", { CREWRIG_GITLAB_HOSTS: LIST }],
  ];
  const bins: Record<string, string> = { gh: "github", glab: "gitlab", tea: "gitea" };
  const forgeOfCommand = (command: string): string =>
    bins[command.replace(/^GH_HOST=\S+ /, "").split(" ")[0] as string] as string;
  const labels = file("empty-labels.json", "[]");
  const scripts: [string, (host: string) => string[]][] = [
    ["iter-label", () => ["--json", "5", "--labels-file", labels, "--dry-run"]],
    [
      "post-verdict",
      () => [
        "--json",
        "5",
        "--event",
        "comment",
        "--body-file",
        verdictBody("## Verdict: COMMENT"),
        "--login",
        "a",
        "--author",
        "a",
        "--dry-run",
      ],
    ],
  ];
  for (const [host, env] of hosts)
    for (const [script, args] of scripts)
      test(`${script}: ${host} ${JSON.stringify(env)}`, () => {
        const r = go(script, args(host), checkout({ origin: `https://${host}/o/p.git` }), env);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(forgeOfCommand(dataOf(r)["command"] as string), detectForge(host, env));
        noForgeCli();
      });
  for (const [host, env] of hosts)
    test(`ci-preflight: ${host} ${JSON.stringify(env)}`, () => {
      go("ci-preflight", ["--json", "5"], checkout({ origin: `https://${host}/o/p.git` }), env);
      const spawned = (["gh", "glab", "tea"] as const).filter(
        (b) => (b === "gh" ? ghCalls() : b === "glab" ? glabCalls() : teaCalls()).length > 0,
      );
      assert.deepEqual(
        spawned.map((b) => bins[b]),
        [detectForge(host, env)],
      );
    });
  test("each script documents that a GitHub Enterprise host is declared with --forge github", () => {
    for (const s of ["ci-preflight", "iter-label", "post-verdict"])
      assert.match(
        // test-select: loads artifacts/core/skills/pr-reviewer/scripts/ci-preflight.ts, artifacts/core/skills/pr-reviewer/scripts/iter-label.ts, artifacts/core/skills/pr-reviewer/scripts/post-verdict.ts
        fs.readFileSync(path.join(SKILL_SOURCE, "scripts", `${s}.ts`), "utf8"),
        /GitHub Enterprise[^\n]*--forge github/,
        s,
      );
  });
});

// ---------------------------------------------------------------------------------------------
// R15 the resolution block is byte-identical
// ---------------------------------------------------------------------------------------------
describe("R15 the forge-resolution block is identical in the three scripts", () => {
  const BEGIN = "// BEGIN forge-resolution block";
  const END = "// END forge-resolution block";
  const SCRIPTS = ["ci-preflight", "iter-label", "post-verdict"];
  function blockOf(text: string): string {
    const b = text.indexOf(BEGIN);
    const e = text.indexOf(END);
    assert.ok(b !== -1 && e > b, "markers missing or out of order");
    assert.equal(text.indexOf(BEGIN, b + 1), -1, "BEGIN marker twice");
    assert.equal(text.indexOf(END, e + 1), -1, "END marker twice");
    const eol = text.indexOf("\n", e);
    return text.slice(b, eol === -1 ? text.length : eol);
  }
  /** The scripts whose block differs from the majority block (the first group on a tie). */
  function diverging(texts: Record<string, string>): string[] {
    const groups = new Map<string, string[]>();
    for (const [name, text] of Object.entries(texts)) {
      const key = blockOf(text);
      groups.set(key, [...(groups.get(key) ?? []), name]);
    }
    if (groups.size === 1) return [];
    const [first, ...rest] = [...groups.values()].sort((a, b) => b.length - a.length);
    void first;
    return rest.flat();
  }
  const read = (): Record<string, string> =>
    Object.fromEntries(
      SCRIPTS.map((s) => [
        s,
        // test-select: loads artifacts/core/skills/pr-reviewer/scripts/ci-preflight.ts, artifacts/core/skills/pr-reviewer/scripts/iter-label.ts, artifacts/core/skills/pr-reviewer/scripts/post-verdict.ts
        fs.readFileSync(path.join(SKILL_SOURCE, "scripts", `${s}.ts`), "utf8"),
      ]),
    );

  test("the three blocks are byte-identical", () => {
    const names = diverging(read());
    assert.deepEqual(names, [], `the forge-resolution block diverges in: ${names.join(", ")}`);
  });
  for (const victim of SCRIPTS)
    test(`a block edited in ${victim}.ts is reported by that script's name`, () => {
      const texts = read();
      texts[victim] = (texts[victim] as string).replace(
        "const REPO_PATTERN",
        "const REPO_PATTERN_X",
      );
      assert.deepEqual(diverging(texts), [victim]);
    });
  test("the repository pattern of the block equals the seat-brief REPO_PATTERN (R18)", () => {
    for (const [name, text] of Object.entries(read())) {
      const m = /const REPO_PATTERN = (\/.*\/);/.exec(blockOf(text));
      assert.equal(m?.[1], String(REPO_PATTERN), name);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// R6 GitLab checks
// ---------------------------------------------------------------------------------------------
describe("R6 ci-preflight on GitLab", () => {
  const preflight = (n = "7"): Run =>
    go("ci-preflight", ["--json", n], checkout({ origin: GITLAB }));

  test("each job status maps to its bucket, allow_failure turns a failure into a pass", () => {
    glMr("7");
    glJobs([
      { name: "ok", status: "success" },
      { name: "skip", status: "skipped" },
      { name: "man", status: "manual" },
      { name: "bad", status: "failed" },
      { name: "soft", status: "failed", allow_failure: true },
      { name: "cx", status: "canceled" },
      { name: "run", status: "running" },
      { name: "pend", status: "pending" },
      { name: "new", status: "created" },
    ]);
    const r = preflight();
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(bucketsOf(r), {
      ok: "pass",
      skip: "skipped",
      man: "skipped",
      bad: "fail",
      soft: "pass",
      cx: "fail",
      run: "pending",
      pend: "pending",
      new: "pending",
    });
    assert.equal(dataOf(r)["verdict_ceiling"], "REQUEST CHANGES");
  });
  test("the merge request, then the jobs and bridges of its head pipeline, with the path encoded", () => {
    glMr("7");
    glJobs([{ name: "ok", status: "success" }]);
    assert.equal(preflight().status, 0);
    assert.deepEqual(
      glabCalls().map((a) => a[3]),
      [
        `${GL}/merge_requests/7`,
        `${GL}/pipelines/55/jobs?per_page=100&page=1`,
        `${GL}/pipelines/55/jobs?per_page=100&page=2`,
        `${GL}/pipelines/55/bridges?per_page=100&page=1`,
      ],
    );
  });
  test("a second page of jobs is read", () => {
    glMr("7");
    glJobs([{ name: "one", status: "success" }], 1);
    glJobs([{ name: "two", status: "failed" }], 2);
    const r = preflight();
    assert.equal(r.status, 1);
    assert.deepEqual(bucketsOf(r), { one: "pass", two: "fail" });
  });
  test("a merge request with no head pipeline reports no checks and passes", () => {
    glMr("7", { head_pipeline: null });
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r)["checks"], []);
    assert.equal(glabCalls().length, 1);
  });
  test("a bridge takes its downstream status: failed fails, running is pending, allow_failure passes", () => {
    glMr("7");
    glJobs([{ name: "build", status: "success" }]);
    glBridges([
      { name: "child-fail", status: "failed", downstream_pipeline: { status: "failed" } },
      { name: "child-run", status: "running", downstream_pipeline: { status: "running" } },
      {
        name: "child-soft",
        status: "failed",
        allow_failure: true,
        downstream_pipeline: { status: "failed" },
      },
      { name: "no-downstream", status: "success" },
      { name: "child-skip", status: "success", downstream_pipeline: { status: "skipped" } },
    ]);
    const r = preflight();
    assert.equal(r.status, 1);
    assert.deepEqual(bucketsOf(r), {
      build: "pass",
      "child-fail": "fail",
      "child-run": "pending",
      "child-soft": "pass",
      "no-downstream": "pass",
      "child-skip": "skipped",
    });
  });
  test("a skipped job beside passing ones: overall pass, the skipped one named, exit 0", () => {
    glMr("7");
    glJobs([
      { name: "build", status: "success" },
      { name: "docs", status: "skipped" },
    ]);
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["overall"], "pass");
    assert.equal(dataOf(r)["verdict_ceiling"], "APPROVE");
    assert.deepEqual(dataOf(r)["skipped"], ["docs"]);
    assert.equal(dataOf(r)["ci_line"], "pass: 1 passed, 1 skipped (docs 1)");
  });
  test("every job skipped: overall skipped, ceiling COMMENT, exit 1, one no-check-ran finding", () => {
    glMr("7");
    glJobs([
      { name: "docs", status: "skipped" },
      { name: "deploy", status: "manual" },
    ]);
    const r = preflight();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(dataOf(r)["overall"], "skipped");
    assert.equal(dataOf(r)["verdict_ceiling"], "COMMENT");
    assert.deepEqual(rulesOf(r), ["no-check-ran"]);
  });
  test("a draft merge request names the draft when something is skipped, read from the answer already fetched", () => {
    glMr("7", { draft: true });
    glJobs([
      { name: "build", status: "success" },
      { name: "docs", status: "skipped" },
    ]);
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["draft"], true);
    assert.match(
      String(dataOf(r)["ci_line"]),
      /draft-only skips may run once the pull request is ready/,
    );
    assert.ok(glabCalls().every((a) => !a.some((x) => x.includes("isDraft"))));
    assert.equal(glabCalls().length, 4);
  });
  test("a draft merge request with nothing skipped names no draft", () => {
    glMr("7", { draft: true });
    glJobs([{ name: "build", status: "success" }]);
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["draft"], undefined);
  });
  test("all jobs successful with one failed bridge is a fail", () => {
    glMr("7");
    glJobs([
      { name: "a", status: "success" },
      { name: "b", status: "success" },
    ]);
    glBridges([{ name: "trigger", status: "success", downstream_pipeline: { status: "failed" } }]);
    const r = preflight();
    assert.equal(r.status, 1);
    assert.equal(dataOf(r)["overall"], "fail");
  });
  test("a glab failure is exit 3 with a precondition finding", () => {
    answer(glab, answerKey("GET", `${GL}/merge_requests/7`), "", 1, "401 Unauthorized");
    const r = preflight();
    assert.equal(r.status, 3);
    assert.deepEqual(rulesOf(r), ["precondition"]);
  });
});

// ---------------------------------------------------------------------------------------------
// R7 and R8 Gitea checks
// ---------------------------------------------------------------------------------------------
describe("R7 ci-preflight on Gitea", () => {
  const preflight = (extra: string[] = []): Run =>
    go("ci-preflight", ["--json", ...extra, "5"], checkout({ origin: GITEA }));

  test("each commit status maps to its bucket", () => {
    giteaPr("5");
    giteaStatuses([
      { id: 1, context: "a", status: "success" },
      { id: 2, context: "b", status: "warning" },
      { id: 3, context: "c", status: "failure" },
      { id: 4, context: "d", status: "error" },
      { id: 5, context: "e", status: "pending" },
      { id: 6, context: "f", status: "something-else" },
      { id: 7, context: "g", status: "skipped" },
      { id: 8, context: "h", status: "success", description: "Skipped" },
      { id: 9, context: "i", status: "success", description: "" },
    ]);
    const r = preflight();
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(bucketsOf(r), {
      a: "pass",
      b: "pass",
      c: "fail",
      d: "fail",
      e: "pending",
      f: "pending",
      g: "skipped",
      h: "skipped",
      i: "pass",
    });
  });
  test("a success described Skipped is skipped; a skip beside a pass keeps the verdict pass", () => {
    giteaPr("5");
    giteaStatuses([
      { id: 1, context: "ci", status: "success" },
      { id: 2, context: "docs", status: "success", description: "Skipped" },
    ]);
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["overall"], "pass");
    assert.equal(dataOf(r)["verdict_ceiling"], "APPROVE");
    assert.deepEqual(dataOf(r)["skipped"], ["docs"]);
  });
  test("every status skipped: overall skipped, ceiling COMMENT, exit 1, one no-check-ran finding", () => {
    giteaPr("5");
    giteaStatuses([
      { id: 1, context: "docs", status: "skipped" },
      { id: 2, context: "ci", status: "success", description: "Skipped" },
    ]);
    const r = preflight();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(dataOf(r)["overall"], "skipped");
    assert.equal(dataOf(r)["verdict_ceiling"], "COMMENT");
    assert.deepEqual(rulesOf(r), ["no-check-ran"]);
  });
  test("a draft pull request names the draft when something is skipped, read from the answer already fetched", () => {
    giteaPr("5", { draft: true });
    giteaStatuses([
      { id: 1, context: "ci", status: "success" },
      { id: 2, context: "docs", status: "skipped" },
    ]);
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["draft"], true);
    assert.match(
      String(dataOf(r)["ci_line"]),
      /draft-only skips may run once the pull request is ready/,
    );
    assert.ok(teaCalls().every((a) => !a.some((x) => x.includes("isDraft"))));
    assert.deepEqual(ghCalls(), []);
  });
  test("the head commit of the pull request is read, then its statuses", () => {
    giteaPr("5");
    giteaStatuses([{ id: 1, context: "a", status: "success" }]);
    assert.equal(preflight().status, 0);
    assert.deepEqual(
      teaCalls().map((a) => a[3]),
      [
        "repos/o/p/pulls/5",
        "repos/o/p/commits/abc123/statuses?page=1&limit=50",
        "repos/o/p/commits/abc123/statuses?page=2&limit=50",
      ],
    );
  });
  test("the latest status per context wins, whatever the page order: a stale pending passes", () => {
    for (const order of [
      [10, 11],
      [11, 10],
    ]) {
      giteaPr("5");
      giteaStatuses(
        order.map((id) => ({ id, context: "ci", status: id === 10 ? "pending" : "success" })),
      );
      assert.equal(preflight().status, 0, `ids in order ${order.join(",")}`);
    }
  });
  test("the latest status per context wins: a success older than a pending is pending", () => {
    for (const order of [
      [12, 11],
      [11, 12],
    ]) {
      giteaPr("5");
      giteaStatuses(
        order.map((id) => ({ id, context: "ci", status: id === 12 ? "pending" : "success" })),
      );
      const r = preflight();
      assert.equal(r.status, 1, `ids in order ${order.join(",")}`);
      assert.deepEqual(bucketsOf(r), { ci: "pending" });
    }
  });
  test("a commit with no status reports no checks and passes", () => {
    giteaPr("5");
    const r = preflight();
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r)["checks"], []);
  });
  test("a second page of statuses is read", () => {
    giteaPr("5");
    giteaStatuses(
      [{ id: 1, context: "a", status: "success" }],
      [{ id: 2, context: "b", status: "failure" }],
    );
    assert.deepEqual(bucketsOf(preflight()), { a: "pass", b: "fail" });
  });
  test("a pull request with no head commit is exit 3", () => {
    giteaPr("5", { head: {} });
    assert.equal(preflight().status, 3);
  });
});

describe("R8 --required off GitHub", () => {
  for (const [label, statuses, code] of [
    ["passing", [{ id: 1, context: "a", status: "success" }], 0],
    ["failing", [{ id: 1, context: "a", status: "failure" }], 1],
  ] as const)
    test(`Gitea ${label}: a warning finding, the exit code of the unflagged run`, () => {
      giteaPr("5");
      giteaStatuses([...statuses]);
      const cwd = checkout({ origin: GITEA });
      const plain = go("ci-preflight", ["--json", "5"], cwd);
      const flagged = go("ci-preflight", ["--json", "--required", "5"], cwd);
      assert.equal(plain.status, code);
      assert.equal(flagged.status, code);
      const warning = envelope(flagged).findings.find((f) => f.rule === "required-ignored");
      assert.equal(warning?.severity, "warning");
      assert.match(warning?.message ?? "", /GitHub only/);
      assert.equal(
        envelope(plain).findings.some((f) => f.rule === "required-ignored"),
        false,
      );
    });
  test("--required is not forwarded to glab or tea", () => {
    glMr("7");
    glJobs([]);
    assert.equal(
      go("ci-preflight", ["--json", "--required", "7"], checkout({ origin: GITLAB })).status,
      0,
    );
    assert.ok(!JSON.stringify(glabCalls()).includes("--required"));
  });
  test("no ghost read off GitHub: a pending Gitea check with --merge-state CLEAN stays pending", () => {
    giteaPr("5");
    giteaStatuses([{ id: 1, context: "a", status: "pending" }]);
    const r = go(
      "ci-preflight",
      ["--json", "--merge-state", "CLEAN", "5"],
      checkout({ origin: GITEA }),
    );
    assert.equal(r.status, 1);
    assert.equal(dataOf(r)["overall"], "pending");
    assert.deepEqual(ghCalls(), []);
  });
  test("a --checks-file ghost on a Gitea origin with no <pr>: resolved from the file, exit 0, no forge CLI", () => {
    const pending = file(
      "ghost.json",
      JSON.stringify([{ name: "ci", bucket: "pending", run: "completed/success" }]),
    );
    const r = go(
      "ci-preflight",
      ["--json", "--checks-file", pending, "--merge-state", "CLEAN"],
      checkout({ origin: GITEA }),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(bucketsOf(r)["ci"], "ghost");
    noForgeCli();
  });
});

// ---------------------------------------------------------------------------------------------
// R16 seat ticket
// ---------------------------------------------------------------------------------------------
describe("R16 --seat-ticket", () => {
  const seat = (ticket: string, branch: string, title = "A change", body = ""): Run => {
    giteaPr("5", { head: { sha: "abc123", ref: branch }, title, body });
    giteaStatuses([{ id: 1, context: "a", status: "success" }]);
    return go(
      "ci-preflight",
      ["--json", "--seat-ticket", ticket, "5"],
      checkout({ origin: GITEA }),
    );
  };
  const passes: [string, string, string, string, string][] = [
    ["branch token", "2137", "fix/2137-pr-reviewer", "t", "b"],
    ["leading zeros in the branch", "317", "feat/0317-slug", "t", "b"],
    ["the ticket at the end of the branch", "131", "fix/thing-131", "t", "b"],
    ["#N in the title", "131", "feat/other", "Fix #131", "b"],
    ["#N in the body", "131", "feat/other", "t", "Refs #131."],
    [
      "an issue URL in the body",
      "131",
      "feat/other",
      "t",
      "see https://git.example.org/o/p/issues/131",
    ],
    [
      "a spec branch whose body references the ticket",
      "2137",
      "spec/0317-pr-reviewer-forge-portability",
      "Spec",
      "Refs #2137",
    ],
    [
      "a spec branch whose title references the ticket",
      "2137",
      "spec/0317-slug",
      "Spec for #2137",
      "",
    ],
  ];
  for (const [label, ticket, branch, title, body] of passes)
    test(`passes: ${label}`, () => {
      const r = seat(ticket, branch, title, body);
      assert.equal(r.status, 0, `${r.stderr}${r.stdout}`);
    });
  const refusals: [string, string, string, string, string][] = [
    ["another ticket on the branch", "131", "feat/0130-other-thing", "t", "b"],
    ["a longer number containing the ticket", "2137", "fix/12137-x", "t", "b"],
    [
      "a spec branch: the spec id does not count",
      "317",
      "spec/0317-pr-reviewer-forge-portability",
      "Spec",
      "no reference",
    ],
    ["#N followed by a digit", "131", "feat/other", "t", "see #1310"],
    [
      "an issue URL for a longer number",
      "131",
      "feat/other",
      "t",
      "https://x.example/o/p/issues/1310",
    ],
  ];
  for (const [label, ticket, branch, title, body] of refusals)
    test(`refuses with seat-mismatch: ${label}`, () => {
      const r = seat(ticket, branch, title, body);
      assert.equal(r.status, 3, r.stderr);
      assert.deepEqual(rulesOf(r), ["seat-mismatch"]);
      assert.deepEqual(dataOf(r), { pr: "5", head_branch: branch, seat_ticket: ticket });
      assert.ok(!teaCalls().some((a) => a[3]?.includes("statuses")), "checks were queried");
    });
  test("without --seat-ticket the check does not run: the pull request is read once", () => {
    giteaPr("5", { head: { sha: "abc123", ref: "feat/unrelated" }, body: "" });
    giteaStatuses([]);
    const cwd = checkout({ origin: GITEA });
    assert.equal(go("ci-preflight", ["--json", "5"], cwd).status, 0);
    assert.equal(teaCalls().filter((a) => a[3] === "repos/o/p/pulls/5").length, 1);
  });
  test("on GitHub the head branch, title and body come from gh pr view", () => {
    answer(gh, "pr_view", JSON.stringify({ headRefName: "feat/0130-x", title: "t", body: "b" }));
    answer(gh, "pr_checks", "[]");
    const r = go("ci-preflight", ["--json", "--seat-ticket", "131", "5"]);
    assert.equal(r.status, 3);
    assert.deepEqual(rulesOf(r), ["seat-mismatch"]);
    assert.deepEqual(ghCalls(), ["pr view 5 --json headRefName,title,body"]);
  });
  test("on GitLab the source branch, title and description are read", () => {
    glMr("7", { source_branch: "spec/0317-slug", title: "Spec", description: "Refs #2137" });
    glJobs([]);
    const cwd = checkout({ origin: GITLAB });
    assert.equal(go("ci-preflight", ["--json", "--seat-ticket", "2137", "7"], cwd).status, 0);
    glMr("7", { source_branch: "feat/0130-x", title: "t", description: "" });
    const r = go("ci-preflight", ["--json", "--seat-ticket", "131", "7"], cwd);
    assert.equal(r.status, 3);
    assert.deepEqual(dataOf(r), { pr: "7", head_branch: "feat/0130-x", seat_ticket: "131" });
  });
  test("a non-numeric ticket is a usage error", () => {
    assert.equal(go("ci-preflight", ["--json", "--seat-ticket", "x1", "5"]).status, 2);
  });
});

// ---------------------------------------------------------------------------------------------
// R9, R10, R11 iter-label
// ---------------------------------------------------------------------------------------------
describe("iter-label on GitLab (R9, R11)", () => {
  const cwd = (): string => checkout({ origin: "https://gitlab.com/g/s/p.git" });
  test("a label already present: its ordinal, no write", () => {
    glMr("7", { labels: ["bug", "iter:3"] }, SUB);
    const r = go("iter-label", ["--json", "7"], cwd());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r), { iter: 3, applied: false });
    assert.equal(glabCalls().length, 1);
  });
  test("no label: the merge request is updated with add_labels, the path encoded", () => {
    glMr("7", { labels: ["bug"] }, SUB);
    const r = go("iter-label", ["--json", "7"], cwd());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r), { iter: 1, applied: true });
    assert.deepEqual(glabCalls()[1], [
      "api",
      "--hostname",
      "gitlab.com",
      `${SUB}/merge_requests/7`,
      "-X",
      "PUT",
      "-f",
      "add_labels=iter:1",
    ]);
    noGhOrTea();
  });
  test("a failed write is exit 3, data null, and the could-not-add finding", () => {
    glMr("7", { labels: [] }, SUB);
    answer(glab, answerKey("PUT", `${SUB}/merge_requests/7`), "", 1, "403 Forbidden");
    const r = go("iter-label", ["--json", "7"], cwd());
    assert.equal(r.status, 3);
    assert.equal(envelope(r).data, null);
    assert.match(messageOf(r), /could not add iter:1/);
  });
});

describe("iter-label on Gitea (R10, R11)", () => {
  const cwd = (): string => checkout({ origin: GITEA });
  const labelsKey = answerKey("GET", "repos/o/p/labels?page=1&limit=50");
  const posts = (): string[][] => teaCalls().filter((a) => a.includes("POST"));
  test("a label already present on the pull request: its ordinal, no write", () => {
    giteaPr("5", { labels: [{ name: "iter:2" }] });
    const r = go("iter-label", ["--json", "5"], cwd());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r), { iter: 2, applied: false });
    assert.equal(teaCalls().length, 1);
  });
  test("the repository label is missing: created first, then attached by name", () => {
    giteaPr("5");
    answerJson(tea, labelsKey, [{ name: "bug" }]);
    const r = go("iter-label", ["--json", "5"], cwd());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(dataOf(r), { iter: 1, applied: true });
    const [create, attach] = posts();
    assert.deepEqual(create, [
      "api",
      "--remote",
      "origin",
      "-X",
      "POST",
      "repos/o/p/labels",
      "-d",
      JSON.stringify({ name: "iter:1", color: "#ededed" }),
    ]);
    assert.deepEqual(attach, [
      "api",
      "--remote",
      "origin",
      "-X",
      "POST",
      "repos/o/p/issues/5/labels",
      "-d",
      JSON.stringify({ labels: ["iter:1"] }),
    ]);
    assert.equal(posts().length, 2);
  });
  test("the repository label exists: no creation, only the attach", () => {
    giteaPr("5");
    answerJson(tea, labelsKey, [{ name: "iter:1" }]);
    const r = go("iter-label", ["--json", "5"], cwd());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      posts().map((a) => a[5]),
      ["repos/o/p/issues/5/labels"],
    );
  });
  test("a failed attach is exit 3 with data null and the could-not-add finding", () => {
    giteaPr("5");
    answerJson(tea, labelsKey, [{ name: "iter:1" }]);
    answer(tea, answerKey("POST", "repos/o/p/issues/5/labels"), "", 1, "403");
    const r = go("iter-label", ["--json", "5"], cwd());
    assert.equal(r.status, 3);
    assert.equal(envelope(r).data, null);
    assert.match(messageOf(r), /could not add iter:1/);
  });
  test("a failed creation is exit 3 and the attach is not attempted", () => {
    giteaPr("5");
    answer(tea, answerKey("POST", "repos/o/p/labels"), "", 1, "403");
    const r = go("iter-label", ["--json", "5"], cwd());
    assert.equal(r.status, 3);
    assert.match(messageOf(r), /could not add iter:1/);
    assert.equal(posts().length, 1);
  });
});

// ---------------------------------------------------------------------------------------------
// R12, R13, R14 post-verdict
// ---------------------------------------------------------------------------------------------
describe("post-verdict on Gitea (R12, R14)", () => {
  const cwd = (): string => checkout({ origin: GITEA });
  const events: [string, string][] = [
    ["approve", "APPROVED"],
    ["request-changes", "REQUEST_CHANGES"],
    ["comment", "COMMENT"],
  ];
  for (const [event, review] of events)
    test(`distinct identities, ${event}: a formal review with event ${review}`, () => {
      const body = verdictBody();
      const r = go(
        "post-verdict",
        [
          "--json",
          "5",
          "--event",
          event,
          "--body-file",
          body,
          "--login",
          "rev",
          "--author",
          "auth",
        ],
        cwd(),
      );
      assert.equal(r.status, 0, r.stderr);
      assert.equal(dataOf(r)["rung"], "review");
      const calls = teaCalls();
      assert.equal(calls.length, 1, "--login and --author must skip every lookup");
      assert.deepEqual(calls[0]?.slice(0, 6), [
        "api",
        "--remote",
        "origin",
        "-X",
        "POST",
        "repos/o/p/pulls/5/reviews",
      ]);
      assert.deepEqual(dBody(calls[0] as string[]), {
        body: fs.readFileSync(body, "utf8"),
        event: review,
      });
    });
  test("without --login and --author the identities are read from the forge", () => {
    giteaPr("5", { user: { login: "auth" } });
    answerJson(tea, answerKey("GET", "user"), { login: "rev" });
    const r = go(
      "post-verdict",
      ["--json", "5", "--event", "approve", "--body-file", verdictBody()],
      cwd(),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      teaCalls().map((a) => a[a.indexOf("POST") === -1 ? 3 : 5]),
      ["user", "repos/o/p/pulls/5", "repos/o/p/pulls/5/reviews"],
    );
  });
  test("the same identity: an issue comment, with the header rule applied", () => {
    const body = verdictBody("## Verdict: REQUEST CHANGES");
    const r = go(
      "post-verdict",
      [
        "--json",
        "5",
        "--event",
        "request-changes",
        "--body-file",
        body,
        "--login",
        "me",
        "--author",
        "me",
      ],
      cwd(),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["rung"], "comment");
    const call = teaCalls()[0] as string[];
    assert.equal(call[5], "repos/o/p/issues/5/comments");
    assert.deepEqual(dBody(call), { body: fs.readFileSync(body, "utf8") });
  });
  test("the same identity with a wrong header exits 1 and posts nothing", () => {
    const r = go(
      "post-verdict",
      [
        "--json",
        "5",
        "--event",
        "approve",
        "--body-file",
        verdictBody("## Verdict: COMMENT"),
        "--login",
        "me",
        "--author",
        "me",
      ],
      cwd(),
    );
    assert.equal(r.status, 1);
    assert.deepEqual(rulesOf(r), ["verdict-header"]);
    assert.deepEqual(teaCalls(), []);
  });
  test("--dry-run writes nothing and shows the body as a byte count", () => {
    const body = verdictBody();
    const r = go(
      "post-verdict",
      [
        "--json",
        "5",
        "--event",
        "approve",
        "--body-file",
        body,
        "--login",
        "a",
        "--author",
        "b",
        "--dry-run",
      ],
      cwd(),
    );
    assert.equal(r.status, 0, r.stderr);
    const command = dataOf(r)["command"] as string;
    assert.match(command, /^tea api --remote origin -X POST repos\/o\/p\/pulls\/5\/reviews -d /);
    assert.ok(command.includes(`<${fs.statSync(body).size} bytes from ${body}>`));
    assert.ok(!command.includes("Looks right"), "the body text leaked into the display form");
    assert.deepEqual(teaCalls(), []);
    assert.equal(dataOf(r)["posted"], false);
  });
  test("a body over 12288 bytes exits 1 with no forge call; 12288 bytes is accepted", () => {
    const args = (size: number): string[] => [
      "--json",
      "5",
      "--event",
      "approve",
      "--body-file",
      file("big.md", "x".repeat(size)),
      "--login",
      "a",
      "--author",
      "b",
      "--dry-run",
    ];
    const over = go("post-verdict", args(12289), cwd());
    assert.equal(over.status, 1);
    assert.deepEqual(rulesOf(over), ["body-size"]);
    assert.equal(go("post-verdict", args(12288), cwd()).status, 0);
    assert.deepEqual(teaCalls(), []);
  });
  test("a refused write is exit 3 with the denied rung", () => {
    answer(tea, answerKey("POST", "repos/o/p/pulls/5/reviews"), "", 1, "403 forbidden");
    const r = go(
      "post-verdict",
      [
        "--json",
        "5",
        "--event",
        "approve",
        "--body-file",
        verdictBody(),
        "--login",
        "a",
        "--author",
        "b",
      ],
      cwd(),
    );
    assert.equal(r.status, 3);
    assert.equal(dataOf(r)["rung"] as string, "denied");
    assert.deepEqual(rulesOf(r), ["post-denied"]);
  });
});

describe("post-verdict on GitLab (R13, R14)", () => {
  const cwd = (): string => checkout({ origin: GITLAB });
  const note = `${GL}/merge_requests/7/notes`;
  test("an Approve verdict is a note at rung comment, never an approval, with no identity lookup", () => {
    const body = verdictBody("## Verdict: APPROVE");
    const r = go("post-verdict", ["--json", "7", "--event", "approve", "--body-file", body], cwd());
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["rung"], "comment");
    assert.deepEqual(glabCalls(), [
      [
        "api",
        "--hostname",
        "gitlab.example.com",
        "-X",
        "POST",
        note,
        "-f",
        `body=${fs.readFileSync(body, "utf8")}`,
      ],
    ]);
    assert.ok(
      !glabCalls()
        .flat()
        .some((a) => /approve$/.test(a)),
      "an approve endpoint was called",
    );
    noGhOrTea();
  });
  test("request-changes also posts a note, and the header must match the event", () => {
    const ok = go(
      "post-verdict",
      [
        "--json",
        "7",
        "--event",
        "request-changes",
        "--body-file",
        verdictBody("## Verdict: REQUEST CHANGES"),
      ],
      cwd(),
    );
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(glabCalls().length, 1);
    const bad = go(
      "post-verdict",
      [
        "--json",
        "7",
        "--event",
        "request-changes",
        "--body-file",
        verdictBody("## Verdict: APPROVE"),
      ],
      cwd(),
    );
    assert.equal(bad.status, 1);
    assert.deepEqual(rulesOf(bad), ["verdict-header"]);
    assert.equal(glabCalls().length, 1, "a bad header must post nothing");
  });
  test("--dry-run shows the note with the body as a byte count and posts nothing", () => {
    const r = go(
      "post-verdict",
      [
        "--json",
        "7",
        "--event",
        "comment",
        "--body-file",
        verdictBody("## Verdict: COMMENT"),
        "--dry-run",
      ],
      cwd(),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(
      dataOf(r)["command"] as string,
      new RegExp(
        `^glab api --hostname gitlab\\.example\\.com -X POST ${note.replace(/[?.]/g, "\\$&")} -f body=<\\d+ bytes from `,
      ),
    );
    assert.deepEqual(glabCalls(), []);
  });
  test("a body over 12288 bytes exits 1 with no forge call", () => {
    const r = go(
      "post-verdict",
      ["--json", "7", "--event", "comment", "--body-file", file("big.md", "x".repeat(12289))],
      cwd(),
    );
    assert.equal(r.status, 1);
    assert.deepEqual(glabCalls(), []);
  });
  test("a refused note is exit 3 with the denied rung", () => {
    answer(glab, answerKey("POST", note), "", 1, "403 Forbidden");
    const r = go(
      "post-verdict",
      ["--json", "7", "--event", "approve", "--body-file", verdictBody()],
      cwd(),
    );
    assert.equal(r.status, 3);
    assert.equal(dataOf(r)["rung"], "denied");
  });
});

// ---------------------------------------------------------------------------------------------
// R1/R23 offline seams (plan v3, rows a-g)
// ---------------------------------------------------------------------------------------------
describe("offline seams: lazy resolution, git read only where a target is needed", () => {
  const origin = (): string => checkout({ origin: GITEA });
  const emptyLogins = (): void => answer(tea, "login-list", "[]");
  const labels = (text: string): string => file("labels.json", text);
  const dry = (extra: string[], cwd: string): Run =>
    go(
      "post-verdict",
      [
        "--json",
        "5",
        "--event",
        "approve",
        "--body-file",
        verdictBody(),
        "--login",
        "a",
        "--author",
        "b",
        "--dry-run",
        ...extra,
      ],
      cwd,
    );

  test("a: ci-preflight --checks-file spawns no git and no forge CLI", () => {
    emptyLogins();
    const r = go("ci-preflight", ["--json", "--checks-file", PASS], origin());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(loggedLines(git.state), []);
    noForgeCli();
  });
  test("b: iter-label --labels-file with a label present spawns no git and no forge CLI", () => {
    emptyLogins();
    const r = go("iter-label", ["--json", "--labels-file", labels('["iter:2"]')], origin());
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["iter"], 2);
    assert.deepEqual(loggedLines(git.state), []);
    noForgeCli();
  });
  test("c: iter-label --labels-file [] --dry-run reads git and shows tea api --remote origin", () => {
    emptyLogins();
    const r = go(
      "iter-label",
      ["--json", "5", "--labels-file", labels("[]"), "--dry-run"],
      origin(),
    );
    assert.equal(r.status, 0, r.stderr);
    assert.ok(loggedLines(git.state).includes(REMOTE_READ));
    assert.match(dataOf(r)["command"] as string, /^tea api --remote origin /);
    noForgeCli();
  });
  test("d: post-verdict --login --author --forge gitea --repo --dry-run reads git, rung review", () => {
    emptyLogins();
    const r = dry(["--forge", "gitea", "--repo", "o/p"], origin());
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dataOf(r)["rung"], "review");
    assert.ok(loggedLines(git.state).includes(REMOTE_READ));
    assert.match(dataOf(r)["command"] as string, /^tea api --remote origin /);
    noForgeCli();
  });
  test("e: a URL on a host no remote names prints --login <resolved at run time> and reads no login list", () => {
    emptyLogins();
    const args = [
      "--json",
      "https://git.other.org/o/p/pulls/5",
      "--event",
      "approve",
      "--body-file",
      verdictBody(),
      "--login",
      "a",
      "--author",
      "b",
      "--dry-run",
    ];
    const r = go("post-verdict", args, origin());
    assert.equal(r.status, 0, r.stderr);
    assert.match(dataOf(r)["command"] as string, /^tea api --login <resolved at run time> /);
    noForgeCli();
  });
  test("f: outside any checkout, --forge gitea names no host: exit 2, git ran, no forge CLI", () => {
    emptyLogins();
    const r = dry(["--forge", "gitea", "--repo", "o/p"], outside);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(loggedLines(git.state).includes(REMOTE_READ));
    noForgeCli();
  });
  test("g: iter-label --dry-run --forge gitlab --repo on a gitlab.example.com origin shows glab --hostname", () => {
    emptyLogins();
    const r = go(
      "iter-label",
      [
        "--json",
        "5",
        "--labels-file",
        labels("[]"),
        "--dry-run",
        "--forge",
        "gitlab",
        "--repo",
        "g/s/p",
      ],
      checkout({ origin: GITLAB }),
    );
    assert.equal(r.status, 0, r.stderr);
    const command = dataOf(r)["command"] as string;
    assert.ok(command.startsWith("glab api --hostname gitlab.example.com "), command);
    assert.ok(command.includes(`${SUB}/merge_requests/5`), command);
    noForgeCli();
  });
});

// ---------------------------------------------------------------------------------------------
// R17, R20: the shipped skill carries the contract
// ---------------------------------------------------------------------------------------------
describe("R17 and R20 skill wiring", () => {
  const text = fs.readFileSync(path.join(SKILL_SOURCE, "SKILL.md"), "utf8");
  test("compatibility names Node 24, git, gh, and glab and tea as optional", () => {
    const line = /^compatibility: (.*)$/m.exec(text)?.[1] ?? "";
    assert.match(line, /Node[^,]*24/);
    assert.match(line, /\bgit\b/);
    assert.match(line, /\bgh\b/);
    assert.match(line, /Optional:[^.]*\bglab\b[^.]*\btea\b/);
  });
  test("step 1 passes --seat-ticket and stops on seat-mismatch", () => {
    assert.match(text, /ci-preflight\.ts[^\n]*--seat-ticket/);
    assert.match(text, /seat-mismatch[^\n]*stop, post nothing/);
  });
});
