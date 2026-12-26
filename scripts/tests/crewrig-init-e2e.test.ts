// crewrig-init-e2e.test.ts — the template, the launcher and `init` together (spec 0314 R12, R13 and R19;
// spec 0288 R27): a fresh copy of templates/org-repo with its pin rewritten to a locally built archive,
// served by a local server, runs `node crewrig init --feedback-repo <url>` and exits 0 with exactly the
// scaffold of R15. The launcher file is the template's own, run unmodified. No test downloads a release.
//
// The archive is built from manifest.txt alone (`testManifestEntries()`), so the files the entry point
// loads, and the catalogs it copies, come out of the archive and not out of the checkout.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { CANONICAL_REPO, TEMPLATE_FILES, assertScaffold, withOrigin } from "./lib/init-scaffold.ts";
import {
  LAUNCHER_SOURCE,
  REPO,
  TEMPLATE_DIR,
  assetPath,
  closedPort,
  copyTemplate,
  homeOutsideVersions,
  manifestArchive,
  pinOf,
  runLauncher,
  serveArchive,
  snapshot,
  trackRigs,
  trackServers,
  treeList,
  versionEntries,
  type Archive,
  type Rig,
  type TestServer,
} from "./lib/launcher-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const VARIABLE = "CREWRIG_RELEASE_BASE_URL";
const FEEDBACK = "https://github.com/acme/crewrig-config";

let archive: Archive;

before(() => {
  archive = manifestArchive();
});

async function world(): Promise<{ rig: Rig; server: TestServer; dir: string }> {
  const rig = rigs.make();
  const server = await servers.start();
  serveArchive(server, archive);
  return { rig, server, dir: copyTemplate(rig, pinOf(archive)) };
}

// ------------------------------------------------------------------------------------ R25: the documented bot

// Not evaluated here: the JSONata `transformTemplates` of the custom datasource, which needs a JSONata
// implementation the repository does not depend on. A real Renovate run proves it.

interface Renovate {
  customDatasources: Record<string, { defaultRegistryUrlTemplate: string }>;
  customManagers: {
    managerFilePatterns: string[];
    matchStrings: string[];
    datasourceTemplate: string;
  }[];
  packageRules: { matchDatasources: string[]; automerge?: boolean }[];
}

const templateReadme = (): string => fs.readFileSync(path.join(TEMPLATE_DIR, "README.md"), "utf8");

/** The one Renovate configuration that the template README prints. */
function renovate(): Renovate {
  const blocks = [...templateReadme().matchAll(/^```json\n([\s\S]*?)^```$/gm)]
    .map((match) => match[1] as string)
    .filter((block) => block.includes('"customManagers"'));
  assert.equal(blocks.length, 1, "one Renovate configuration in the README");
  return JSON.parse(blocks[0] as string) as Renovate;
}

const shippedPin = (): Record<string, string> =>
  JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, "crewrig.pin.json"), "utf8")) as Record<
    string,
    string
  >;

/** The expression of the recipe, run over `text`. */
function pinMatch(text: string): RegExpExecArray | null {
  const [expression] = renovate().customManagers[0]?.matchStrings ?? [];
  assert.ok(expression !== undefined, "the manager has an expression");
  return new RegExp(expression, "d").exec(text);
}

/** The shipped pin as a file, with `base_url` at `position` among its members, or absent. */
function pinText(position?: number): string {
  const members = Object.entries(shippedPin()).filter(([key]) => key !== "base_url");
  if (position !== undefined) members.splice(position, 0, ["base_url", "https://mirror.example/r"]);
  return `${JSON.stringify(Object.fromEntries(members), null, 2)}\n`;
}

const PLACES: readonly (readonly [string, number | undefined])[] = [
  ["no base_url", undefined],
  ["base_url before", 0],
  ["base_url between", 1],
  ["base_url after", 2],
];

