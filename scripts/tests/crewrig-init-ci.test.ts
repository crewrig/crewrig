// crewrig-init-ci.test.ts — the CI pipeline that `crewrig init` scaffolds (spec 0314 R14, R15, R20, R21, R22, R24).
//
// Which pipeline: `--ci` when given, else the forge detected from the host of the `origin` remote. The two shipped
// files under templates/org-ci/ are then read for the properties of R22. No network: the entry point runs from the
// checkout in a template copy, under a temporary HOME with GIT_* scrubbed.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { load } from "js-yaml";
import { pinDefects, replace, suite } from "./lib/framework-release-workflows-kit.ts";
import { RECORDER_SKIP, recordingGit } from "./lib/git-recorder.ts";
import {
  PIPELINES,
  assertScaffold,
  git,
  runInit,
  templateOnlyDir,
  withOrigin,
  type Pipeline,
} from "./lib/init-scaffold.ts";
import {
  NO_TYPELESS_WARNING,
  REPO,
  snapshot,
  trackRigs,
  type Rig,
  type RunResult,
} from "./lib/launcher-rig.ts";

const rigs = trackRigs();
const FEEDBACK = "https://github.com/acme/crewrig-config";
const EXPLICIT = ["--feedback-repo", FEEDBACK];
const FORGES = ["github", "gitlab"] as const;

/** A run of `init` in a fresh template copy whose `origin` is `origin` (undefined: no git repository). */
async function init(
  origin: string | undefined,
  args: readonly string[],
): Promise<{ rig: Rig; dir: string; run: RunResult }> {
  const rig = rigs.make();
  const dir = templateOnlyDir(rig);
  if (origin !== undefined) withOrigin(rig, dir, origin);
  const run = await runInit(rig, dir, args);
  return { rig, dir, run };
}

/** R21: the output names the file written, or says that none was and, after a detection, names `--ci`. */
function assertMessage(out: string, pipeline: Pipeline, fromDetection: boolean): void {
  for (const forge of FORGES) {
    assert.equal(
      out.includes(PIPELINES[forge].rel),
      forge === pipeline,
      `${PIPELINES[forge].rel} is named iff it was written: ${out}`,
    );
  }
  if (pipeline !== "none") return;
  assert.match(out, /no CI pipeline was scaffolded/i);
  if (fromDetection) assert.match(out, /--ci\b/, "a detected 'none' names --ci");
  else assert.doesNotMatch(out, /--ci\b/, "an explicit 'none' does not");
}

describe("R15 and R24: the listing for each pipeline, by detection and by --ci", () => {
  const detected: Array<[Pipeline, string]> = [
    ["github", "git@github.com:acme/cfg.git"],
    ["gitlab", "git@gitlab.com:acme/cfg.git"],
    ["none", "https://git.acme.example/acme/cfg"],
  ];
  for (const [pipeline, origin] of detected) {
    test(`${pipeline} by detection`, async () => {
      const { dir, run } = await init(origin, EXPLICIT);

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, FEEDBACK, { pipeline });
      assertMessage(run.out, pipeline, true);
    });
  }

  for (const pipeline of ["github", "gitlab", "none"] as const) {
    test(`${pipeline} by --ci, with no repository at all`, async () => {
      const { dir, run } = await init(undefined, [...EXPLICIT, "--ci", pipeline]);

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, FEEDBACK, { pipeline });
      assertMessage(run.out, pipeline, false);
    });
  }
});

describe("R21: --ci decides over a contrary origin", () => {
  const cases: Array<[Pipeline, string, string]> = [
    ["gitlab", "https://github.com/acme/cfg", "https://github.com/acme/cfg"],
    ["github", "https://gitlab.com/acme/cfg", "https://gitlab.com/acme/cfg"],
    ["none", "https://github.com/acme/cfg", "https://github.com/acme/cfg"],
  ];
  for (const [pipeline, origin, feedback] of cases) {
    test(`--ci ${pipeline} with origin ${origin}; feedback_repo still comes from the origin`, async () => {
      const { dir, run } = await init(origin, ["--ci", pipeline]);

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, feedback, { pipeline });
      assertMessage(run.out, pipeline, false);
    });
  }
});

