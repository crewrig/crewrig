// crewrig-author-publish-tools.test.ts — how `author publish` reaches the forge tools (spec 0333 R4, R6): the real spawner
// against stand-in executables named gh, glab and tea (a link or a copy of the Node.js binary, which Windows also finds with
// no shell), a whole run through the real entry over those stand-ins, the output shapes the adapters read, and the
// authentication git receives.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import {
  forgeClient,
  redact,
  spawnTool,
  type ForgeTarget,
  type ToolRun,
  type ToolRunner,
} from "../lib/crewrig-cli/author/extensions/forge-tools.ts";
import * as forgeTools from "../lib/crewrig-cli/author/extensions/forge-tools.ts";
import type { PublicationPlace } from "../lib/crewrig-cli/author/extensions/declarations.ts";
import * as propose from "../lib/crewrig-cli/author/extensions/propose.ts";
import { authEnvironment } from "../lib/crewrig-cli/author/extensions/propose.ts";
import { remoteLocation, type RemoteLocation } from "../lib/crewrig-cli/forge.ts";
import {
  NODE_FLAGS,
  WINDOWS,
  childEnv,
  disposeSandboxes,
  git,
  makeSandbox,
  type Sandbox,
} from "./lib/author-rig.ts";
import { versionRoot } from "./lib/author-extension-rig.ts";
import { emptyForge, type FakeForge } from "./lib/fake-publication-forge.ts";
import {
  BRANCH,
  PLACES,
  assetDigest,
  branchLock,
  lockDigests,
  makeWorld,
  type ForgeName,
} from "./lib/publication-rig.ts";

afterEach(() => disposeSandboxes());

const TOOLS = ["gh", "glab", "tea"] as const;

/** The preload of a stand-in: it acts only when Node.js was started under a tool's name, so git and the command are untouched. */
const PRELOAD = `
import fs from "node:fs";
import path from "node:path";

const tool = path.basename(process.argv0).replace(/\\.exe$/i, "");
if (["gh", "glab", "tea"].includes(tool)) {
  // Node.js resolves the first argument as a script path; no vector of the command begins with a path.
  const args = process.argv.length > 1 ? [path.basename(process.argv[1]), ...process.argv.slice(2)] : [];
  const stateFile = process.env.FAKE_FORGE_STATE;
  let run;
  if (stateFile === undefined) {
    const stdout = JSON.stringify({
      tool,
      args,
      cwd: fs.realpathSync(process.cwd()),
      entries: fs.readdirSync("."),
      stdin: fs.readFileSync(0, "utf8"),
      prompt: process.env.GH_PROMPT_DISABLED,
      lcAll: process.env.LC_ALL ?? null,
      ghHost: process.env.GH_HOST ?? null,
      gitlabHost: process.env.GITLAB_HOST ?? null,
      ghEnterpriseToken: process.env.GH_ENTERPRISE_TOKEN !== undefined,
      gitlabToken: process.env.GITLAB_TOKEN !== undefined,
      glabCheckUpdate: process.env.GLAB_CHECK_UPDATE ?? null,
      glabTelemetry: process.env.GLAB_SEND_TELEMETRY ?? null,
      ghUpdateNotifier: process.env.GH_NO_UPDATE_NOTIFIER ?? null,
    });
    run = { status: 3, stdout, stderr: "to stderr" };
  } else {
    const { answer } = await import(process.env.FAKE_FORGE_MODULE);
    const forge = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    run = answer(forge, tool, args);
    fs.writeFileSync(stateFile, JSON.stringify(forge));
  }
  fs.writeSync(1, run.stdout);
  fs.writeSync(2, run.stderr);
  process.exit(run.status);
}
`;

