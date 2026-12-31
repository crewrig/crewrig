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
} from "../lib/crewrig-cli/author/extensions/forge-tools.ts";
import { authEnvironment } from "../lib/crewrig-cli/author/extensions/propose.ts";
import { remoteLocation } from "../lib/crewrig-cli/forge.ts";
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
      const auth = authEnvironment(at(url), forge, { [variable]: "abcd1234" });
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

    assert.deepEqual(authEnvironment(at("git@github.com:a/b.git"), "github", env), {});
    assert.deepEqual(authEnvironment(at("https://github.com/a/b"), "github", {}), {});
    assert.deepEqual(authEnvironment(at("https://github.com/a/b"), undefined, env), {});
  });
});
