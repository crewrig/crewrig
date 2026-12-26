// Replaces artifacts/library/skills/harness-curator/scripts/test.sh groups G8 (schedule-curator
// --uninstall) and G12 (setup-labels --dry-run), spec 0265 row J2. Also byte-pinned by the
// differential golden (schedule-curator-uninstall-clean, setup-labels-dry-run*); these field-level
// assertions survive a regenerated golden. Each run is `observe`d: a fresh sandbox HOME, PATH holding
// only stub tools (crontab, systemctl, launchctl, schtasks, gh, glab), so the real scheduler is unreachable.
// POSIX only.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { observe, scriptFile } from "./lib/harness-curator-observe.ts";
import type { HcCase } from "./lib/harness-curator-observe.ts";
import {
  assertNoRealState,
  python3,
  SKIP_WIN32,
  snapshotRealState,
} from "./lib/harness-curator-py.ts";
import {
  crontabStub,
  ghStub,
  glabStub,
  managerStub,
  stub,
  unameStub,
} from "./lib/harness-curator-stubs.ts";

const skip = SKIP_WIN32 ?? (python3() === undefined ? "python3 not found" : undefined);
const GOLDENS = path.join(import.meta.dirname, "fixtures", "harness-curator");
const realBefore = skip === undefined ? snapshotRealState() : {};
// observe() always runs the child with HOME inside its own os.tmpdir() sandbox; this nominal env lets
// the guard check the call log and the real state without owning the sandbox.
const nominal = { HOME: path.join(fs.realpathSync(os.tmpdir()), "hc-diff-home") };
const allCalls: string[] = [];

after(() => {
  if (skip === undefined) assertNoRealState(nominal, allCalls.join(""), realBefore);
});

const run = (c: Omit<HcCase, "name" | "tools">, name: string) => {
  const out = observe({ ...c, name, tools: ["node"] }, "entry");
  allCalls.push(out.calls);
  return out;
};
const golden = (c: string, f: string): string =>
  fs.readFileSync(path.join(GOLDENS, c, `${f}.golden`), "latin1");

describe("G8 schedule-curator", { skip }, () => {
  const stubs = [
    unameStub(),
    crontabStub(),
    ghStub(),
    managerStub("systemctl"),
    managerStub("launchctl"),
    stub("schtasks", "exit 0\n"),
  ];

  test("G8 exists: schedule-curator.ts exists", () => {
    const file = scriptFile("schedule-curator", "ts");
    assert.ok(fs.existsSync(file), `missing: ${file}`);
  });

  test("G8 uninstall: exit 0 and 'nothing to remove' or 'removed' on a clean machine", () => {
    const out = run({ script: "schedule-curator", args: ["--uninstall"], stubs }, "g8-uninstall");
    assert.equal(out.status, "0", out.stderr);
    assert.match(out.stdout + out.stderr, /nothing to remove|removed/i);
  });

  test("G8 uninstall: the clean-machine message says 'nothing to remove' on Linux and Darwin", () => {
    // The Linux cron note ('is not removed by this command') alone satisfies /removed/, so the
    // exact phrase is asserted per platform.
    for (const os of ["Linux", "Darwin"]) {
      const darwinStubs = [unameStub(os), ...stubs.slice(1)];
      const out = run(
        { script: "schedule-curator", args: ["--uninstall"], stubs: darwinStubs },
        `g8-uninstall-${os}`,
      );
      assert.equal(out.status, "0", out.stderr);
      assert.match(out.stdout + out.stderr, /nothing to remove/, os);
    }
  });

  test("G8 uninstall: any path in the message is inside the sandbox, only read-only calls", () => {
    const out = run({ script: "schedule-curator", args: ["--uninstall"], stubs }, "g8-paths");
    const text = out.stdout + out.stderr;
    for (const p of text.match(/(?:^|\s)\/[\w.\-/<>]+/g) ?? [])
      assert.match(p.trim(), /^<(?:HOME|SANDBOX|TMP)>/, `path outside the sandbox: ${p}`);
    for (const line of out.calls.split("\n").filter((l) => l !== ""))
      assert.match(line, /^crontab <-l>$/, `unexpected scheduler call: ${line}`);
  });
});