describe("R12 and R13: the template directory", () => {
  test("holds exactly the launcher, the pin and the README", () => {
    assert.deepEqual(treeList(TEMPLATE_DIR).sort(), ["README.md", "crewrig", "crewrig.pin.json"]);
  });

  test("the launcher is the single source: no other tracked file is named crewrig", () => {
    const listed = spawnSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8" });
    const named = listed.stdout.split("\0").filter((file) => file.split("/").pop() === "crewrig");

    assert.deepEqual(named, ["templates/org-repo/crewrig"]);
  });

  test("the launcher is executable in git (100755), read from the index and not from the file system", () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env)) if (/^git_/i.test(key)) delete env[key];
    const staged = spawnSync("git", ["ls-files", "-s", "--", "templates/org-repo/crewrig"], {
      cwd: REPO,
      env,
      encoding: "utf8",
    });

    assert.equal(staged.status, 0, staged.stderr);
    assert.match(staged.stdout.trim(), /^100755 [0-9a-f]+ 0\ttemplates\/org-repo\/crewrig$/);
  });

  test("the launcher starts with the node shebang and parses", () => {
    const text = fs.readFileSync(LAUNCHER_SOURCE, "utf8");
    const checked = spawnSync(process.execPath, ["--check", LAUNCHER_SOURCE], { encoding: "utf8" });

    assert.equal(text.split("\n")[0], "#!/usr/bin/env node");
    assert.equal(checked.status, 0, checked.stderr);
  });

  test("the pin is well-formed: an exact version, a lowercase SHA-256, an optional base URL", async () => {
    const pin: unknown = JSON.parse(
      fs.readFileSync(path.join(TEMPLATE_DIR, "crewrig.pin.json"), "utf8"),
    );

    assert.ok(typeof pin === "object" && pin !== null && !Array.isArray(pin));
    const { version, sha256, base_url: baseUrl } = pin as Record<string, unknown>;
    assert.match(String(version), /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/);
    assert.match(String(sha256), /^[0-9a-f]{64}$/);
    if (baseUrl !== undefined) assert.match(String(baseUrl), /^https?:\/\/[^\s?#"\\@]+$/);
  });

  test("the launcher itself accepts the shipped pin: with an empty cache it goes on to the download", async () => {
    const rig = rigs.make();
    const dir = rig.newDir("shipped");
    for (const name of TEMPLATE_FILES)
      fs.copyFileSync(path.join(TEMPLATE_DIR, name), path.join(dir, name));
    const port = await closedPort();

    const run = await runLauncher(rig, dir, ["init"], {
      env: { [VARIABLE]: `http://127.0.0.1:${port}` },
    });

    assert.equal(run.code, 12, `a pin defect would be 11: ${run.out}`);
  });

  test("the README states the contract of R12", () => {
    const readme = fs.readFileSync(path.join(TEMPLATE_DIR, "README.md"), "utf8");

    for (const phrase of [
      "Node.js 24",
      "node crewrig init",
      "crewrig.pin.json",
      "sha256",
      "base_url",
      "CREWRIG_RELEASE_BASE_URL",
    ]) {
      assert.ok(readme.includes(phrase), `the README mentions ${phrase}`);
    }
  });

  test("R25: the README's Renovate configuration parses and manages crewrig.pin.json only", () => {
    const patterns = renovate().customManagers.flatMap((manager) => manager.managerFilePatterns);
    const managed = (file: string): boolean =>
      patterns.some((pattern) => {
        const body = /^\/(.*)\/$/.exec(pattern)?.[1];
        assert.ok(body !== undefined, `a regular expression between slashes: ${pattern}`);
        return new RegExp(body).test(file);
      });

    assert.ok(managed("crewrig.pin.json"));
    for (const other of [
      "sub/crewrig.pin.json",
      "crewrig.pin.json5",
      "crewrigXpin.json",
      "old-crewrig.pin.json",
      "package.json",
    ]) {
      assert.ok(!managed(other), other);
    }
  });

  test("R25: its expression captures version and sha256 of the shipped pin, wherever base_url stands", () => {
    const { version, sha256 } = shippedPin();

    for (const [label, position] of PLACES) {
      const match = pinMatch(pinText(position));

      assert.equal(match?.groups?.["currentValue"], version, label);
      assert.equal(match?.groups?.["currentDigest"], sha256, label);
    }
    assert.ok(
      pinMatch(fs.readFileSync(path.join(TEMPLATE_DIR, "crewrig.pin.json"), "utf8")),
      "the shipped file as written",
    );
  });

  test("R25: with sha256 before version the expression finds nothing, as the README warns", () => {
    const { version, sha256 } = shippedPin();

    const match = pinMatch(JSON.stringify({ sha256, version }, null, 2));

    assert.equal(match, null);
    assert.match(templateReadme(), /Keep `version` before `sha256`/);
  });

  test("R25: replacing the two captured values gives the new pin, base_url untouched", () => {
    const next = { version: "99.0.1", sha256: "ab".repeat(32) };
    for (const [label, position] of PLACES) {
      const before = pinText(position);
      const indices = pinMatch(before)?.indices?.groups;
      const value = indices?.["currentValue"];
      const digest = indices?.["currentDigest"];
      assert.ok(value !== undefined && digest !== undefined, label);

      // The later capture first, so that the earlier indices stay valid.
      const after = [
        before.slice(0, value[0]),
        next.version,
        before.slice(value[1], digest[0]),
        next.sha256,
        before.slice(digest[1]),
      ].join("");

      const expected = { ...(JSON.parse(before) as Record<string, string>), ...next };
      assert.deepEqual(JSON.parse(after), expected, label);
    }
  });

  test("R25: one datasource, read 100 releases at a time, never merged automatically", () => {
    const config = renovate();
    const [name] = Object.keys(config.customDatasources);
    const datasource = `custom.${name}`;
    const url = new URL(config.customDatasources[name as string]!.defaultRegistryUrlTemplate);

    assert.equal(Object.keys(config.customDatasources).length, 1);
    assert.equal(url.searchParams.get("per_page"), "100");
    assert.equal(config.customManagers[0]?.datasourceTemplate, datasource);
    const rules = config.packageRules.filter((rule) => rule.matchDatasources.includes(datasource));
    assert.equal(rules.length, 1, "a package rule for the datasource of the manager");
    assert.equal(rules[0]?.automerge, false);
  });

  test("R25: the README keeps the check of the digest by a person against the release page", () => {
    const readme = templateReadme().replace(/\s+/g, " ");

    assert.match(readme, /The reviewer checks the digest against the release page again/);
    assert.match(
      readme,
      /compare `version` and `sha256` with the digest of the asset on the \[release page\]\(https:\/\/github\.com\/crewrig\/crewrig\/releases\)/,
    );
  });
});

