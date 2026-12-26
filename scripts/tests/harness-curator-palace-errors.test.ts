// harness-curator-palace-errors.test.ts — a palace that cannot be read is a failure, never an empty one, and
// `--apply --preflight` checks a run without filing anything (spec 0258 requirement 13, deviations (u) and (w);
// spec 0323 R11 (c) and (d)). The installed copy of the built skill runs against a stand-in `mempalace` package and
// stand-in forge CLIs (lib/harness-curator-installed.ts). With no cluster to file, each host is asked by name, so
// a self-managed GitLab login is enough for the preflight and for the installer (PR #2628, finding i1-F3).
// POSIX only.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, beforeEach, describe, test } from "node:test";

import { scheduling } from "./lib/harness-curator-definitions.ts";
import { AUTH_SECRET, friction, makeSandbox } from "./lib/harness-curator-installed.ts";
import type { Run, Sandbox } from "./lib/harness-curator-installed.ts";

const skip = process.platform === "win32" ? "POSIX only: sh stand-ins on PATH" : undefined;
const box = skip === undefined ? makeSandbox() : undefined;
const skill = box?.install();
after(() => box?.cleanup());

const curate = (args: readonly string[], env: Record<string, string> = {}): Run =>
  box!.run([path.join(skill!, "scripts", "curate.ts"), ...args], { env: box!.env(env) });

const SELF_MANAGED = "git.acme.test";
// gitlab.com is never logged in here; the self-managed login is known by one source only.
const SOURCES = [
  ["CREWRIG_GITLAB_HOSTS", { CREWRIG_GITLAB_HOSTS: SELF_MANAGED }, undefined],
  ["`glab config get host`", {}, SELF_MANAGED],
] as const;

const NOTHING_TO_FILE = /no issues to open|nothing to file|No clusters above threshold/i;
const APPLY_MODES = [["--apply"], ["--apply", "--preflight"]] as const;

function reset(): void {
  box!.forget();
  box!.palace({ drawers: [] });
  fs.rmSync(path.join(box!.bin, "gh"), { force: true });
  box!.forge("glab");
}

function assertFailure(out: Run, text: string): void {
  assert.equal(out.status, 2, out.all);
  assert.ok(out.stderr.includes(text), `the library's text on stderr: ${out.stderr}`);
  assert.doesNotMatch(out.all, NOTHING_TO_FILE);
  assert.deepEqual(box!.created(), []);
}

describe("an unreadable palace is a curator failure", { skip }, () => {
  beforeEach(reset);

  const failures = [
    ["no palace", { listError: "No palace found" }, "No palace found"],
    ["backend", { listError: "Backend open failed" }, "Backend open failed"],
    [
      "drawer read",
      { drawers: [friction("d1")], getErrors: { d1: "Drawer read failed: disk I/O error" } },
      "Drawer read failed: disk I/O error",
    ],
  ] as const;

  for (const mode of APPLY_MODES) {
    for (const [name, palace, text] of failures) {
      test(`${name}, ${mode.join(" ")}: exit 2 with the library's text`, () => {
        box!.palace(palace);

        const out = curate(mode);

        assertFailure(out, text);
      });
    }

    test(`a drawer deleted between listing and read is skipped, the others kept (${mode.join(" ")})`, () => {
      box!.palace({
        drawers: [friction("d1"), friction("d2"), friction("d3")],
        getErrors: { d2: "Drawer not found: d2" },
      });

      const out = curate(mode);

      assert.equal(out.status, 0, out.all);
      const read = box!.palaceCalls().filter((c) => c.op === "get");
      assert.ok(
        read.some((c) => c.id === "d3"),
        "the read goes on past the gone drawer",
      );
      const titles = box!.created().map((c) => c.argv.join(" "));
      if (mode.length === 1) {
        assert.equal(titles.length, 2, out.all);
        assert.match(titles.join("\n"), /installed-d1[\s\S]*installed-d3/);
        assert.doesNotMatch(titles.join("\n"), /installed-d2/);
      } else assert.deepEqual(titles, []);
    });

    test(`a readable empty wing is exit 0 (${mode.join(" ")})`, () => {
      const out = curate(mode);

      assert.equal(out.status, 0, out.all);
      assert.deepEqual(box!.created(), []);
    });
  }

  test("--deep: a listing error is exit 2, not an empty review", () => {
    box!.palace({ listError: "Backend open failed" });

    const out = curate(["--deep"]);

    assertFailure(out, "Backend open failed");
  });

  test("the default dry run: exit 2 and no JSON of zero clusters", () => {
    box!.palace({ listError: "No palace found" });

    const out = curate([]);

    assertFailure(out, "No palace found");
    assert.equal(out.stdout, "");
  });
});