describe("G12 setup-labels --dry-run", { skip }, () => {
  const stubs = [ghStub()];
  let plan: ReturnType<typeof run>;
  const lines = (): string[] =>
    plan.stdout.split("\n").filter((l) => l.startsWith("would create: "));
  const first = (): ReturnType<typeof run> =>
    (plan ??= run(
      { script: "setup-labels", args: ["--repo", "crewrig/crewrig", "--dry-run"], stubs },
      "g12-plan",
    ));

  test("G12 plan: exit code 0 and gh never asked to create a label", () => {
    assert.equal(first().status, "0");
    assert.doesNotMatch(plan.calls, /label create/);
  });

  test("G12 plan: exactly 9 'would create:' lines", () => {
    first();
    assert.equal(lines().length, 9);
  });

  for (const [family, prefix] of [
    ["feedback", "would create: harness-feedback "],
    ["room", "would create: room:"],
    ["severity", "would create: severity:"],
  ] as const)
    test(`G12 family ${family}: at least one ${prefix.trim()} line`, () => {
      first();
      assert.ok(lines().filter((l) => l.startsWith(prefix)).length >= 1);
    });

  test("G12 line_shape: every plan line ends (color=<6hex>, description=...)", () => {
    first();
    const bad = lines().filter((l) => !/ \(color=[0-9A-Fa-f]{6}, description=.+\)$/.test(l));
    assert.deepEqual(bad, []);
  });

  for (const [label, args, goldenCase] of [
    ["usage bogus_flag", ["--bogus"], "setup-labels-bogus-argument"],
    ["usage repo_no_value", ["--repo"], "setup-labels-repo-without-value"],
  ] as const)
    test(`G12 ${label}: non-zero exit equal to the entry's usage code`, () => {
      const out = run({ script: "setup-labels", args, stubs }, `g12-${goldenCase}`);
      assert.notEqual(out.status, "0");
      assert.equal(out.status, golden(goldenCase, "status").trim());
    });
});

/** The nine labels, as the dry run prints them: the contract of the GitLab route is "the same nine" (spec 0323 R10). */
interface Label {
  name: string;
  color: string;
  description: string;
}

/** One recorded `glab api` call, read whatever the order of its flags. */
interface ApiCall {
  method: string;
  hostname: string;
  endpoint: string;
  fields: Record<string, string>;
}

function glabCalls(calls: string): ApiCall[] {
  return calls
    .split("\n")
    .filter((line) => line.startsWith("glab "))
    .map((line) => {
      const args = [...line.matchAll(/<([^>]*)>/g)].map((m) => m[1] ?? "");
      assert.equal(args[0], "api", line);
      const after = (...flags: string[]): string[] =>
        args.flatMap((arg, i) => (flags.includes(arg) ? [args[i + 1] ?? ""] : []));
      const fields = after("--raw-field", "-f", "--field", "-F").map((pair) => {
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)] as const;
      });
      return {
        method: after("--method", "-X")[0] ?? "GET",
        hostname: after("--hostname")[0] ?? "",
        endpoint: args.find((arg) => arg.startsWith("projects/")) ?? "",
        fields: Object.fromEntries(fields),
      };
    });
}