/** Put gh, glab and tea on the sandbox's bin and return the variables that make Node.js act as them. */
function standIns(sb: Sandbox): Record<string, string> {
  for (const tool of TOOLS) {
    const target = path.join(sb.bin, WINDOWS ? `${tool}.exe` : tool);
    if (!WINDOWS) fs.symlinkSync(process.execPath, target);
    else {
      try {
        fs.linkSync(process.execPath, target);
      } catch {
        fs.copyFileSync(process.execPath, target);
      }
    }
  }
  const preload = path.join(sb.dir("preload"), "stand-in.mjs");
  fs.writeFileSync(preload, PRELOAD);
  const fake = path.join(import.meta.dirname, "lib", "fake-publication-forge.ts");
  return {
    NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
    FAKE_FORGE_MODULE: pathToFileURL(fake).href,
  };
}

describe("R4: the spawner", () => {
  test("arguments arrive verbatim, with no shell, stdin closed, prompts off, in a new empty directory", () => {
    const sb = makeSandbox();
    const env = childEnv(sb, standIns(sb));
    const words = [
      "api",
      "a b",
      'say "x"',
      "repos/a/b?per_page=100&page=2",
      "%PATH%",
      "$HOME",
      "l1\nl2",
    ];

    const run = spawnTool("gh", words, env);

    assert.equal(run.missing, false);
    assert.equal(run.status, 3, run.stderr);
    assert.match(run.stderr, /to stderr/);
    const seen = JSON.parse(run.stdout) as Record<string, unknown>;
    assert.deepEqual(seen.args, words);
    assert.deepEqual(seen.entries, []);
    assert.equal(seen.stdin, "");
    assert.equal(seen.prompt, "1");
    assert.ok(!fs.existsSync(String(seen.cwd)), "the directory is removed");
  });

  test("a tool that is not on PATH is reported as missing", () => {
    const sb = makeSandbox();

    const run = spawnTool("glab", ["api"], childEnv(sb, { PATH: sb.bin }));

    assert.equal(run.missing, true);
  });
});

describe("R1 to R6: a run through the real entry, over stand-in executables", () => {
  for (const place of Object.keys(PLACES) as ForgeName[]) {
    test(`${place}: published, locked and proposed from the manifest-only archive`, () => {
      const world = makeWorld({ place });
      const stateFile = path.join(world.sb.root, "forge.json");
      fs.writeFileSync(stateFile, JSON.stringify(emptyForge()));
      const env = childEnv(world.sb, {
        ...standIns(world.sb),
        FAKE_FORGE_STATE: stateFile,
        // A variable the entry strips: the run must not depend on it (plan review v1-F2).
        CREWRIG_PUBLISH_TOKEN: "t0ken-of-the-job",
        GH_TOKEN: "t0ken-of-the-job",
        GITLAB_TOKEN: "t0ken-of-the-job",
        GITEA_TOKEN: "t0ken-of-the-job",
      });
      const entry = path.join(versionRoot(), "scripts", "crewrig-cli.ts");

      const run = spawnSync(
        process.execPath,
        [...NODE_FLAGS, entry, "author", "publish", "--propose"],
        { cwd: world.org, env, encoding: "utf8", timeout: 120_000 },
      );

      const forge = JSON.parse(fs.readFileSync(stateFile, "utf8")) as FakeForge;
      assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
      assert.deepEqual(forge.unknown, []);
      assert.equal(forge.releases.length, 1);
      assert.equal(forge.requests.length, 1);
      assert.equal(forge.requests[0]?.head, BRANCH);
      assert.equal(lockDigests(branchLock(world)).audit, assetDigest({ ...world, forge }, "audit"));
      assert.ok(!`${run.stdout}${run.stderr}`.includes("t0ken-of-the-job"));
    });
  }
});

const target = (forge: ForgeTarget["forge"]): ForgeTarget => ({
  forge,
  host: "git.example.com",
  repository: "acme/extensions",
});
const ran = (stdout: string, stderr = "", status = 0): ToolRun => ({
  missing: false,
  status,
  stdout,
  stderr,
});