describe("R14: a bad --ci exits 2 and writes nothing", () => {
  const cases: Array<[string, string[]]> = [
    ["an unknown value", ["--ci", "zz-circle-ci"]],
    ["a value in another case", ["--ci", "GitHub"]],
    ["an empty value", ["--ci", ""]],
    ["a missing value", ["--ci"]],
    ["the same option twice", ["--ci", "github", "--ci", "github"]],
    ["two different values", ["--ci", "github", "--ci", "gitlab"]],
    ["the equals form", ["--ci=github"]],
    ["an option taken as the value", ["--ci", "--feedback-repo"]],
  ];
  for (const [name, args] of cases) {
    test(name, async () => {
      const rig = rigs.make();
      const dir = templateOnlyDir(rig);
      withOrigin(rig, dir, FEEDBACK);
      const before = snapshot(rig.root);

      const run = await runInit(rig, dir, args);

      assert.equal(run.code, 2, run.out);
      assert.deepEqual(snapshot(rig.root), before, "nothing is written");
      assert.ok(!run.out.includes("zz-circle-ci"), `the value is echoed: ${run.out}`);
    });
  }

  test("a refusal of R14 is still a refusal with --ci: code 1, nothing written", async () => {
    const rig = rigs.make();
    const dir = templateOnlyDir(rig);
    fs.writeFileSync(path.join(dir, "crewrig.config.toml"), "# mine\n");
    const before = snapshot(rig.root);

    const run = await runInit(rig, dir, ["--ci", "github"]);

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(snapshot(rig.root), before);
  });
});

