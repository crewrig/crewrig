// harness-curator-schedule-installed.test.ts — install, run and uninstall of the scheduled sweep from a copy of the
// BUILT skill outside any checkout (spec 0323 R11, spec 0258 requirement 15, deviations (u) and (v)). The registered
// command line is read back and executed with only what the scheduler would give; schedulers, forge CLIs and
// `mempalace` are stand-ins that record their calls. POSIX only: the Windows case fakes `process.platform` through a
// preload, so the real Task Scheduler and a real win32 run of the entry are left to the Windows job.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, describe, test } from "node:test";

import { installFakeSchtasks } from "./lib/fake-schtasks.ts";
import { LABEL, parseTask, scheduling } from "./lib/harness-curator-definitions.ts";
import type { Scheduling } from "./lib/harness-curator-definitions.ts";
import { friction, makeSandbox, script } from "./lib/harness-curator-installed.ts";
import type { Run, Sandbox } from "./lib/harness-curator-installed.ts";

const skip = process.platform === "win32" ? "POSIX only: sh stand-ins on PATH" : undefined;
const WEEKLY = ["--frequency", "weekly", "--hour", "9"];
const PLATFORMS = ["darwin", "linux"] as const;

let box: Sandbox;
let sweep: Scheduling;
const boxes: Sandbox[] = [];
function reset(): void {
  box = makeSandbox();
  boxes.push(box);
  box.forge("glab");
  box.palace({ drawers: [friction("d1")] });
  sweep = scheduling(box);
}
after(() => boxes.forEach((b) => b.cleanup()));

for (const platform of PLATFORMS) {
  describe(`installed skill, ${platform}`, { skip }, () => {
    beforeEach(reset);

    test("install, the registered command files on the subgroup project, uninstall leaves nothing", () => {
      const skill = box.install();

      const out = sweep.schedule(platform, skill, WEEKLY);

      assert.equal(out.status, 0, out.all);
      const entry = path.join(skill, "scripts", "schedule-curator.ts");
      assert.ok(out.stdout.includes(`Registered: ${entry}`), "the installer prints the copy");
      const job = sweep.registered(platform);
      assert.deepEqual(job.argv.slice(0, 3), [process.execPath, entry, "--run"]);
      assert.equal(sweep.registrations().length, 1);
      sweep.assertFiled(sweep.fire(job));

      const removed = sweep.schedule(platform, skill, ["--uninstall"]);
      assert.equal(removed.status, 0, removed.all);
      assert.match(removed.stdout, /^Removed: /m);
      assert.deepEqual(sweep.definitionFiles(), []);
    });

    test("no definition names the version cache; the job outlives the cache and a skill replaced in place", () => {
      const version = path.join(box.home, ".crewrig", "versions", "1.0.0");
      fs.mkdirSync(version, { recursive: true });
      assert.equal(sweep.schedule(platform, box.install(), WEEKLY).status, 0);
      for (const file of sweep.definitionFiles()) {
        const text = fs.readFileSync(path.join(box.home, file), "utf8");
        assert.ok(!text.includes(path.join(".crewrig", "versions")), file);
      }
      const job = sweep.registered(platform);
      sweep.assertFiled(sweep.fire(job));

      fs.rmSync(version, { recursive: true });
      box.install();

      sweep.assertFiled(sweep.fire(job));
    });

    test("every carried setting reaches the run, paths made absolute, `~` kept, a relative XDG_CONFIG_HOME left out", () => {
      const work = path.join(box.root, "work");
      script(path.join(work, "rel", "python"), `exec '${box.python}' "$@"`);
      const hostile = `/abs/a b & "c" <d> %h $HOME \\e`;
      const env = {
        CREWRIG_GITLAB_HOSTS: "git.acme.test,git2.acme.test",
        MEMPALACE_PYTHON: "rel/python",
        MEMPALACE_PALACE_PATH: "palaces/one",
        MEMPALACE_PALACE: "~/palace",
        MEMPAL_PALACE_PATH: hostile,
        MEMPALACE_CONFIG_DIR: "cfg",
        MEMPALACE_BACKEND: "chroma",
        XDG_CONFIG_HOME: "xdg-relative",
      };

      const out = sweep.schedule(platform, box.install(), WEEKLY, env, work);

      assert.equal(out.status, 0, out.all);
      const run = sweep.fire(sweep.registered(platform));
      sweep.assertFiled(run);
      const seen = box.palaceCalls().find((c) => c.op === "import")?.env;
      const { XDG_CONFIG_HOME: _left, ...carried } = env;
      assert.deepEqual(seen, {
        ...carried,
        MEMPALACE_PYTHON: path.join(work, "rel", "python"),
        MEMPALACE_PALACE_PATH: path.join(work, "palaces", "one"),
        MEMPALACE_CONFIG_DIR: path.join(work, "cfg"),
      });

      const xdg = path.join(box.root, "xdg");
      assert.equal(
        sweep.schedule(platform, box.install(), WEEKLY, { XDG_CONFIG_HOME: xdg }).status,
        0,
      );
      sweep.fire(sweep.registered(platform));
      assert.deepEqual(box.palaceCalls().find((c) => c.op === "import")?.env, {
        XDG_CONFIG_HOME: xdg,
      });
    });
  });
}