describe("R10: setup-labels on GitLab", { skip }, () => {
  const URL_ = "https://gitlab.com/acme/crewrig-config";
  const labels = (): Label[] =>
    run({ script: "setup-labels", args: ["--dry-run"], stubs: [ghStub()] }, "glab-labels")
      .stdout.split("\n")
      .flatMap((line) => {
        const m = /^would create: (\S+) \(color=([0-9A-Fa-f]{6}), description=(.+)\)$/.exec(line);
        return m === null ? [] : [{ name: m[1]!, color: m[2]!, description: m[3]! }];
      });
  const setup = (
    repo: string,
    stubs: NonNullable<HcCase["stubs"]>,
    env: Record<string, string> = {},
    extra: readonly string[] = [],
  ): ReturnType<typeof run> =>
    run(
      { script: "setup-labels", args: ["--repo", repo, ...extra], stubs, env },
      `glab-${allCalls.length}`,
    );

  test("an existing label is updated: nine PUTs carrying color and description, and gh is not called", () => {
    const out = setup(URL_, [glabStub(), ghStub()]);

    assert.equal(out.status, "0", out.stderr);
    assert.doesNotMatch(out.calls, /^gh /m);
    const calls = glabCalls(out.calls);
    const nine = labels();
    assert.equal(nine.length, 9);
    assert.equal(calls.length, 9, out.calls);
    for (const [i, label] of nine.entries()) {
      const call = calls[i]!;
      assert.equal(call.method, "PUT");
      assert.equal(call.hostname, "gitlab.com");
      const [, project, , name] = call.endpoint.split("/");
      assert.equal(project, "acme%2Fcrewrig-config", call.endpoint);
      assert.equal(decodeURIComponent(name ?? ""), label.name);
      assert.equal(call.fields["color"], `#${label.color}`);
      assert.equal(call.fields["description"], label.description);
    }
  });

  test("a missing label is created: the failed PUT is followed by a POST naming it", () => {
    const out = setup(URL_, [glabStub({ putExit: 1 })]);

    assert.equal(out.status, "0", out.stderr);
    const calls = glabCalls(out.calls);
    assert.deepEqual(
      calls.map((c) => c.method),
      labels().flatMap(() => ["PUT", "POST"]),
    );
    for (const [i, label] of labels().entries()) {
      const post = calls[2 * i + 1]!;
      assert.equal(post.endpoint, "projects/acme%2Fcrewrig-config/labels");
      assert.equal(post.hostname, "gitlab.com");
      assert.equal(post.fields["name"], label.name);
      assert.equal(post.fields["color"], `#${label.color}`);
      assert.equal(post.fields["description"], label.description);
    }
  });

  test("every label is attempted before a failure is reported: exit 2, naming the GitLab auth command", () => {
    const out = setup(URL_, [glabStub({ putExit: 1, postExit: 1 })]);

    assert.equal(out.status, "2", out.stderr);
    assert.equal(glabCalls(out.calls).length, 18, out.calls);
    for (const label of labels()) assert.ok(out.stderr.includes(label.name), label.name);
    assert.match(out.stderr, /glab auth status/);
    assert.doesNotMatch(out.stderr, /gh auth status/);
  });

  test("one label that fails both ways is reported alone, after the other eight", () => {
    const out = setup(URL_, [glabStub({ putExit: 1, postFailNth: 4 })]);

    assert.equal(out.status, "2", out.stderr);
    assert.equal(glabCalls(out.calls).length, 18);
    assert.match(out.stderr, /\b1 label\(s\) failed: room:format\b/);
  });

  test("glab absent: exit 1 naming it, and gh is not used instead", () => {
    const out = setup(URL_, [ghStub()]);

    assert.equal(out.status, "1", out.stderr);
    assert.match(out.stderr, /glab/);
    assert.equal(out.calls, "");
  });

  for (const repo of [
    "https://gitlab.acme.example/acme/crewrig-config",
    "https://GitLab.com/acme/crewrig-config",
    "https://gitlab.com/acme/crewrig-config/",
    "https://gitlab.com/acme/crewrig-config.git",
    "https://gitlab.com/acme/crewrig-config.git/",
  ]) {
    test(`${repo} is the project acme/crewrig-config, through glab`, () => {
      const out = setup(repo, [glabStub(), ghStub()]);

      assert.equal(out.status, "0", out.stderr);
      const calls = glabCalls(out.calls);
      assert.equal(calls.length, 9, out.calls);
      assert.equal(calls[0]?.hostname.toLowerCase(), new URL(repo).hostname);
      assert.ok(calls[0]?.endpoint.startsWith("projects/acme%2Fcrewrig-config/labels/"));
    });
  }

  test("a host listed in CREWRIG_GITLAB_HOSTS goes through glab; unlisted, it stays on gh", () => {
    const repo = "https://code.acme.example/acme/crewrig-config";
    const listed = setup(repo, [glabStub(), ghStub()], {
      CREWRIG_GITLAB_HOSTS: "other.example, code.acme.example",
    });
    const unlisted = setup(repo, [glabStub(), ghStub()]);

    assert.equal(listed.status, "0", listed.stderr);
    assert.equal(glabCalls(listed.calls).length, 9);
    assert.equal(glabCalls(listed.calls)[0]?.hostname, "code.acme.example");
    assert.doesNotMatch(listed.calls, /^gh /m);
    assert.equal(unlisted.status, "0", unlisted.stderr);
    assert.doesNotMatch(unlisted.calls, /^glab /m);
    assert.match(unlisted.calls, /^gh <label> <create>/m);
  });

  for (const [repo, project] of [
    ["https://gitlab.com/acme/team/crewrig-config", "acme%2Fteam%2Fcrewrig-config"],
    [
      "https://gitlab.acme.example/acme/team/sub/crewrig-config.git/",
      "acme%2Fteam%2Fsub%2Fcrewrig-config",
    ],
  ] as const) {
    test(`a subgroup (${repo}) is the whole project path, through glab`, () => {
      const out = setup(repo, [glabStub(), ghStub()]);

      assert.equal(out.status, "0", out.stderr);
      assert.doesNotMatch(out.calls, /^gh /m);
      const calls = glabCalls(out.calls);
      assert.equal(calls.length, 9, out.calls);
      for (const call of calls)
        assert.ok(call.endpoint.startsWith(`projects/${project}/labels/`), call.endpoint);
    });
  }

  test("--dry-run accepts a subgroup and contacts no forge", () => {
    const out = setup("https://gitlab.com/acme/team/crewrig-config", [glabStub(), ghStub()], {}, [
      "--dry-run",
    ]);

    assert.equal(out.status, "0", out.stderr);
    assert.equal(out.calls, "");
  });

  for (const [name, repo] of [
    ["a segment -", "https://gitlab.com/acme/team/crewrig-config/-/labels"],
    ["an empty segment", "https://gitlab.com/acme//crewrig-config"],
    ["a single segment", "https://gitlab.com/acme"],
    ["credentials", "https://user:s3cret@gitlab.com/acme/team/crewrig-config"],
  ] as const) {
    test(`a GitLab URL with ${name} exits 1 and contacts no forge`, () => {
      const out = setup(repo, [glabStub(), ghStub()]);

      assert.equal(out.status, "1", out.stdout + out.stderr);
      assert.equal(out.calls, "");
    });
  }

  test("github.com listed in CREWRIG_GITLAB_HOSTS still goes through gh", () => {
    const out = setup("https://github.com/acme/crewrig-config", [glabStub(), ghStub()], {
      CREWRIG_GITLAB_HOSTS: "github.com",
    });

    assert.equal(out.status, "0", out.stderr);
    assert.doesNotMatch(out.calls, /^glab /m);
    assert.match(out.calls, /^gh <label> <create>/m);
  });

  // PR #2584 review i1-F3: the port was dropped, so the labels went to the same host on the default port.
  for (const repo of [
    "https://gitlab.acme.example:8443/acme/crewrig-config",
    "https://gitlab.com:8443/acme/crewrig-config",
  ]) {
    for (const extra of [[], ["--dry-run"]]) {
      test(`${[repo, ...extra].join(" ")} exits 1 naming the port and contacts no forge`, () => {
        const out = setup(repo, [glabStub(), ghStub()], {}, extra);

        assert.equal(out.status, "1", out.stdout + out.stderr);
        assert.match(out.stderr, /\b8443\b/);
        assert.equal(out.calls, "");
      });
    }
  }

  test("an explicit :443 is the default port: accepted, with the bare host given to glab", () => {
    const out = setup("https://gitlab.com:443/acme/crewrig-config", [glabStub(), ghStub()]);

    assert.equal(out.status, "0", out.stderr);
    const calls = glabCalls(out.calls);
    assert.equal(calls.length, 9, out.calls);
    for (const call of calls) assert.equal(call.hostname, "gitlab.com");
  });

  test("--dry-run prints the plan and contacts no forge, gh or glab", () => {
    const out = setup(URL_, [glabStub(), ghStub()], {}, ["--dry-run"]);

    assert.equal(out.status, "0", out.stderr);
    assert.equal(out.stdout.split("\n").filter((l) => l.startsWith("would create: ")).length, 9);
    assert.equal(out.calls, "");
  });

  for (const repo of ["acme/crewrig-config", "https://github.com/acme/crewrig-config"]) {
    test(`${repo} keeps going through gh`, () => {
      const out = setup(repo, [glabStub(), ghStub()]);

      assert.equal(out.status, "0", out.stderr);
      assert.doesNotMatch(out.calls, /^glab /m);
      assert.equal(out.calls.split("\n").filter((l) => /^gh <label> <create>/.test(l)).length, 9);
    });
  }
});