describe("R21: detection from the origin, with an explicit --feedback-repo", () => {
  // A path no message would print on its own, so "never printed" cannot pass by accident.
  const P = "zorg/pipeline-probe";
  const forms: Array<[Pipeline, string]> = [
    ["github", `https://github.com/${P}`],
    ["github", `https://www.github.com/${P}`],
    ["github", `HTTPS://GitHub.COM/${P}`],
    ["github", `http://github.com/${P}`],
    ["github", `ssh://git@github.com/${P}.git`],
    ["github", `ssh://git@github.com:22/${P}.git`],
    ["github", `git@github.com:${P}.git`],
    ["github", `github.com:${P}.git`],
    ["github", `git@GitHub.com:${P}.git`],
    ["github", `https://x-access-token:s3cretPASS@github.com/${P}.git`],
    ["gitlab", `https://gitlab.com/${P}`],
    ["gitlab", `https://GitLab.com/${P}`],
    ["gitlab", `http://gitlab.acme.example/${P}`],
    ["gitlab", `ssh://git@gitlab.acme.example:2222/${P}.git`],
    ["gitlab", `git@gitlab.com:${P}.git`],
    ["gitlab", `gitlab.acme.example:${P}`],
    ["gitlab", `https://gitlab.com/zorg/team/pipeline-probe.git`],
    ["gitlab", `git@gitlab.com:zorg/team/pipeline-probe.git`],
    ["gitlab", `https://oauth2:tok3nSECRET@gitlab.com/${P}.git`],
    ["none", `https://git.acme.example/${P}`],
    ["none", `git@git.acme.example:${P}.git`],
    ["none", `https://github.com.evil.example/${P}`],
    ["none", `https://evilgithub.com/${P}`],
    ["none", `https://notgitlab.com/${P}`],
    ["none", `https://gitlabhost.example/${P}`],
    ["none", `https://my-gitlab.example.com/${P}`],
    ["none", `https://git.acme.example/gitlab.com/${P}`],
    ["none", `https://github.com@git.acme.example/${P}`],
    ["none", `git://github.com/${P}.git`],
    ["none", `file:///srv/git/${P}`],
    ["none", `/srv/git/${P}`],
  ];
  for (const [pipeline, origin] of forms) {
    test(`${origin} gives ${pipeline}`, async () => {
      const { dir, run } = await init(origin, EXPLICIT);

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, FEEDBACK, { pipeline });
      assertMessage(run.out, pipeline, true);
      for (const secret of [origin, "pipeline-probe", "s3cretPASS", "tok3nSECRET"]) {
        assert.ok(!run.out.includes(secret), `the origin is printed (${secret}): ${run.out}`);
      }
    });
  }

  const absent: Array<[string, (rig: Rig, dir: string) => Record<string, string> | void]> = [
    ["no git repository", () => {}],
    [
      "a repository with no origin",
      (rig, dir) => {
        git(rig, dir, ["init", "-q"]);
        git(rig, dir, ["remote", "add", "upstream", "https://github.com/acme/cfg"]);
      },
    ],
    [
      "a failing git command",
      (_rig, dir) => {
        fs.mkdirSync(path.join(dir, ".git"));
      },
    ],
    [
      "git not installed",
      (rig, dir) => {
        withOrigin(rig, dir, "https://github.com/acme/cfg");
        const empty = fs.mkdtempSync(path.join(rig.root, "no-git-"));
        return { PATH: empty, Path: empty };
      },
    ],
  ];
  for (const [name, arrange] of absent) {
    test(`${name} gives none, which is not a refusal`, async () => {
      const rig = rigs.make();
      const dir = templateOnlyDir(rig);
      const env = arrange(rig, dir) ?? {};

      const run = await runInit(rig, dir, EXPLICIT, { env });

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, FEEDBACK);
      assertMessage(run.out, "none", true);
    });
  }

  test("a subgroup origin with no --feedback-repo gives the feedback repository and the GitLab pipeline", async () => {
    const { dir, run } = await init("git@gitlab.com:acme/team/cfg.git", []);

    assert.equal(run.code, 0, run.out);
    assertScaffold(dir, "https://gitlab.com/acme/team/cfg", { pipeline: "gitlab" });
  });

  const origin = "https://code.acme.example/acme/team/cfg";
  const listed: Array<[string, string, string[], Pipeline, string | undefined]> = [
    [
      "a listed host gives the GitLab pipeline",
      origin,
      [],
      "gitlab",
      "x.example, Code.ACME.example",
    ],
    [
      "--ci github wins over a listed host",
      origin,
      ["--ci", "github"],
      "github",
      "code.acme.example",
    ],
    ["--ci none wins over a listed host", origin, ["--ci", "none"], "none", "code.acme.example"],
    [
      "github.com in CREWRIG_GITLAB_HOSTS still gives GitHub",
      "https://github.com/acme/cfg",
      [],
      "github",
      "github.com",
    ],
    [
      "www.github.com in CREWRIG_GITLAB_HOSTS still gives GitHub",
      "https://www.github.com/acme/cfg",
      [],
      "github",
      "www.github.com",
    ],
    ["without the variable the same host gives none", origin, [], "none", undefined],
  ];
  for (const [name, url, args, pipeline, hosts] of listed) {
    test(name, async () => {
      const rig = rigs.make();
      const dir = templateOnlyDir(rig);
      withOrigin(rig, dir, url);

      const run = await runInit(rig, dir, [...EXPLICIT, ...args], {
        env: { CREWRIG_GITLAB_HOSTS: hosts },
      });

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, FEEDBACK, { pipeline });
    });
  }
});

describe("R14 and R21: the origin is read once at most", { skip: RECORDER_SKIP }, () => {
  const cases: Array<[string, string[], number]> = [
    ["neither option: one read serves the feedback repository and the detection", [], 1],
    ["--feedback-repo alone: read for the detection", EXPLICIT, 1],
    ["--ci alone: read for the feedback repository", ["--ci", "gitlab"], 1],
    ["both options: never read", [...EXPLICIT, "--ci", "gitlab"], 0],
  ];
  for (const [name, args, expected] of cases) {
    test(name, async () => {
      const rig = rigs.make();
      const dir = templateOnlyDir(rig);
      withOrigin(rig, dir, "https://github.com/acme/cfg");
      const recorder = recordingGit(rig.root);

      const run = await runInit(rig, dir, args, { env: recorder.env });

      assert.equal(run.code, 0, run.out);
      assert.equal(recorder.calls().length, expected, recorder.calls().join("; "));
      for (const call of recorder.calls()) assert.equal(call, "remote get-url origin");
    });
  }

  test("a refused directory never reaches git", async () => {
    const rig = rigs.make();
    const dir = templateOnlyDir(rig);
    withOrigin(rig, dir, "https://github.com/acme/cfg");
    fs.writeFileSync(path.join(dir, "notes.txt"), "mine");
    const recorder = recordingGit(rig.root);

    const run = await runInit(rig, dir, [], { env: recorder.env });

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(recorder.calls(), []);
  });
});