describe("what the job points at", { skip }, () => {
  beforeEach(reset);

  test("a symbolic link is registered as it is, and the job follows it when it points elsewhere", () => {
    const first = box.install("copies/a");
    const link = path.join(box.home, ".claude", "skills", "harness-curator");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(first, link);

    const out = sweep.schedule("darwin", link, WEEKLY);

    assert.equal(out.status, 0, out.all);
    const job = sweep.registered("darwin");
    assert.equal(job.argv[1], path.join(link, "scripts", "schedule-curator.ts"));
    const second = box.install("copies/b");
    fs.unlinkSync(link);
    fs.symlinkSync(second, link);
    fs.rmSync(first, { recursive: true });
    sweep.assertFiled(sweep.fire(job));
  });

  test("a skill started from the framework's version cache is refused and registers nothing", () => {
    const cached = box.install(
      ".crewrig/versions/1.0.0/dist/library/.claude/skills/harness-curator",
    );

    const out = sweep.schedule("darwin", cached, WEEKLY);

    assert.equal(out.status, 1, out.all);
    assert.match(out.stderr, /version cache/);
    assert.deepEqual(sweep.definitionFiles(), []);
    assert.deepEqual(sweep.registrations(), []);
  });

  test("two CLI homes: the last install wins, its removal fails the run, any copy uninstalls", () => {
    const claude = box.install(".claude/skills/harness-curator");
    const copilot = box.install(".copilot/skills/harness-curator");
    assert.equal(sweep.schedule("linux", claude, WEEKLY).status, 0);

    assert.equal(sweep.schedule("linux", copilot, WEEKLY).status, 0);

    const job = sweep.registered("linux");
    assert.ok(job.argv[1]!.startsWith(copilot + path.sep), job.argv[1]);
    fs.rmSync(copilot, { recursive: true });
    const run = sweep.fire(job);
    assert.notEqual(run.status, 0);
    assert.deepEqual(box.created(), []);
    const removed = sweep.schedule("linux", claude, ["--uninstall"]);
    assert.equal(removed.status, 0, removed.all);
    assert.deepEqual(sweep.definitionFiles(), []);
  });
});

describe("refusals: nothing is registered", { skip }, () => {
  beforeEach(reset);

  test("a login that exists only as GITLAB_TOKEN fails the preflight", () => {
    box.forge("glab", false);

    const out = sweep.schedule("darwin", box.install(), WEEKLY, {
      GITLAB_TOKEN: "glpat-only-here",
    });

    sweep.assertRefused(out);
    assert.match(out.stderr, /'glab' to be logged in to gitlab\.com/);
    assert.ok(!out.all.includes("glpat-only-here"));
  });

  test("an unreadable palace", () => {
    box.palace({ listError: "No palace found" });

    const out = sweep.schedule("linux", box.install(), WEEKLY);

    sweep.assertRefused(out);
    assert.match(out.stderr, /No palace found/);
  });

  for (const name of [
    "MEMPALACE_QDRANT_API_KEY",
    "MEMPALACE_PGVECTOR_DSN",
    "MEMPALACE_MILVUS_TOKEN",
  ])
    test(`${name}: refused by name, the value nowhere, --dry-run included; --uninstall still works`, () => {
      const value = "remote-credential-value-91";
      const skill = box.install();

      for (const args of [WEEKLY, [...WEEKLY, "--dry-run"]]) {
        const out = sweep.schedule("darwin", skill, args, { [name]: value });
        sweep.assertRefused(out);
        assert.ok(out.stderr.includes(name), out.stderr);
        assert.ok(!out.all.includes(value), "the value reaches no output");
      }
      for (const file of fs.readdirSync(box.home, { recursive: true, encoding: "utf8" })) {
        const full = path.join(box.home, file);
        if (fs.statSync(full).isFile()) assert.ok(!fs.readFileSync(full, "utf8").includes(value));
      }

      assert.equal(sweep.schedule("darwin", skill, WEEKLY).status, 0);
      const removed = sweep.schedule("darwin", skill, ["--uninstall"], { [name]: value });
      assert.equal(removed.status, 0, removed.all);
      assert.deepEqual(sweep.definitionFiles(), []);
    });
});

