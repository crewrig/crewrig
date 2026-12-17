// crewrig-feedback-routing.test.ts — the friction route of an organization repository, end to end (spec 0323 R1 to R5;
// row `feedback-routing` of docs/distribution-parity-matrix.md).
//
// The scripts under test are the copies that the release build ships in the archive, under dist/library/<cli>/skills/
// (harness-curator/scripts and harness-report/scripts), read from the version root that the launcher extracted from an
// archive built out of manifest.txt, then copied to a directory that holds no CrewRig repository file. They never
// run from artifacts/ or from the checkout. The child environment is built from nothing: a PATH of one shim directory
// that holds `node` and `python3` only (no forge CLI, no MemPalace, even when /usr/bin holds a `gh`), a temporary HOME,
// and none of MEMPALACE_PYTHON, CREWRIG_GITLAB_HOSTS or the host's CI variables.
//
// The organization directory is the template copy of org-rig.ts (`makeOrg`) holding the `crewrig.config.toml` that `init`
// writes for a given feedback_repo (CONFIG_TOML of org-rig.ts; `init` itself is covered by crewrig-init-e2e.test.ts); one
// organization skill declares `feedback: "${FEEDBACK_REPO}"` (R2) and `node crewrig build` compiles it.
// `python3` is a precondition (the curator reads its stdin mode through it): a host without it fails the suite naming
// the interpreter, never skips it. Windows has no `sh` shim and no `python3` name: the suite is POSIX only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { findTool } from "./lib/harness-curator-observe.ts";
import { SKILL_MD, newWorld, type World } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const SKIP_WIN32 =
  process.platform === "win32"
    ? "POSIX only: the child PATH is a directory of sh shims"
    : undefined;

const FEEDBACK = "https://github.com/acme/crewrig-config";
const ORG_SKILL = "artifacts/org/skills/acme-skill/SKILL.md";
const CLI_ROOTS = [".claude", ".gemini", ".github", ".agents"] as const;

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface Fields {
  package: string;
  version: string;
  canonical: string;
  feedback: string;
}

interface Report {
  clusters: { cluster_key: string; target_repo: string; labels: string[] }[];
  routing_failures: { cluster_key: string; reason: string }[];
}

interface Forge {
  forge: string;
  argv: string[];
}

let world: World;
let orgDir: string;
let scratch: string;
let shim: string;
let home: string;