describe("R20: a failed run removes the pipeline file and its directories", () => {
  /**
   * A preload that fails the write of crewrig.config.toml, which R15 makes the last write, after recording whether
   * the pipeline was there by then: the failure therefore comes after the pipeline, whatever order the steps have.
   */
  function failingLastWrite(rig: Rig, pipeline: string): { preload: string; marker: string } {
    const dir = rig.newDir("preload");
    const marker = path.join(dir, "seen");
    const preload = path.join(dir, "fail.mjs");
    fs.writeFileSync(
      preload,
      `import fs from "node:fs";
import path from "node:path";
const real = fs.writeFileSync;
fs.writeFileSync = (file, ...rest) => {
  if (path.basename(String(file)) !== "crewrig.config.toml") return real(file, ...rest);
  real(${JSON.stringify(marker)}, String(fs.existsSync(${JSON.stringify(pipeline)})));
  throw new Error("injected: no space left on device");
};
`,
    );
    return { preload, marker };
  }

  for (const forge of FORGES) {
    test(`${forge}: nothing of the run remains, and a rerun is a first run`, async () => {
      const rig = rigs.make();
      const dir = templateOnlyDir(rig);
      fs.writeFileSync(path.join(dir, ".gitignore"), "mine\n");
      const before = snapshot(dir);
      const { preload, marker } = failingLastWrite(
        rig,
        path.join(dir, ...PIPELINES[forge].rel.split("/")),
      );

      const failed = await runInit(rig, dir, [...EXPLICIT, "--ci", forge], {
        nodeArgs: [NO_TYPELESS_WARNING, "--import", pathToFileURL(preload).href],
      });
      const afterFailure = snapshot(dir);
      const again = await runInit(rig, dir, [...EXPLICIT, "--ci", forge]);

      assert.equal(failed.code, 1, failed.out);
      assert.match(failed.out, /injected/);
      assert.equal(fs.readFileSync(marker, "utf8"), "true", "the pipeline had been written");
      assert.deepEqual(afterFailure, before, "the file, .github/ and everything else are gone");
      assert.equal(again.code, 0, again.out);
      assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), "mine\n");
      assert.ok(fs.existsSync(path.join(dir, PIPELINES[forge].rel)));
    });
  }
});

// ------------------------------------------------------------------------------------ R22: the two shipped files

const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), "utf8");
const GITHUB = read(PIPELINES.github.source);
const GITLAB = read(PIPELINES.gitlab.source);

interface GitHubStep {
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  "continue-on-error"?: unknown;
}
interface GitHubDoc {
  on?: Record<string, { branches?: string[] } | null>;
  permissions?: unknown;
  jobs?: Record<
    string,
    { permissions?: unknown; if?: string; "continue-on-error"?: unknown; steps?: GitHubStep[] }
  >;
}