describe("--apply --preflight", { skip }, () => {
  beforeEach(() => {
    reset();
    box!.palace({ drawers: [friction("d1")] });
  });

  const PREFLIGHT = ["--apply", "--preflight"];

  test("a run that can proceed: exit 0; it files, stamps and writes nothing", () => {
    const out = curate(PREFLIGHT);

    assert.equal(out.status, 0, out.all);
    assert.deepEqual(
      box!.forgeCalls().map((c) => c.argv.join(" ")),
      ["auth status --hostname gitlab.com"],
    );
    assert.deepEqual(
      box!.palaceCalls().filter((c) => c.op === "update"),
      [],
    );
    assert.ok(!out.all.includes(AUTH_SECRET), "no output of `auth status`");
  });

  test("no interpreter: exit 2 naming it", () => {
    const out = curate(PREFLIGHT, { MEMPALACE_PYTHON: path.join(box!.root, "no-such-python") });

    assert.equal(out.status, 2, out.all);
    assert.match(out.stderr, /no-such-python not found/);
  });

  test("no mempalace package: exit 2 naming it", () => {
    const out = curate(PREFLIGHT, { MEMPALACE_PYTHON: box!.bare });

    assert.equal(out.status, 2, out.all);
    assert.match(out.stderr, /failed to import mempalace/);
  });

  test("the forge CLI of a target is absent: exit 3 naming it", () => {
    fs.rmSync(path.join(box!.bin, "glab"));

    const out = curate(PREFLIGHT);

    assert.equal(out.status, 3, out.all);
    assert.match(out.stderr, /'glab' CLI to be installed/);
  });

  test("the forge CLI is not logged in: exit 3, and its status text is not printed", () => {
    box!.forge("glab", false);

    const out = curate(PREFLIGHT);

    assert.equal(out.status, 3, out.all);
    assert.match(out.stderr, /'glab' to be logged in to gitlab\.com/);
    assert.ok(!out.all.includes(AUTH_SECRET), "no output of `auth status`");
  });

  test("two causes are both named", () => {
    box!.forge("glab", false);
    box!.palace({
      drawers: [friction("d1"), friction("d2", "https://github.com/acme/crewrig-config")],
    });

    const out = curate(PREFLIGHT);

    assert.equal(out.status, 3, out.all);
    assert.match(out.stderr, /'glab' to be logged in/);
    assert.match(out.stderr, /'gh' CLI to be installed/);
  });

  test("gh is not asked for when every target is on GitLab", () => {
    box!.forge("gh", false);

    const out = curate(PREFLIGHT);

    assert.equal(out.status, 0, out.all);
    assert.deepEqual(
      box!.forgeCalls().filter((c) => c.cli === "gh"),
      [],
    );
  });

  test("with no cluster to file, one forge CLI must still be logged in: else exit 3", () => {
    box!.palace({ drawers: [] });
    box!.forge("glab", false);

    const out = curate(PREFLIGHT);

    assert.equal(out.status, 3, out.all);
    assert.ok(!out.all.includes(AUTH_SECRET));
  });

  for (const [source, env, configHost] of SOURCES) {
    test(`no cluster, gitlab.com logged out, a self-managed host from ${source}: exit 0`, () => {
      box!.palace({ drawers: [] });
      box!.forge("glab", [SELF_MANAGED], configHost);

      const out = curate(PREFLIGHT, env);

      assert.equal(out.status, 0, out.all);
      assert.ok(!out.all.includes(AUTH_SECRET), "no output of `auth status`");
    });
  }

  test("no cluster and no host logged in, no gh, no tea: exit 3 after asking hosts by name", () => {
    box!.palace({ drawers: [] });
    box!.forge("glab", false, "git2.acme.test");

    const out = curate(PREFLIGHT, { CREWRIG_GITLAB_HOSTS: SELF_MANAGED });

    assert.equal(out.status, 3, out.all);
    const asked = box!.forgeCalls().filter((c) => c.argv[0] === "auth");
    assert.deepEqual(
      asked.map((c) => c.argv.slice(0, 3).join(" ")),
      asked.map(() => "auth status --hostname"),
    );
    assert.deepEqual(
      new Set(asked.map((c) => c.argv[3])),
      new Set(["gitlab.com", SELF_MANAGED, "git2.acme.test"]),
    );
    assert.ok(
      out.stderr.includes(
        "Hosts asked: gitlab.com, git.acme.test, git2.acme.test. A self-managed GitLab under another name must be listed in CREWRIG_GITLAB_HOSTS.",
      ),
      out.stderr,
    );
    assert.ok(!out.all.includes(AUTH_SECRET), "no output of `auth status`");
  });

  test("--preflight without --apply is a usage error: exit 1, nothing read", () => {
    const out = curate(["--preflight"]);

    assert.equal(out.status, 1, out.all);
    assert.match(out.stderr, /--preflight is valid only with --apply/);
    assert.deepEqual(box!.palaceCalls(), []);
  });
});

describe("the installer with no cluster to file", { skip }, () => {
  let own: Sandbox;
  beforeEach(() => {
    own = makeSandbox();
  });
  afterEach(() => own.cleanup());

  const install = (env: Record<string, string>): Run =>
    scheduling(own).schedule("linux", own.install(), ["--frequency", "weekly", "--hour", "9"], env);

  for (const [source, env, configHost] of SOURCES) {
    test(`a self-managed login known from ${source} registers the job`, () => {
      own.forge("glab", [SELF_MANAGED], configHost);

      const out = install(env);

      assert.equal(out.status, 0, out.all);
      assert.equal(scheduling(own).registrations().length, 1);
      assert.ok(!out.all.includes(AUTH_SECRET), "no output of `auth status`");
    });
  }

  test("no host logged in, no gh, no tea: exit 1, nothing registered", () => {
    own.forge("glab", false, SELF_MANAGED);

    const out = install({});

    scheduling(own).assertRefused(out);
    assert.ok(!out.all.includes(AUTH_SECRET), "no output of `auth status`");
  });
});