describe("R13 and R19: the template, the launcher and init, end to end", () => {
  test("init scaffolds the organization config repository (scenario)", async () => {
    const { rig, server, dir } = await world();
    const outsideBefore = treeList(rig.root).filter(
      (line) => !line.startsWith("org-") && !line.startsWith("home"),
    );

    const run = await runLauncher(rig, dir, ["init", "--feedback-repo", FEEDBACK], {
      env: { [VARIABLE]: server.origin },
    });

    assert.equal(run.code, 0, run.out);
    assertScaffold(dir, FEEDBACK);
    assert.deepEqual(server.requests, [`GET ${assetPath(archive.version)}`]);
    assert.deepEqual(versionEntries(rig), [archive.version], "the version is cached, nothing else");
    assert.deepEqual(
      homeOutsideVersions(rig),
      [".crewrig/"],
      "nothing is written under the home beyond versions/",
    );
    assert.deepEqual(
      treeList(rig.root).filter((line) => !line.startsWith("org-") && !line.startsWith("home")),
      outsideBefore,
      "nothing is written outside the working directory and ~/.crewrig/versions/",
    );
  });

  test("a second init runs from the cache with no request, and is refused with the entry point's code 1", async () => {
    const { rig, server, dir } = await world();
    const env = { [VARIABLE]: server.origin };
    await runLauncher(rig, dir, ["init", "--feedback-repo", FEEDBACK], { env });
    const before = snapshot(dir);

    const run = await runLauncher(rig, dir, ["init", "--feedback-repo", FEEDBACK], { env });

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /crewrig\.config\.toml/);
    assert.equal(server.requests.length, 1);
    assert.deepEqual(snapshot(dir), before);
  });

  test("no command and an unknown command are the entry point's own error, code 2, after a verified version", async () => {
    const { rig, server, dir } = await world();
    const env = { [VARIABLE]: server.origin };

    const none = await runLauncher(rig, dir, [], { env });
    const unknown = await runLauncher(rig, dir, ["no-such-command", "--x"], { env });

    assert.equal(none.code, 2, none.out);
    assert.equal(unknown.code, 2, unknown.out);
    assert.match(unknown.out, /no-such-command/);
    assert.equal(server.requests.length, 1, "the version was downloaded once, then cached");
  });

  test("init takes feedback_repo from the origin remote (scenario)", async () => {
    const { rig, server, dir } = await world();
    withOrigin(rig, dir, FEEDBACK);

    const run = await runLauncher(rig, dir, ["init"], { env: { [VARIABLE]: server.origin } });

    assert.equal(run.code, 0, run.out);
    assertScaffold(dir, FEEDBACK, { pipeline: "github" });
  });

  test("init converts a GitHub scp-style origin (scenario)", async () => {
    const { rig, server, dir } = await world();
    withOrigin(rig, dir, "git@github.com:acme/cfg.git");

    const run = await runLauncher(rig, dir, ["init"], { env: { [VARIABLE]: server.origin } });

    assert.equal(run.code, 0, run.out);
    assertScaffold(dir, "https://github.com/acme/cfg", { pipeline: "github" });
  });

  test("init on a GitLab origin scaffolds the GitLab pipeline from the archive (scenario)", async () => {
    const { rig, server, dir } = await world();
    withOrigin(rig, dir, "git@gitlab.com:acme/cfg.git");

    const run = await runLauncher(rig, dir, ["init"], { env: { [VARIABLE]: server.origin } });

    assert.equal(run.code, 0, run.out);
    assertScaffold(dir, "https://gitlab.com/acme/cfg", { pipeline: "gitlab" });
    assert.ok(run.out.includes(".gitlab-ci.yml"), run.out);
  });

  test("the launcher hands CREWRIG_GITLAB_HOSTS to init: a subgroup on a listed host is accepted", async () => {
    const { rig, server, dir } = await world();
    withOrigin(rig, dir, "git@code.acme.example:acme/team/cfg.git");

    const run = await runLauncher(rig, dir, ["init"], {
      env: { [VARIABLE]: server.origin, CREWRIG_GITLAB_HOSTS: "code.acme.example" },
    });

    assert.equal(run.code, 0, run.out);
    assertScaffold(dir, "https://code.acme.example/acme/team/cfg", { pipeline: "gitlab" });
  });

  test("init on an unknown forge scaffolds no pipeline, and --ci gives one (scenario)", async () => {
    const { rig, server, dir } = await world();
    const env = { [VARIABLE]: server.origin };
    const origin = "https://git.acme.example/acme/cfg";
    withOrigin(rig, dir, origin);
    const chosen = copyTemplate(rig, pinOf(archive));
    withOrigin(rig, chosen, origin);

    const detected = await runLauncher(rig, dir, ["init"], { env });
    const explicit = await runLauncher(rig, chosen, ["init", "--ci", "gitlab"], { env });

    assert.equal(detected.code, 0, detected.out);
    assertScaffold(dir, origin);
    assert.match(detected.out, /no CI pipeline was scaffolded/i);
    assert.match(detected.out, /--ci\b/);
    assert.equal(explicit.code, 0, explicit.out);
    assertScaffold(chosen, origin, { pipeline: "gitlab" });
  });

  test("init refuses the upstream origin with code 2 and writes nothing (scenario)", async () => {
    const { rig, server, dir } = await world();
    withOrigin(rig, dir, `${CANONICAL_REPO}.git/`);
    const before = snapshot(dir);

    const run = await runLauncher(rig, dir, ["init"], { env: { [VARIABLE]: server.origin } });

    assert.equal(run.code, 2, run.out);
    assert.match(run.out, /--feedback-repo/);
    assert.deepEqual(snapshot(dir), before);
  });

  test("an invalid option reaches the entry point as it is: code 2, nothing written", async () => {
    const { rig, server, dir } = await world();
    const before = snapshot(dir);

    const run = await runLauncher(rig, dir, ["init", "--bogus"], {
      env: { [VARIABLE]: server.origin },
    });

    assert.equal(run.code, 2, run.out);
    assert.deepEqual(snapshot(dir), before);
  });

  test("init in a directory that is not the template's is refused with code 1", async () => {
    const { rig, server, dir } = await world();
    fs.writeFileSync(path.join(dir, "notes.txt"), "mine");
    const before = snapshot(dir);

    const run = await runLauncher(rig, dir, ["init", "--feedback-repo", FEEDBACK], {
      env: { [VARIABLE]: server.origin },
    });

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /notes\.txt/);
    assert.deepEqual(snapshot(dir), before);
  });
});

describe("R19: every rejected value, through the launcher", () => {
  const rejected = [
    "ftp://h",
    "https://",
    "https://u:p@h/x",
    "https://h/a b",
    'https://h/"',
    "https://h/a\\b",
    "https://h/r?x=1",
    "https://h/r#f",
    "https://h/a\nb",
    "not a url",
    "https://github.com",
    "https://github.com/acme",
    "https://github.com/acme/cfg/sub",
    "http://github.com/acme/cfg",
  ];

  test("each exits 2 with nothing written, and never prints the value", async () => {
    const { rig, server, dir } = await world();
    const env = { [VARIABLE]: server.origin };
    await runLauncher(rig, dir, ["no-such-command"], { env });
    const before = snapshot(dir);

    for (const value of rejected) {
      const run = await runLauncher(rig, dir, ["init", "--feedback-repo", value], { env });

      assert.equal(run.code, 2, `${JSON.stringify(value)}: ${run.out}`);
      assert.ok(!run.out.replace(/https:\/\/<host>\S*/g, "").includes(value), run.out);
      assert.deepEqual(snapshot(dir), before);
    }
  });
});