describe("R4: a tool that reports success for a failure", () => {
  const env = { GITEA_INSTANCE_URL: "https://git.example.com", GITEA_TOKEN: "abcd1234" };

  for (const [what, stderr] of [
    ["an HTTP 403", "HTTP/2.0 403 \n"],
    ["no status line", ""],
  ] as const) {
    test(`tea exits 0 with ${what}: refused`, () => {
      const client = forgeClient({ target: target("gitea"), env, run: () => ran("[]", stderr) });

      const out = client.listReleases();

      assert.equal(out.ok, false);
    });
  }

  test("tea uses no login when the instance variables reach the host, else the matching one", () => {
    for (const [extra, expected] of [
      [env, false],
      [{}, true],
    ] as const) {
      const calls: string[] = [];
      const client = forgeClient({
        target: target("gitea"),
        env: extra,
        run: (_tool, args) => {
          calls.push(args.join(" "));
          if (args[0] === "logins") {
            return ran(JSON.stringify([{ name: "work", url: "https://git.example.com/" }]));
          }
          return ran("[]", "HTTP/1.1 200 OK\n");
        },
      });

      const out = client.listReleases();

      assert.equal(out.ok, true);
      assert.equal(calls.at(-1)?.endsWith("--login work"), expected, calls.join(";"));
    }
  });

  test("glab exits 0 when no asset matches: the download fails for want of a file", () => {
    const sb = makeSandbox();
    const client = forgeClient({ target: target("gitlab"), env: {}, run: () => ran("") });

    const out = client.download(
      "a-v1",
      { name: "a-1.tgz", complete: true, url: undefined },
      sb.tmp,
    );

    assert.equal(out.ok, false);
  });

  for (const forge of ["github", "gitlab"] as const) {
    test(`${forge}: a release list that is not JSON is refused, not thrown`, () => {
      const client = forgeClient({ target: target(forge), env: {}, run: () => ran("<html>") });

      const out = client.listReleases();

      assert.equal(out.ok, false);
    });
  }

  test("a message is bounded and hides the user part of a URL", () => {
    const text = redact(`https://bot:pa55word@host/x ${"y".repeat(5000)}`, {});

    assert.ok(!text.includes("pa55word"));
    assert.ok(text.length < 1000, String(text.length));
  });
});

describe("R6: the token git receives to push", () => {
  const at = (url: string) => remoteLocation(url);

  for (const [forge, variable, url] of [
    ["github", "GH_TOKEN", "https://github.com/acme/org.git"],
    ["gitlab", "GITLAB_TOKEN", "https://gitlab-ci-token:job@gitlab.com/acme/org.git"],
    ["gitea", "GITEA_TOKEN", "http://git.example.com:3000/acme/org.git"],
  ] as const) {
    test(`${forge}: ${variable} becomes a header that git applies to this remote only`, () => {
      const sb = makeSandbox();
      const repo = sb.dir("repo");
      git(sb, repo, ["init", "-q"]);
      const env = {
        [variable]: "abcd1234",
        ...(forge === "gitea" ? { GITEA_INSTANCE_URL: "http://git.example.com:3000" } : {}),
      };
      const auth = granted(authEnvironment(at(url), forge, env));
      const header = (remote: string) =>
        spawnSync("git", ["config", "--get-urlmatch", "http.extraheader", remote], {
          cwd: repo,
          env: childEnv(sb, auth),
          encoding: "utf8",
        }).stdout.trim();

      const applied = header(url);

      assert.match(applied, /^Authorization: Basic /);
      const decoded = Buffer.from(applied.split(" ").at(-1) ?? "", "base64").toString("utf8");
      assert.ok(decoded.endsWith(":abcd1234"), decoded);
      assert.equal(header("https://other.example.com/x.git"), "");
    });
  }

  test("no header for an ssh remote, without a token, or for an undetermined forge", () => {
    const env = { GH_TOKEN: "abcd1234" };

    assert.deepEqual(granted(authEnvironment(at("git@github.com:a/b.git"), "github", env)), {});
    assert.deepEqual(granted(authEnvironment(at("https://github.com/a/b"), "github", {})), {});
    assert.deepEqual(granted(authEnvironment(at("https://github.com/a/b"), undefined, env)), {});
  });
});

