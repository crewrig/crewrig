// crewrig-author-publish-pipelines.test.ts — the three example publication pipelines (spec 0333 R9, R10), read as files, and
// the two behaviours of `author check` that their check job relies on.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import { REPO, commitAll, disposeSandboxes, git, makeSandbox, put } from "./lib/author-rig.ts";
import { author, extension, organization } from "./lib/author-extension-rig.ts";
import { yamlLib } from "./lib/yaml-lib.ts";

afterEach(() => disposeSandboxes());

interface Step {
  readonly uses?: string;
  readonly run?: string;
  readonly env?: Record<string, string>;
  readonly with: {
    readonly ref?: string;
    readonly "fetch-depth"?: number;
    readonly "persist-credentials"?: boolean;
  };
}

/** The members of a job that the assertions read, of either forge's shape. */
interface Node {
  readonly if: string;
  readonly steps?: readonly Step[];
  readonly before_script?: readonly string[];
  readonly script?: readonly string[];
  readonly permissions?: Record<string, string>;
  readonly concurrency: Record<string, unknown>;
  readonly rules: readonly { readonly if: string }[];
  readonly resource_group?: string;
  readonly variables: Record<string, string>;
  readonly image: string;
}

interface Workflow {
  readonly on: { readonly pull_request?: unknown; readonly push: { readonly branches: string[] } };
  readonly permissions: Record<string, string>;
  readonly jobs: { readonly check: Node; readonly publish: Node };
}

const read = (rel: string): string =>
  fs.readFileSync(path.join(REPO, ...rel.split("/")), "utf8").replaceAll("\r\n", "\n");

const CHECK = 'node crewrig author check --base "origin/';
const PUBLISH = "node crewrig author publish --propose";
const BUILD = "for manifest in extensions/org/*/package.json";

interface Pipeline {
  readonly file: string;
  readonly text: string;
  readonly doc: unknown;
}

function pipeline(forge: string): Pipeline {
  const file = `templates/org-ci/${forge}-publish.yml`;
  const text = read(file);
  return { file, text, doc: yamlLib.load(text) };
}

/** The shell text of a job, in order: the `run` steps of a workflow job, or the scripts of a GitLab job. */
function shell(job: Node): string {
  if (job.steps !== undefined) {
    return job.steps.map((step) => step.run ?? "").join("\n");
  }
  return [...(job.before_script ?? []), ...(job.script ?? [])].join("\n");
}

function assertOrder(text: string, ...parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at >= 0, `missing, or out of order: ${part}`);
    from = at + part.length;
  }
}