/** One shim directory holding `node` and `python3`, so no other program is reachable by name. */
function makeShims(python: string): string {
  const dir = path.join(scratch, "shims");
  fs.mkdirSync(dir);
  for (const [name, target] of [
    ["node", process.execPath],
    ["python3", python],
  ] as const) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!/bin/sh\nexec '${target}' "$@"\n`);
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

/** Runs a shipped script with `node`, from `cwd`, in an environment built from nothing. */
function run(cwd: string, script: string, args: readonly string[], input?: string): Run {
  const child = spawnSync(process.execPath, [script, ...args], {
    cwd,
    input,
    encoding: "utf8",
    env: { PATH: shim, HOME: home, LANG: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1" },
  });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

/** The `dist/library/<root>/skills` of the version root, i.e. what the archive ships. */
const shippedSkills = (root: string): string =>
  path.join(world.versionRoot(), "dist", "library", root, "skills");

/** The shipped `scripts/` of the two skills copied to a directory of their own, outside any repository. */
function installScripts(root: string): { friction: string; curate: string; dir: string } {
  const dir = path.join(scratch, `installed${root}`);
  for (const skill of ["harness-curator", "harness-report"]) {
    const from = path.join(shippedSkills(root), skill, "scripts");
    assert.ok(fs.existsSync(from), `the archive ships ${from}`);
    // A checkout that ran the sibling curator suites holds bytecode in its trees: the copy keeps sources only.
    fs.cpSync(from, path.join(dir, skill, "scripts"), {
      recursive: true,
      filter: (source) => path.basename(source) !== "__pycache__",
    });
  }
  return {
    dir,
    friction: path.join(dir, "harness-report", "scripts", "friction.ts"),
    curate: path.join(dir, "harness-curator", "scripts", "curate.ts"),
  };
}

/** `friction.ts resolve` of a component, then `friction.ts build` with the fields it printed: a valid payload. */
function payloadOf(
  installed: { friction: string; dir: string },
  component: string,
): { payload: string; fields: Fields } {
  const resolved = run(installed.dir, installed.friction, ["resolve", component, "--json"]);
  assert.equal(resolved.status, 0, resolved.stdout + resolved.stderr);
  const fields = (JSON.parse(resolved.stdout) as { data: { fields: Fields } }).data.fields;
  const built = run(installed.dir, installed.friction, [
    "build",
    "--title",
    "the route misled",
    "--room",
    "tool",
    "--writer-agent",
    "feedback-routing-test",
    "--evidence",
    "abc1234:SKILL.md:1",
    "--severity",
    "high",
    "--package",
    fields.package,
    "--version",
    fields.version,
    "--canonical",
    fields.canonical,
    "--feedback",
    fields.feedback,
  ]);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  return { payload: built.stdout, fields };
}

const drawers = (payload: string): string =>
  JSON.stringify([{ drawer_id: "drawer-1", room: "tool", content: payload }]);

/** The curator's dry run on one payload, in its stdin test mode. */
function curate(installed: { curate: string; dir: string }, payload: string): Report {
  const out = run(installed.dir, installed.curate, ["--from-stdin", "--dry-run"], drawers(payload));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return JSON.parse(out.stdout) as Report;
}

/** The direct-filing command that `friction.ts forge` prints for a payload. */
function forge(installed: { friction: string; dir: string }, payload: string): Forge {
  const file = path.join(installed.dir, "payload.txt");
  fs.writeFileSync(file, payload);
  const out = run(installed.dir, installed.friction, ["forge", "--payload-file", file, "--json"]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return (JSON.parse(out.stdout) as { data: Forge }).data;
}

describe(
  "spec 0323 R5: an organization friction reaches feedback_repo",
  { skip: SKIP_WIN32 },
  () => {
    before(async () => {
      const python = findTool("python3");
      assert.ok(
        python !== undefined,
        "python3 not found: the curator reads its stdin mode through it, so this suite needs the interpreter",
      );
      scratch = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-fr-")),
      );
      home = path.join(scratch, "home");
      fs.mkdirSync(home);
      shim = makeShims(python);
      world = await newWorld(rigs, servers);
      orgDir = world.makeOrg({ files: { [ORG_SKILL]: SKILL_MD("acme-skill") } });
      const built = await world.run(orgDir, "build");
      assert.equal(built.code, 0, built.out);
    });

    after(() => {
      if (scratch !== undefined) fs.rmSync(scratch, { recursive: true, force: true });
    });

    const builtSkill = (root: string): string =>
      path.join(orgDir, "dist", "org", root, "skills", "acme-skill", "SKILL.md");

    test("R2: the built organization skill carries feedback_repo and no ${...} text", () => {
      for (const root of CLI_ROOTS) {
        const text = fs.readFileSync(builtSkill(root), "utf8");
        assert.ok(
          text.includes(`feedback: "${FEEDBACK}"`),
          `${root}: the marker names feedback_repo`,
        );
        assert.ok(!text.includes("${"), `${root}: no placeholder is left`);
      }
    });

    test("the child environment reaches no forge CLI, no MemPalace and no CrewRig file", () => {
      assert.deepEqual(fs.readdirSync(shim).sort(), ["node", "python3"]);
      const installed = installScripts(".claude");
      const files = fs
        .readdirSync(installed.dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(installed.dir, path.join(entry.parentPath, entry.name)));
      const outside = files.filter(
        (file) =>
          !file.startsWith(path.join("harness-curator", "scripts") + path.sep) &&
          !file.startsWith(path.join("harness-report", "scripts") + path.sep),
      );
      assert.deepEqual(
        outside,
        [],
        "nothing but the two shipped scripts/ trees is in the directory",
      );
      for (const needed of ["curate.ts", "curate.py", "friction.ts"])
        assert.ok(
          files.some((file) => path.basename(file) === needed),
          `${needed} is among the copied files`,
        );
      assert.ok(
        !path.resolve(installed.dir).startsWith(world.versionRoot()),
        "the copies live outside the version root and the checkout",
      );
      const gh = spawnSync("gh", ["--version"], { env: { PATH: shim }, encoding: "utf8" });
      assert.notEqual(gh.status, 0, "gh is not on the child PATH");
    });

    for (const root of CLI_ROOTS) {
      describe(`shipped under dist/library/${root}`, () => {
        test("R1, R3: an organization friction is routed to feedback_repo by the curator and by direct filing", () => {
          const installed = installScripts(root);
          const { payload, fields } = payloadOf(installed, builtSkill(root));
          assert.equal(fields.feedback, FEEDBACK, "resolve reads the marker the build wrote");

          const report = curate(installed, payload);
          assert.equal(report.clusters.length, 1);
          assert.equal(report.clusters[0]?.target_repo, FEEDBACK);
          assert.ok(report.clusters[0]?.labels.includes("harness-feedback"));
          assert.deepEqual(report.routing_failures, []);

          const filing = forge(installed, payload);
          assert.equal(filing.forge, "gh");
          assert.deepEqual(filing.argv.slice(0, 7), [
            "gh",
            "issue",
            "create",
            "--repo",
            "acme/crewrig-config",
            "--label",
            "harness-feedback",
          ]);
        });

        test("a friction on a shipped library skill stays routed upstream, never to feedback_repo", () => {
          const installed = installScripts(root);
          const library = path.join(shippedSkills(root), "harness-curator", "SKILL.md");
          const { payload, fields } = payloadOf(installed, library);
          assert.match(fields.feedback, /^https:\/\/\S+$/);
          assert.equal(
            fields.feedback,
            fields.canonical,
            "a library component feeds back to its canonical",
          );
          assert.notEqual(fields.feedback, FEEDBACK);

          const report = curate(installed, payload);
          assert.equal(report.clusters.length, 1);
          assert.equal(report.clusters[0]?.target_repo, fields.feedback);
          assert.notEqual(report.clusters[0]?.target_repo, FEEDBACK);

          const filing = forge(installed, payload);
          const repo = filing.argv[filing.argv.indexOf("--repo") + 1];
          assert.equal(repo, new URL(fields.feedback).pathname.slice(1));
          assert.notEqual(repo, "acme/crewrig-config");
        });

        test("a friction that names neither feedback nor canonical is parked as a routing failure", () => {
          const installed = installScripts(root);
          const payload =
            "FRICTION: unattributed\n\nwriter_agent: feedback-routing-test\nseverity: high\nevidence:\n  - abc1234:SKILL.md:1\n";
          const report = curate(installed, payload);
          assert.deepEqual(report.clusters, []);
          assert.equal(report.routing_failures.length, 1);
          assert.equal(report.routing_failures[0]?.reason, "missing_canonical");
        });
      });
    }
  },
);