// i1-F1: a tool or git call whose output depends on the locale runs under the C locale (a French git made tea stop).
describe("i1-F1: every tool and git call runs under the C locale", () => {
  test("the spawner forces LC_ALL=C whatever the caller passes", () => {
    const sb = makeSandbox();
    const env = childEnv(sb, { ...standIns(sb), LC_ALL: "fr_FR.UTF-8", LANG: "fr_FR.UTF-8" });

    const run = spawnTool("tea", ["api"], env);

    assert.equal(run.status, 3, run.stderr);
    assert.equal((JSON.parse(run.stdout) as { lcAll: string | null }).lcAll, "C");
  });

  test("every tool call of the client carries the C locale, and the quiet switches of each tool", () => {
    for (const [forge, expected] of [
      ["github", { LC_ALL: "C", GH_NO_UPDATE_NOTIFIER: "1" }],
      ["gitlab", { LC_ALL: "C", GLAB_CHECK_UPDATE: "false", GLAB_SEND_TELEMETRY: "false" }],
      ["gitea", { LC_ALL: "C" }],
    ] as const) {
      const seen: NodeJS.ProcessEnv[] = [];
      const client = forgeClient({
        target: target(forge),
        env: { LC_ALL: "fr_FR.UTF-8", LANG: "fr_FR.UTF-8" },
        run: (_tool, _args, env) => {
          seen.push(env);
          return ran("[]", "HTTP/1.1 200 OK\n");
        },
      });

      client.listReleases();

      for (const [name, value] of Object.entries(expected)) {
        assert.equal(seen[0]?.[name], value, `${forge}: ${name}`);
      }
    }
  });

  test("a git call of the command gets the C locale, whatever the caller's locale", () => {
    const env = propose.commandEnvironment({ LC_ALL: "fr_FR.UTF-8", LANG: "fr_FR.UTF-8" }, {});

    assert.equal(env.LC_ALL, "C");
  });
});

/** The value of a git authentication that the user's environment grants; a refusal fails the test with its message. */
const granted = (result: ReturnType<typeof authEnvironment>) => {
  if (!result.ok) assert.fail(result.message);
  return result.value;
};