function githubDefects(text: string): string[] {
  const out = pinDefects(text);
  const doc = load(text) as GitHubDoc;
  const on = doc.on ?? {};
  if (JSON.stringify(Object.keys(on).sort()) !== '["pull_request","push"]') out.push("triggers");
  if (JSON.stringify(on["push"]?.branches) !== '["main","master"]') out.push("push branches");
  if (JSON.stringify(on["pull_request"] ?? null) !== "null") out.push("pull_request is filtered");
  if (!/#.*default branch.*\n(\s*#.*\n)*\s*branches:/.test(text))
    out.push("no comment about the default branch");
  if (JSON.stringify(doc.permissions) !== '{"contents":"read"}') out.push("permissions");
  const jobs = Object.values(doc.jobs ?? {});
  if (jobs.some((j) => j.permissions !== undefined)) out.push("a job widens permissions");
  if (/secrets\.|github\.token|GITHUB_TOKEN/.test(text)) out.push("reads a secret");
  if (jobs.some((j) => j.if !== undefined || j["continue-on-error"] !== undefined))
    out.push("the job can be skipped or ignored");
  const steps = jobs.flatMap((j) => j.steps ?? []);
  if (steps.some((s) => s.if !== undefined || s["continue-on-error"] !== undefined))
    out.push("a step can be skipped or ignored");
  const runs = steps.flatMap((s) => (s.run === undefined ? [] : [s.run.trim()]));
  if (JSON.stringify(runs) !== '["node crewrig build","node crewrig author check"]')
    out.push("run steps");
  const action = (name: string): GitHubStep[] =>
    steps.filter((s) => s.uses?.startsWith(`${name}@`) === true);
  if (action("actions/checkout")[0]?.with?.["persist-credentials"] !== false)
    out.push("checkout persists its credentials");
  if (action("actions/setup-node")[0]?.with?.["package-manager-cache"] !== false)
    out.push("setup-node may cache packages");
  if (action("actions/setup-node")[0]?.with?.["cache"] !== undefined) out.push("setup-node caches");
  const caches = action("actions/cache");
  if (caches.length !== 1) out.push("not exactly one cache");
  if (caches[0]?.with?.["path"] !== "~/.crewrig/versions") out.push("cache path");
  if (!String(caches[0]?.with?.["key"]).includes("hashFiles('crewrig.pin.json')"))
    out.push("cache key");
  return out;
}

const nodeOfGitHub = (text: string): string =>
  String(
    Object.values((load(text) as GitHubDoc).jobs ?? {})
      .flatMap((j) => j.steps ?? [])
      .find((s) => s.uses?.startsWith("actions/setup-node@"))?.with?.["node-version"],
  );

interface Rule {
  if?: string;
  when?: string;
}
interface GitLabJob {
  image?: string;
  script?: string[];
  cache?: { key?: { files?: string[] }; paths?: string[] };
  [key: string]: unknown;
}
type GitLabDoc = Record<string, unknown> & {
  workflow?: { rules?: Rule[] };
  variables?: Record<string, unknown>;
};

/** `workflow:rules` as GitLab evaluates them, for the few operators this file may use; anything else throws. */
function starts(rules: readonly Rule[], vars: Readonly<Record<string, string>>): boolean {
  const value = (token: string): string | undefined => {
    if (/^"[^"]*"$/.test(token)) return token.slice(1, -1);
    if (/^\$[A-Z_]+$/.test(token)) return vars[token.slice(1)];
    throw new Error(`unsupported expression: ${token}`);
  };
  const holds = (expression: string): boolean =>
    expression.split("&&").every((term) => {
      const [left, right, rest] = term.split("==").map((part) => part.trim());
      if (rest !== undefined) throw new Error(`unsupported expression: ${term}`);
      if (right === undefined) return Boolean(value(left ?? ""));
      return value(left ?? "") === value(right);
    });
  const hit = rules.find((rule) => rule.if === undefined || holds(rule.if));
  return hit !== undefined && hit.when !== "never";
}

const GITLAB_CASES: Array<[string, Record<string, string>, boolean]> = [
  ["a merge request", { CI_PIPELINE_SOURCE: "merge_request_event" }, true],
  [
    "a push to the default branch",
    { CI_PIPELINE_SOURCE: "push", CI_COMMIT_BRANCH: "trunk", CI_DEFAULT_BRANCH: "trunk" },
    true,
  ],
  [
    "a push to a branch with an open merge request",
    {
      CI_PIPELINE_SOURCE: "push",
      CI_COMMIT_BRANCH: "feat",
      CI_DEFAULT_BRANCH: "trunk",
      CI_OPEN_MERGE_REQUESTS: "a/b!1",
    },
    false,
  ],
  [
    "a push to the default branch that has an open merge request",
    {
      CI_PIPELINE_SOURCE: "push",
      CI_COMMIT_BRANCH: "trunk",
      CI_DEFAULT_BRANCH: "trunk",
      CI_OPEN_MERGE_REQUESTS: "a/b!1",
    },
    false,
  ],
];

const jobsOf = (doc: GitLabDoc): GitLabJob[] =>
  Object.entries(doc)
    .filter(([key]) => !["workflow", "variables", "default", "stages", "include"].includes(key))
    .map(([, job]) => job as GitLabJob);

function gitlabDefects(text: string): string[] {
  const out: string[] = [];
  const doc = load(text) as GitLabDoc;
  const rules = doc.workflow?.rules ?? [];
  for (const [name, vars, expected] of GITLAB_CASES) {
    if (starts(rules, vars) !== expected) out.push(`workflow: ${name}`);
  }
  if (doc["include"] !== undefined) out.push("include");
  if (doc.variables !== undefined) out.push("declared variables");
  const jobs = jobsOf(doc);
  if (jobs.length !== 1) return [...out, "not exactly one job"];
  const job = jobs[0] as GitLabJob;
  for (const key of ["rules", "only", "except", "when", "allow_failure", "variables"]) {
    if (job[key] !== undefined) out.push(`job ${key}`);
  }
  if (!/^node:24\.\d+\.\d+-slim@sha256:[0-9a-f]{64}$/.test(job.image ?? "")) out.push("image pin");
  if (!/^\s*image:\s*\S+\s+#\s*24\.\d+\.\d+/m.test(text)) out.push("image version comment");
  const script = job.script ?? [];
  const command = /^HOME="\$CI_PROJECT_DIR\/([\w.-]+)" node crewrig build$/.exec(script[0] ?? "");
  const check = `HOME="$CI_PROJECT_DIR/${command?.[1]}" node crewrig author check`;
  if (script.length !== 2 || command === null || script[1] !== check) out.push("script");
  if (JSON.stringify(job.cache?.paths) !== JSON.stringify([`${command?.[1]}/.crewrig/versions/`])) {
    out.push("cache paths");
  }
  if (JSON.stringify(job.cache?.key?.files) !== '["crewrig.pin.json"]') out.push("cache key");
  return out;
}

const nodeOfGitLab = (text: string): string =>
  /image:\s*node:(\d+\.\d+\.\d+)-/.exec(text)?.[1] ?? "no image";

suite("R22: the GitHub pipeline", GITHUB, githubDefects, [
  ["pull_request_target", replace("  pull_request:", "  pull_request_target:"), "triggers"],
  ["a tag instead of a SHA", replace("@3d3c42e5aac5ba805825da76410c181273ba90b1", "@v7"), "unpin"],
  ["a write permission", replace("contents: read", "contents: write"), "permissions"],
  ["persisted credentials", replace("persist-credentials: false", "x: 1"), "credentials"],
  ["another cached path", replace("~/.crewrig/versions", "~/.npm"), "cache path"],
  [
    "an ignored failure",
    replace("run: node crewrig build", "run: node crewrig build || true"),
    "run steps",
  ],
  ["no author check", replace("run: node crewrig author check", "run: exit 0"), "run steps"],
  ["an ignored check", replace("author check\n", "author check || true\n"), "run steps"],
  ["a strict check", replace("author check\n", "author check --strict\n"), "run steps"],
]);

suite("R22: the GitLab pipeline", GITLAB, gitlabDefects, [
  [
    "a second pipeline for an open merge request",
    replace("when: never", "when: always"),
    "open merge",
  ],
  ["a floating image", (t) => t.replace(/@sha256:[0-9a-f]{64}/, ""), "image pin"],
  [
    "the runner's home moved for the whole job",
    replace('HOME="$CI_PROJECT_DIR/.crewrig-home" ', ""),
    "script",
  ],
  [
    "another cached path",
    replace("paths: [.crewrig-home/.crewrig/versions/]", "paths: [.]"),
    "cache paths",
  ],
  [
    "a declared token",
    replace("workflow:", "variables:\n  API_TOKEN: x\n\nworkflow:"),
    "variables",
  ],
  [
    "no author check",
    replace('    - HOME="$CI_PROJECT_DIR/.crewrig-home" node crewrig author check\n', ""),
    "script",
  ],
  ["an ignored check", replace("author check\n", "author check || true\n"), "script"],
  ["a strict check", replace("author check\n", "author check --strict\n"), "script"],
  [
    "the check without the job's home",
    replace(
      'HOME="$CI_PROJECT_DIR/.crewrig-home" node crewrig author check',
      "node crewrig author check",
    ),
    "script",
  ],
]);

describe("R22: one exact Node.js 24 version, the same in both files", () => {
  test("GitHub's node-version equals the version of the GitLab image", () => {
    assert.match(nodeOfGitHub(GITHUB), /^24\.\d+\.\d+$/);
    assert.equal(nodeOfGitLab(GITLAB), nodeOfGitHub(GITHUB));
  });
});