describe("--run", { skip }, () => {
  beforeEach(reset);

  const cases = [
    [0, "No clusters above threshold", () => box.palace({ drawers: [] })],
    [2, "No palace found", () => box.palace({ listError: "No palace found" })],
    [3, "'glab' CLI", () => fs.rmSync(path.join(box.bin, "glab"))],
  ] as const;

  for (const [code, text, arrange] of cases)
    test(`exits ${code} as curate.ts does, and --log-file receives the output`, () => {
      const skill = box.install();
      const log = path.join(box.root, "run.log");
      arrange();

      const out = sweep.schedule("darwin", skill, ["--run", "--log-file", log]);

      assert.equal(out.status, code, out.all);
      assert.ok(fs.readFileSync(log, "utf8").includes(text), fs.readFileSync(log, "utf8"));
    });

  test("an unknown --set name is refused before anything is read", () => {
    const out = sweep.schedule("darwin", box.install(), [
      "--run",
      "--set",
      "NODE_OPTIONS=--require=x",
    ]);

    assert.equal(out.status, 1, out.all);
    assert.match(out.stderr, /NODE_OPTIONS/);
    assert.deepEqual(box.palaceCalls(), []);
  });
});

describe("Windows (process.platform faked in the installer, the fake schtasks)", { skip }, () => {
  beforeEach(reset);

  test("install, the registered task command files and writes its log, uninstall leaves nothing", () => {
    const fake = installFakeSchtasks();
    after(() => fake.cleanup());
    const task = `\\CrewRig\\${LABEL}`;
    const preload = path.join(box.root, "win32.cjs");
    fs.writeFileSync(preload, `Object.defineProperty(process, "platform", { value: "win32" });`);
    // With platform win32 the manager is `<SystemRoot>\System32\schtasks.exe`: on POSIX, one file name.
    const exe = `${box.root}/win\\System32\\schtasks.exe`;
    fs.copyFileSync(path.join(fake.dir, "schtasks.cjs"), exe);
    fs.chmodSync(exe, 0o755);
    for (const name of ["python3", "glab"])
      fs.copyFileSync(path.join(box.bin, name), path.join(box.bin, `${name}.sh`));
    const hostile = `/abs/a b & "c" %USERNAME% d\\`;
    const env = box.env({
      SystemRoot: `${box.root}/win`,
      PATHEXT: ".sh",
      TEMP: path.join(box.root, "tmp"),
      FAKE_SCHTASKS_DIR: fake.dir,
      MEMPAL_PALACE_PATH: hostile,
    });
    const entry = path.join(box.install(), "scripts", "schedule-curator.ts");
    const installer = (args: readonly string[]): Run =>
      box.run([entry, ...args], { env, nodeArgs: ["--require", preload] });

    const out = installer(WEEKLY);

    assert.equal(out.status, 0, out.all);
    const xml = fs.readFileSync(path.join(fake.dir, `t_${Buffer.from(task).toString("hex")}`));
    const job = parseTask(xml.toString("utf8"));
    const logFile = path.join(box.home, "AppData", "Local", "crewrig", "harness-curator.log");
    assert.deepEqual(job.argv.slice(0, 3), [process.execPath, entry, "--run"]);
    assert.deepEqual(job.argv.slice(-2), ["--log-file", logFile]);
    sweep.assertFiled(sweep.fire({ argv: job.argv, env: { PATH: box.bin } }));
    assert.match(fs.readFileSync(logFile, "utf8"), /Opened: 1 issue/);
    assert.equal(
      box.palaceCalls().find((c) => c.op === "import")?.env?.MEMPAL_PALACE_PATH,
      hostile,
    );

    const removed = installer(["--uninstall"]);
    assert.equal(removed.status, 0, removed.all);
    assert.equal(fake.has(task), false);
  });
});