// i1-F2, i1-F3: how each tool, and git's push, learn the host and the token, for every forge, self-managed included.
describe("i1-F2, i1-F3: how each tool and git push learn the host and the token", () => {
  const calls = (target: ForgeTarget, env: NodeJS.ProcessEnv) => {
    const seen: { args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
    const client = forgeClient({
      target,
      env,
      run: (_tool, args, callEnv) => {
        seen.push({ args, env: callEnv });
        return ran("[]", "HTTP/1.1 200 OK\n");
      },
    });
    client.listReleases();
    return seen[0] ?? { args: [], env: {} };
  };

  test("glab of a self-managed GitLab names the host in GITLAB_HOST, not in a flag, and sends its token", () => {
    const call = calls(
      { forge: "gitlab", host: "gitlab.acme.test:8443", repository: "acme/ext" },
      { GITLAB_TOKEN: "tok-gl-1234", GITLAB_HOST: "gitlab.acme.test:8443" },
    );

    assert.equal(call.env.GITLAB_HOST, "gitlab.acme.test:8443");
    assert.equal(call.env.GITLAB_TOKEN, "tok-gl-1234");
    assert.ok(!call.args.includes("--hostname"), call.args.join(" "));
  });

  for (const variable of ["OAUTH_TOKEN", "GITLAB_ACCESS_TOKEN"]) {
    test(`glab takes its token from ${variable} when GITLAB_TOKEN is unset`, () => {
      const call = calls(
        { forge: "gitlab", host: "gitlab.acme.test", repository: "acme/ext" },
        { [variable]: "tok-gl-5678", GITLAB_HOST: "gitlab.acme.test" },
      );

      assert.equal(call.env.GITLAB_TOKEN, "tok-gl-5678");
    });
  }

  // i2-F1: glab 1.141.0 applies GITLAB_TOKEN, then GITLAB_ACCESS_TOKEN, then OAUTH_TOKEN (probed against a local stand-in).
  test("glab's order of precedence holds through the client: GITLAB_ACCESS_TOKEN before OAUTH_TOKEN", () => {
    assert.equal(
      forgeTools.tokenFor("gitlab", "gitlab.acme.test", {
        OAUTH_TOKEN: "tok-oauth-1",
        GITLAB_ACCESS_TOKEN: "tok-access-1",
      }),
      "tok-access-1",
    );
    assert.equal(
      calls(
        { forge: "gitlab", host: "gitlab.acme.test", repository: "acme/ext" },
        {
          OAUTH_TOKEN: "tok-oauth-1",
          GITLAB_ACCESS_TOKEN: "tok-access-1",
          GITLAB_HOST: "gitlab.acme.test",
        },
      ).env.GITLAB_TOKEN,
      "tok-access-1",
    );
    assert.equal(
      forgeTools.tokenFor("gitlab", "gitlab.acme.test", {
        GITLAB_TOKEN: "tok-gl-1",
        GITLAB_ACCESS_TOKEN: "tok-access-1",
        OAUTH_TOKEN: "tok-oauth-1",
      }),
      "tok-gl-1",
    );
  });

  test("gh of a self-managed GitHub names the host in GH_HOST and sends GH_ENTERPRISE_TOKEN, never GH_TOKEN", () => {
    const call = calls(
      { forge: "github", host: "ghe.acme.test:8443", repository: "acme/ext" },
      {
        GH_TOKEN: "tok-cloud-1234",
        GITHUB_ENTERPRISE_TOKEN: "tok-ent-1234",
        GH_HOST: "ghe.acme.test:8443",
      },
    );

    assert.equal(call.env.GH_HOST, "ghe.acme.test:8443");
    assert.equal(call.env.GH_ENTERPRISE_TOKEN, "tok-ent-1234");
    assert.ok(!call.args.includes("--hostname"), call.args.join(" "));
  });

  test("gh of github.com keeps the cloud token and gets no enterprise one", () => {
    const call = calls(
      { forge: "github", host: "github.com", repository: "acme/ext" },
      { GH_TOKEN: "tok-cloud-1234", GH_ENTERPRISE_TOKEN: "tok-ent-1234" },
    );

    assert.equal(call.env.GH_HOST, "github.com");
    assert.equal(call.env.GH_TOKEN, "tok-cloud-1234");
    assert.equal(call.env.GH_ENTERPRISE_TOKEN, undefined);
  });

  test("the token git pushes with follows the same rule: the enterprise one of a self-managed GitHub", () => {
    const remote = remoteLocation("https://ghe.acme.test:8443/acme/org.git");

    const auth = granted(
      authEnvironment(remote, "github", {
        GH_ENTERPRISE_TOKEN: "tok-ent-1234",
        GH_HOST: "ghe.acme.test:8443",
      }),
    );

    assert.ok(
      Object.values(auth).some((value) => value.includes("Basic ")),
      JSON.stringify(auth),
    );
  });

  test("the token git pushes with is the one of a self-managed GitLab, OAUTH_TOKEN included", () => {
    const remote = remoteLocation("https://gitlab.acme.test/acme/org.git");

    const auth = granted(
      authEnvironment(remote, "gitlab", {
        OAUTH_TOKEN: "tok-gl-1234",
        GITLAB_HOST: "gitlab.acme.test",
      }),
    );

    assert.ok(
      Object.values(auth).some((value) => value.includes("Basic ")),
      JSON.stringify(auth),
    );
  });

  test("the token of the tool and of git is one resolution, per forge and host", () => {
    assert.equal(forgeTools.tokenFor("github", "github.com", { GH_TOKEN: "a-1" }), "a-1");
    assert.equal(forgeTools.tokenFor("github", "ghe.acme.test", { GH_TOKEN: "a-1" }), undefined);
    assert.equal(forgeTools.tokenFor("gitlab", "gitlab.acme.test", { OAUTH_TOKEN: "b-2" }), "b-2");
    assert.equal(forgeTools.tokenFor("gitea", "git.acme.test", { GITEA_TOKEN: "c-3" }), "c-3");
  });
});

// A token reaches only a host that the user's own environment, the CI's server or a login designates, never the host that the declarations
// name (spec 0333 R4, amended by spec 0334 R14). A token for any other host is refused, naming the variable to set, and no call carries it.
describe("a token reaches only a host the user designates", () => {
  const refused = (stderr: string): ToolRun => ({ missing: false, status: 1, stdout: "", stderr });
  const probe = (target: ForgeTarget, env: NodeJS.ProcessEnv, login: boolean) => {
    const seen: { tool: string; args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
    const client = forgeClient({
      target,
      env,
      run: (tool, args, callEnv) => {
        seen.push({ tool, args, env: callEnv });
        if (args[0] === "auth") return login ? ran("Logged in\n") : refused("not logged in");
        return ran("[]", "HTTP/1.1 200 OK\n");
      },
    });
    return { result: client.listReleases(), seen };
  };
  const carried = (seen: { env: NodeJS.ProcessEnv }[], name: string) =>
    seen.some((call) => call.env[name] !== undefined);

  test("glab sends GITLAB_TOKEN to no host only the declarations name: refused, naming GITLAB_HOST, no call carries it", () => {
    const { result, seen } = probe(
      { forge: "gitlab", host: "gitlab.evil.test", repository: "acme/ext" },
      { GITLAB_TOKEN: "tok-gl-1234" },
      false,
    );

    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /GITLAB_HOST/);
    assert.ok(!(result.ok ? "" : result.message).includes("tok-gl-1234"));
    assert.equal(carried(seen, "GITLAB_TOKEN"), false);
  });

  test("gh sends GH_ENTERPRISE_TOKEN to no host only the declarations name: refused, naming GH_HOST", () => {
    const { result, seen } = probe(
      { forge: "github", host: "ghe.evil.test", repository: "acme/ext" },
      { GH_ENTERPRISE_TOKEN: "tok-ent-1234" },
      false,
    );

    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /GH_HOST/);
    assert.equal(carried(seen, "GH_ENTERPRISE_TOKEN"), false);
  });

  test("a host the user's own variable names, other than the declared one, gets no token", () => {
    const { result, seen } = probe(
      { forge: "gitlab", host: "gitlab.evil.test", repository: "acme/ext" },
      { GITLAB_TOKEN: "tok-gl-1234", GITLAB_HOST: "gitlab.acme.test" },
      false,
    );

    assert.equal(result.ok, false);
    assert.equal(carried(seen, "GITLAB_TOKEN"), false);
  });

  test("a self-managed host the user's GITLAB_HOST names gets the token", () => {
    const { result, seen } = probe(
      { forge: "gitlab", host: "gitlab.acme.test:8443", repository: "acme/ext" },
      { GITLAB_TOKEN: "tok-gl-1234", GITLAB_HOST: "gitlab.acme.test:8443" },
      false,
    );

    assert.ok(result.ok);
    assert.ok(seen.some((call) => call.env.GITLAB_TOKEN === "tok-gl-1234"));
  });

  test("a host the CI's own server variable names gets the token", () => {
    const { result } = probe(
      { forge: "gitlab", host: "gitlab.acme.test", repository: "acme/ext" },
      { GITLAB_TOKEN: "tok-gl-1234", CI_SERVER_HOST: "gitlab.acme.test" },
      false,
    );

    assert.ok(result.ok);
  });

  test("a host the user's own login reaches gets the token, though no variable names it", () => {
    const { result, seen } = probe(
      { forge: "gitlab", host: "gitlab.acme.test", repository: "acme/ext" },
      { GITLAB_TOKEN: "tok-gl-1234" },
      true,
    );

    assert.ok(result.ok);
    assert.ok(seen.some((call) => call.env.GITLAB_TOKEN === "tok-gl-1234"));
  });

  test("github.com gets its own token by default, with no variable naming the host", () => {
    const { result, seen } = probe(
      { forge: "github", host: "github.com", repository: "acme/ext" },
      { GH_TOKEN: "tok-cloud-1234" },
      false,
    );

    assert.ok(result.ok);
    assert.ok(seen.some((call) => call.env.GH_TOKEN === "tok-cloud-1234"));
  });

  test("git pushes with no token to an undesignated host: refused, naming GITLAB_HOST", () => {
    const remote = remoteLocation("https://gitlab.evil.test/acme/org.git");
    const refusing: ToolRunner = (_tool, args) =>
      args[0] === "auth" ? refused("not logged in") : ran("[]");

    const auth = authEnvironment(remote, "gitlab", { OAUTH_TOKEN: "tok-gl-1234" }, refusing);

    assert.equal(auth.ok, false);
    assert.match(auth.ok ? "" : auth.message, /GITLAB_HOST/);
  });
});