for (const forge of ["github", "gitea"]) {
  describe(`R9: the ${forge} example`, () => {
    const { text, doc: loaded } = pipeline(forge);
    const doc = loaded as Workflow;
    const { check, publish } = doc.jobs;

    test("checks every pull request and publishes on a push to the default branch", () => {
      assert.ok("pull_request" in doc.on);
      assert.ok(doc.on.push.branches.includes("main"));
      assert.match(check.if, /github\.event_name == 'pull_request'/);
      assert.match(publish.if, /github\.event_name == 'push'/);
    });

    test("never runs two publications at once", () => {
      assert.equal(publish.concurrency.group, "crewrig-publish");
      assert.equal(publish.concurrency["cancel-in-progress"], false);
    });

    test("gives only the rights the publication needs", () => {
      assert.deepEqual(doc.permissions, { contents: "read" });
      assert.equal(check.permissions, undefined);
      assert.deepEqual(publish.permissions, { contents: "write", "pull-requests": "write" });
    });

    test("builds from the tip of the default branch, then publishes", () => {
      const checkout = publish.steps?.find((step) => /actions\/checkout/.test(step.uses ?? ""));
      assert.match(checkout?.with.ref ?? "", /default_branch/);
      assert.equal(checkout?.with["persist-credentials"], false);
      assertOrder(shell(publish), BUILD, "scripts.build", "npm run build", PUBLISH);
    });

    test("fetches the target branch and fails a skipped comparison", () => {
      const checkout = check.steps?.find((step) => /actions\/checkout/.test(step.uses ?? ""));
      assert.equal(checkout?.with["fetch-depth"], 0);
      assertOrder(shell(check), "set -o pipefail", CHECK, "grep -q '^versions: skipped'", "exit 1");
    });

    test("names no secret value and pins every action by commit", () => {
      for (const match of text.matchAll(/^\s*[A-Z_]*TOKEN:\s*(.+)$/gm)) {
        assert.match(match[1] ?? "", /^\$\{\{ (secrets\.|github\.)/);
      }
      for (const match of text.matchAll(/uses:\s*(\S+)/g)) {
        assert.match(match[1] ?? "", /@[0-9a-f]{40}$/);
      }
    });
  });
}

// i2-F3: the GitHub example sets both token variables gh reads, so an Enterprise Server host is published to as well as github.com.
describe("i2-F3: the GitHub example sets GH_ENTERPRISE_TOKEN with the same secret as GH_TOKEN", () => {
  const publishStep = (): Step => {
    const doc = pipeline("github").doc as Workflow;
    const step = doc.jobs.publish.steps?.find((item) => item.run?.includes(PUBLISH));
    assert.ok(step, "the publish step runs author publish --propose");
    return step;
  };

  test("the publish step names GH_ENTERPRISE_TOKEN", () => {
    assert.ok(
      publishStep().env?.GH_ENTERPRISE_TOKEN !== undefined,
      JSON.stringify(publishStep().env),
    );
  });

  test("GH_ENTERPRISE_TOKEN holds the same value as GH_TOKEN", () => {
    const env = publishStep().env ?? {};

    assert.equal(env.GH_ENTERPRISE_TOKEN, env.GH_TOKEN);
  });
});

describe("R9: the gitlab example", () => {
  const { text, doc } = pipeline("gitlab");
  const jobs = doc as Record<"crewrig-check" | "crewrig-publish", Node>;
  const check = jobs["crewrig-check"];
  const publish = jobs["crewrig-publish"];

  test("checks merge requests and publishes the default branch, one at a time", () => {
    assert.match(check.rules[0]?.if ?? "", /merge_request_event/);
    assert.match(publish.rules[0]?.if ?? "", /\$CI_COMMIT_BRANCH == \$CI_DEFAULT_BRANCH/);
    assert.equal(publish.resource_group, "crewrig-publish");
  });

  test("builds from the tip of the default branch, then publishes", () => {
    assertOrder(
      shell(publish),
      "git fetch",
      "$CI_DEFAULT_BRANCH",
      "git checkout",
      BUILD,
      "npm run build",
      PUBLISH,
    );
  });

  test("fetches the target branch and fails a skipped comparison", () => {
    assertOrder(shell(check), "git fetch", CHECK, "grep -q '^versions: skipped'", "exit 1");
  });

  test("names no secret value", () => {
    assert.equal(publish.variables.GITLAB_TOKEN, "$CREWRIG_PUBLISH_TOKEN");
    assert.doesNotMatch(text, /glpat-|PRIVATE-TOKEN/);
  });

  // The official `-slim` Node.js images hold no git, and both jobs run it in their own script.
  for (const name of ["crewrig-check", "crewrig-publish"] as const) {
    test(`${name} has git in its image before it calls it`, () => {
      const job = jobs[name];
      const installs = /(apt-get|apk)[^\n]*(install|add)[^\n]*\bgit\b/.test(
        (job.before_script ?? []).join("\n"),
      );

      assert.ok(!/-slim(@|$)/.test(job.image) || installs, `${job.image} has no git`);
    });
  }
});

describe("R9, R10: the three examples and their documents", () => {
  test("each names the token it needs, in the file and in the organization README", () => {
    const readme = read("templates/org-repo/README.md");
    for (const forge of ["github", "gitlab", "gitea"]) {
      assert.match(pipeline(forge).text, /CREWRIG_PUBLISH_TOKEN/, forge);
      assert.ok(readme.includes(`${forge}-publish.yml`), forge);
    }
    assert.match(readme, /CREWRIG_PUBLISH_TOKEN/);
    assert.match(readme, /merged/);
  });

  test("no command copies an example: the command modules name none of them", () => {
    const root = path.join(REPO, "scripts", "lib", "crewrig-cli");
    for (const rel of fs.readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!rel.endsWith(".ts")) continue;
      const source = fs.readFileSync(path.join(root, rel), "utf8");
      assert.doesNotMatch(source, /(github|gitlab|gitea)-publish\.yml/, rel);
    }
  });
});

describe("R9: what the check job relies on", () => {
  test("the notice of a skipped comparison is the line the pipelines look for", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("audit"));

    const run = author(sb, org, ["check"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /^versions: skipped/m);
  });

  test("a changed extension whose version did not change is refused", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("audit"));
    commitAll(sb, org);
    git(sb, org, ["checkout", "-q", "-b", "change"]);
    put(org, "extensions/org/audit/dist/index.js", "export default 1;\n");
    commitAll(sb, org, "change");

    const run = author(sb, org, ["check", "--base", "main"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /audit/);
  });
});