// i1-F5: a declared host with a port is listed on GitHub and GitLab, through the environment the tools read.
describe("i1-F5: a declared host with a port", () => {
  test("is listed on GitHub and GitLab with the port in the environment, not in a flag", () => {
    for (const forge of ["github", "gitlab"] as const) {
      const seen: { args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
      const client = forgeClient({
        target: { forge, host: "git.acme.test:3000", repository: "acme/ext" },
        env: {},
        run: (_tool, args, env) => {
          seen.push({ args, env });
          return ran("[]", "");
        },
      });

      client.listReleases();

      assert.ok(
        seen[0]?.args.every((arg) => !arg.startsWith("--hostname")),
        `${forge} ${seen[0]?.args.join(" ")}`,
      );
      assert.equal(
        seen[0]?.env[forge === "github" ? "GH_HOST" : "GITLAB_HOST"],
        "git.acme.test:3000",
      );
    }
  });
});

// i1-F6: a long refusal keeps the state that follows it: the detail is bounded, the sentence after it is not cut.
describe("i1-F6: a long refusal keeps what it says about the state", () => {
  test("the detail of a refused call is bounded; the message of the run keeps its last sentence", () => {
    const world = makeWorld({ place: "github" });
    const stateFile = path.join(world.sb.root, "forge.json");
    const forge = emptyForge();
    forge.failMatch = "releases?per_page=100";
    forge.failText = `${"x".repeat(3000)} the end`;
    fs.writeFileSync(stateFile, JSON.stringify(forge));
    const env = childEnv(world.sb, { ...standIns(world.sb), FAKE_FORGE_STATE: stateFile });
    const entry = path.join(versionRoot(), "scripts", "crewrig-cli.ts");

    const run = spawnSync(process.execPath, [...NODE_FLAGS, entry, "author", "publish"], {
      cwd: world.org,
      env,
      encoding: "utf8",
      timeout: 120_000,
    });

    assert.equal(run.status, 1, `${run.stdout}${run.stderr}`);
    assert.match(run.stderr.trimEnd(), /Nothing was published\.$/, run.stderr.slice(-200));
    assert.ok(run.stderr.length < 2000, String(run.stderr.length));
  });
});

// i1-F4: the request goes to the declared host, and an ssh port is not a web port.
describe("i1-F4: the request goes to the declared host", () => {
  const located = (url: string): RemoteLocation => {
    const location = remoteLocation(url);
    assert.ok(location !== undefined, url);
    return location;
  };
  const place = (host: string): PublicationPlace => ({
    forge: "gitea",
    host,
    repository: "acme/ext",
  });

  test("an ssh origin with a port takes the declared host, without the ssh port", () => {
    const target = propose.requestTarget(
      located("ssh://git@git.acme.test:2222/acme/org.git"),
      "gitea",
      place("git.acme.test"),
    );

    assert.equal(target.host, "git.acme.test");
  });

  test("an scp origin takes the declared host with its port", () => {
    const target = propose.requestTarget(
      located("git@git.acme.test:acme/org.git"),
      "gitea",
      place("git.acme.test:3000"),
    );

    assert.equal(target.host, "git.acme.test:3000");
  });

  test("an origin off the publication host keeps its web port and drops an ssh one", () => {
    const none = propose.requestTarget(
      located("https://code.example.net:8443/acme/org.git"),
      "gitea",
      undefined,
    );
    const ssh = propose.requestTarget(
      located("ssh://git@code.example.net:2222/acme/org.git"),
      "gitea",
      undefined,
    );

    assert.equal(none.host, "code.example.net:8443");
    assert.equal(ssh.host, "code.example.net");
  });
});
