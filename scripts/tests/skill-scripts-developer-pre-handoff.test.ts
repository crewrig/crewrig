// skill-scripts-developer-pre-handoff.test.ts — black-box test of developer/scripts/pre-handoff.ts
// (spec 0295 R3, R4), written from the spec: scope, lost and added non-ASCII characters, lost
// executable bit, --json shape, --help, exit codes 2 and 3, and a run from a copy of the whole
// skill directory under every package layout. Also --only-scope (a shared worktree: the changed
// files outside the declared scope are left out), the default output held byte-identical, and two
// path fixes: a path with a space, and a run from a subdirectory. Every run uses throwaway local
// repositories and no network.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { type Layout, LAYOUT_PACKAGE } from "./lib/skill-scripts-observe.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const SKILL_DIR = path.join(REPO, "artifacts", "core", "skills", "developer");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "developer-pre-handoff-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));
assert.ok(!root.startsWith(REPO), "the fixtures must live outside the repository");

const ENV = { HOME: root, PATH: process.env["PATH"] ?? "", LC_ALL: "C" };
const WARNING = /\bWarning\b|MODULE_TYPELESS_PACKAGE_JSON|ExperimentalWarning|DeprecationWarning/;

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}
interface Envelope {
  ok: boolean;
  data: {
    base: string;
    scope: string[] | null;
    changed: { path: string; status: string }[];
    excluded?: number;
  } | null;
  findings: { rule: string; message: string; severity?: string }[];
}

const run = (cwd: string, args: readonly string[], skillDir = SKILL_DIR): Run => {
  const r = spawnSync(
    process.execPath,
    [path.join(skillDir, "scripts", "pre-handoff.ts"), ...args],
    {
      cwd,
      env: ENV,
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};
const envelope = (r: Run): Envelope => {
  const lines = r.stdout.split("\n").filter((l) => l !== "");
  assert.equal(lines.length, 1, `expected exactly one stdout line, got: ${r.stdout}`);
  return JSON.parse(lines[0] as string) as Envelope;
};
const rules = (r: Run): string[] => envelope(r).findings.map((f) => f.rule);

let counter = 0;
const git = (cwd: string, ...args: string[]): void => {
  const r = spawnSync("git", args, { cwd, env: ENV, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
};
const put = (cwd: string, file: string, body: string, mode?: number): void => {
  const target = path.join(cwd, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
  if (mode !== undefined) fs.chmodSync(target, mode);
};

/** A repository with one commit: src/a.txt, src/doc.md (with arrows), bin/run.sh (executable). */
function repo(): string {
  const dir = path.join(root, `repo-${++counter}`);
  fs.mkdirSync(dir);
  git(dir, "init", "-q");
  git(dir, "symbolic-ref", "HEAD", "refs/heads/main");
  git(dir, "config", "user.name", "Fixture");
  git(dir, "config", "user.email", "fixture@example.invalid");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "config", "core.fileMode", "true");
  put(dir, "src/a.txt", "one\n");
  put(dir, "src/doc.md", "key → value\n");
  put(dir, "bin/run.sh", "#!/bin/sh\necho hi\n", 0o755);
  put(dir, "README.md", "readme\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "initial");
  return dir;
}

describe("pre-handoff: success, --help and --json", () => {
  test("a diff inside the scope with only ASCII exits 0 and lists the changed file", () => {
    const dir = repo();
    put(dir, "src/a.txt", "one\ntwo\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const env = envelope(r);
    assert.equal(env.ok, true);
    assert.deepEqual(env.findings, []);
    assert.deepEqual(env.data, {
      base: "HEAD",
      scope: ["src/"],
      changed: [{ path: "src/a.txt", status: "M" }],
    });
  });

  test("a clean tree exits 0 with no changed file", () => {
    const r = run(repo(), ["--json"]);
    assert.equal(r.status, 0);
    assert.deepEqual(envelope(r).data?.changed, []);
  });

  test("--help prints the usage on stdout, nothing on stderr, exit 0", () => {
    const r = run(os.tmpdir(), ["--help"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^Usage: node pre-handoff\.ts/);
    assert.equal(r.stderr, "");
  });

  test("without --json the findings go to stdout and the summary names the counts", () => {
    const dir = repo();
    put(dir, "README.md", "readme\nmore\n");
    const r = run(dir, ["--scope", "src/"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /error scope: README\.md/);
    assert.match(r.stdout, /1 changed file\(s\) against HEAD, 1 error\(s\), 0 warning\(s\)/);
  });

  test("--json on a failure: ok false, every finding carries rule and message, text on stderr", () => {
    const dir = repo();
    put(dir, "README.md", "readme\nmore\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1);
    const env = envelope(r);
    assert.equal(env.ok, false);
    for (const f of env.findings) {
      assert.ok(f.rule.length > 0);
      assert.ok(f.message.length > 0);
    }
    assert.match(r.stderr, /pre-handoff\.ts: 1 changed file/);
  });
});

describe("pre-handoff: scope", () => {
  test("a modified file outside the scope is an error finding naming it", () => {
    const dir = repo();
    put(dir, "src/a.txt", "one\ntwo\n");
    put(dir, "README.md", "readme\nmore\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1);
    const f = envelope(r).findings;
    assert.equal(f.length, 1);
    assert.equal(f[0]?.rule, "scope");
    assert.match(f[0]?.message ?? "", /README\.md/);
  });

  test("an untracked file outside the scope is reported too", () => {
    const dir = repo();
    put(dir, "notes.txt", "scratch\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1);
    assert.deepEqual(rules(r), ["scope"]);
    assert.deepEqual(envelope(r).data?.changed, [{ path: "notes.txt", status: "A" }]);
  });

  test("a file entry, a directory entry and a glob each cover their files", () => {
    const dir = repo();
    put(dir, "src/a.txt", "one\ntwo\n");
    put(dir, "README.md", "readme\nmore\n");
    put(dir, "bin/new.sh", "x\n");
    assert.equal(
      run(dir, ["--scope", "src/a.txt", "--scope", "README.md", "--scope", "bin/*.sh"]).status,
      0,
    );
    assert.equal(run(dir, ["--scope=src", "--scope=README.md", "--scope=bin/**"]).status, 0);
    assert.deepEqual(rules(run(dir, ["--scope", "src/*.txt", "--json"])), ["scope", "scope"]);
  });

  test("without --scope the check is skipped and the data lists the changed files", () => {
    const dir = repo();
    put(dir, "README.md", "readme\nmore\n");
    const r = run(dir, ["--json"]);
    assert.equal(r.status, 0);
    assert.equal(envelope(r).data?.scope, null);
    assert.deepEqual(envelope(r).data?.changed, [{ path: "README.md", status: "M" }]);
  });
});

describe("pre-handoff: non-ASCII characters", () => {
  test("an arrow replaced by -> is an error finding naming the file and the character", () => {
    const dir = repo();
    put(dir, "src/doc.md", "key -> value\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1);
    const f = envelope(r).findings;
    assert.deepEqual(
      f.map((x) => x.rule),
      ["non-ascii-lost"],
    );
    assert.match(f[0]?.message ?? "", /src\/doc\.md/);
    assert.match(f[0]?.message ?? "", /→/);
    assert.match(f[0]?.message ?? "", /U\+2192/);
  });

  test("an arrow kept on a rewritten line is not lost", () => {
    const dir = repo();
    put(dir, "src/doc.md", "key → other value\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(envelope(r).findings, []);
  });

  test("an added non-ASCII character is a warning: listed, exit 0", () => {
    const dir = repo();
    put(dir, "src/a.txt", "one\ncafé\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 0);
    const f = envelope(r).findings;
    assert.equal(f[0]?.rule, "non-ascii-added");
    assert.equal(f[0]?.severity, "warning");
    assert.equal(envelope(r).ok, true);
  });

  test("a non-ASCII character in an untracked file is a warning", () => {
    const dir = repo();
    put(dir, "src/new.txt", "naïve\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 0);
    assert.deepEqual(rules(r), ["non-ascii-added"]);
  });

  test("a content line that starts with ++ or -- is not mistaken for a file header", () => {
    const dir = repo();
    put(dir, "src/a.txt", "-- caf\u00e9 removed later\n++ \u00e9 kept\n");
    git(dir, "commit", "-q", "-am", "add lines with operators");
    put(dir, "src/a.txt", "++ \u00e9 kept\n++ na\u00efve\n");
    const r = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1, r.stdout);
    const f = envelope(r).findings;
    assert.deepEqual(
      f.map((x) => x.rule),
      ["non-ascii-lost", "non-ascii-added"],
    );
    assert.match(f[0]?.message ?? "", /U\+00E9/);
    assert.match(f[1]?.message ?? "", /\u00ef/);
  });

  test("a staged change is reviewed like an unstaged one", () => {
    const dir = repo();
    put(dir, "src/doc.md", "key -> value\n");
    git(dir, "add", "src/doc.md");
    assert.deepEqual(rules(run(dir, ["--json"])), ["non-ascii-lost"]);
  });
});

describe("pre-handoff: executable bit and --base", () => {
  test("a file that went from 100755 to 100644 is an error finding", () => {
    const dir = repo();
    fs.chmodSync(path.join(dir, "bin/run.sh"), 0o644);
    const r = run(dir, ["--json"]);
    assert.equal(r.status, 1);
    const f = envelope(r).findings;
    assert.deepEqual(
      f.map((x) => x.rule),
      ["mode-lost"],
    );
    assert.match(f[0]?.message ?? "", /bin\/run\.sh/);
    assert.match(f[0]?.message ?? "", /100755 to 100644/);
  });

  test("a deleted executable file is not a lost mode", () => {
    const dir = repo();
    fs.rmSync(path.join(dir, "bin/run.sh"));
    assert.equal(run(dir, ["--json"]).status, 0);
  });

  test("--base includes the commits of the branch", () => {
    const dir = repo();
    git(dir, "checkout", "-q", "-b", "work");
    put(dir, "src/doc.md", "key -> value\n");
    git(dir, "commit", "-q", "-am", "replace the arrow");
    assert.equal(run(dir, ["--json"]).status, 0, "against HEAD the tree is clean");
    const r = run(dir, ["--base", "main", "--json"]);
    assert.equal(r.status, 1);
    assert.deepEqual(rules(r), ["non-ascii-lost"]);
    assert.equal(envelope(r).data?.base, "main");
  });

  test("--since checks only the work after the given commit on a branch that already has commits", () => {
    const dir = repo();
    git(dir, "checkout", "-q", "-b", "work");
    put(dir, "src/earlier.md", "earlier work\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "earlier work");
    const before = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      env: ENV,
      encoding: "utf8",
    }).stdout.trim();
    put(dir, "src/doc.md", "key → value (fixed)\n");
    git(dir, "commit", "-q", "-am", "review fix");
    const scope = ["--scope", "src/doc.md"];
    const wide = run(dir, ["--base", "main", ...scope, "--json"]);
    assert.deepEqual(
      rules(wide),
      ["scope"],
      "against the branch base an earlier file is out of scope",
    );
    const r = run(dir, ["--since", before, ...scope, "--json"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(envelope(r).data?.base, before);
    assert.deepEqual(
      envelope(r).data?.changed.map((c) => c.path),
      ["src/doc.md"],
    );
    assert.equal(run(dir, ["--since=" + before, ...scope]).status, 0);
  });

  test("--since still reports a lost character in the fix commit", () => {
    const dir = repo();
    git(dir, "checkout", "-q", "-b", "work");
    put(dir, "src/doc.md", "key -> value\n");
    git(dir, "commit", "-q", "-am", "replace the arrow");
    const r = run(dir, ["--since", "main", "--json"]);
    assert.equal(r.status, 1);
    assert.deepEqual(rules(r), ["non-ascii-lost"]);
  });

  test("--since with --base, or twice, is a usage error; an unknown ref exits 3", () => {
    const dir = repo();
    for (const args of [
      ["--since", "main", "--base", "main"],
      ["--base", "main", "--since", "main"],
      ["--since", "main", "--since", "main"],
      ["--since"],
    ]) {
      const r = run(dir, args);
      assert.equal(r.status, 2, args.join(" "));
      assert.match(r.stderr, /pre-handoff\.ts:/);
    }
    assert.match(run(dir, ["--since", "main", "--base", "main"]).stderr, /mutually exclusive/);
    assert.equal(run(dir, ["--since", "no-such-ref"]).status, 3);
  });

  test("--help documents --since", () => {
    assert.match(run(repo(), ["--help"]).stdout, /--since <ref>/);
  });
});

describe("pre-handoff: usage and precondition errors", () => {
  test("an unknown option, a missing value and an extra argument exit 2", () => {
    const dir = repo();
    for (const args of [["--nope"], ["--scope"], ["--base="], ["stray"]]) {
      const r = run(dir, args);
      assert.equal(r.status, 2, args.join(" "));
      assert.equal(r.stdout, "", args.join(" "));
      assert.match(r.stderr, /pre-handoff\.ts:/);
    }
  });

  test("--json on exit 2 still prints the object: ok false, data null, rule usage", () => {
    const r = run(repo(), ["--nope", "--json"]);
    assert.equal(r.status, 2);
    const env = envelope(r);
    assert.equal(env.ok, false);
    assert.equal(env.data, null);
    assert.deepEqual(rules(r), ["usage"]);
  });

  test("outside a git repository: exit 3 with a message, rule precondition, nothing written", () => {
    const dir = fs.mkdtempSync(path.join(root, "plain-"));
    const r = run(dir, ["--json"]);
    assert.equal(r.status, 3);
    const env = envelope(r);
    assert.equal(env.ok, false);
    assert.equal(env.data, null);
    assert.deepEqual(rules(r), ["precondition"]);
    assert.match(env.findings[0]?.message ?? "", /not inside a git repository/);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test("an unknown base ref exits 3", () => {
    const r = run(repo(), ["--base", "no-such-ref", "--json"]);
    assert.equal(r.status, 3);
    assert.deepEqual(rules(r), ["precondition"]);
  });

  test("the script writes nothing: the tree and the index are unchanged by a run", () => {
    const dir = repo();
    put(dir, "src/doc.md", "key -> value\n");
    const before = spawnSync("git", ["status", "--porcelain=v2"], {
      cwd: dir,
      env: ENV,
      encoding: "utf8",
    }).stdout;
    run(dir, ["--scope", "src/"]);
    const after = spawnSync("git", ["status", "--porcelain=v2"], {
      cwd: dir,
      env: ENV,
      encoding: "utf8",
    }).stdout;
    assert.equal(after, before);
  });
});

describe("pre-handoff from a copy of the whole skill directory", () => {
  for (const layout of Object.keys(LAYOUT_PACKAGE) as Layout[]) {
    test(`layout ${layout}: runs with no Node warning`, () => {
      const dir = path.join(root, "copies", layout, "developer");
      fs.mkdirSync(dir, { recursive: true });
      fs.cpSync(SKILL_DIR, dir, { recursive: true });
      const pkg = LAYOUT_PACKAGE[layout];
      if (pkg !== undefined) fs.writeFileSync(path.join(dir, "package.json"), pkg);

      const work = repo();
      put(work, "src/doc.md", "key -> value\n");
      const r = run(work, ["--scope", "src/", "--json"], dir);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.doesNotMatch(r.stderr, WARNING);
      assert.deepEqual(rules(r), ["non-ascii-lost"]);
      const help = run(work, ["--help"], dir);
      assert.equal(help.status, 0);
      assert.equal(help.stderr, "");
    });
  }
});

/** repo() plus committed siblings: other/doc.md (an arrow), other/notes.md, src/tool.sh (executable). */
function shared(): string {
  const dir = repo();
  put(dir, "other/doc.md", "key → value\n");
  put(dir, "other/notes.md", "plain\n");
  put(dir, "src/tool.sh", "#!/bin/sh\n", 0o755);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "siblings and an executable in scope");
  return dir;
}

describe("pre-handoff: --only-scope", () => {
  test("a clean own file and a sibling that lost a non-ASCII character: --only-scope exits 0", () => {
    const dir = shared();
    put(dir, "other/doc.md", "key -> value\n");
    put(dir, "src/a.txt", "one\ntwo\n");
    const plain = run(dir, ["--scope", "src/a.txt", "--json"]);
    assert.equal(plain.status, 1, "without the flag the sibling's loss is an error");
    assert.deepEqual(rules(plain), ["scope", "non-ascii-lost"]);
    const r = run(dir, ["--only-scope", "--scope", "src/a.txt", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const env = envelope(r);
    assert.equal(env.ok, true);
    assert.deepEqual(env.findings, []);
    assert.deepEqual(env.data?.changed, [{ path: "src/a.txt", status: "M" }]);
    assert.equal(env.data?.excluded, 1);
  });

  test("every finding family is restricted: the siblings' findings are left out", () => {
    const dir = shared();
    put(dir, "README.md", "readme\nmore\n"); // scope
    fs.chmodSync(path.join(dir, "bin/run.sh"), 0o644); // mode-lost
    put(dir, "other/doc.md", "key -> value\n"); // non-ascii-lost
    put(dir, "other/notes.md", "plain café\n"); // non-ascii-added
    put(dir, "src/a.txt", "one\ntwo\n"); // the agent's own file, clean
    const plain = run(dir, ["--scope", "src/", "--json"]);
    assert.deepEqual(
      [...new Set(rules(plain))].sort(),
      ["mode-lost", "non-ascii-added", "non-ascii-lost", "scope"],
      "without the flag every family fires on a sibling",
    );
    const r = run(dir, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).findings, []);
    assert.equal(envelope(r).data?.excluded, 4);
  });

  test("every finding family is still reported for the in-scope files", () => {
    // The scope family has no in-scope case: a file inside the scope is never outside it.
    const dir = shared();
    put(dir, "README.md", "readme\nmore\n");
    fs.chmodSync(path.join(dir, "bin/run.sh"), 0o644);
    put(dir, "other/doc.md", "key -> value\n");
    put(dir, "src/a.txt", "one\ncafé\n"); // non-ascii-added (warning)
    put(dir, "src/doc.md", "key -> value\n"); // non-ascii-lost
    fs.chmodSync(path.join(dir, "src/tool.sh"), 0o644); // mode-lost
    const r = run(dir, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const f = envelope(r).findings;
    assert.deepEqual(
      f.map((x) => x.rule),
      ["non-ascii-added", "non-ascii-lost", "mode-lost"],
    );
    assert.equal(f[0]?.severity, "warning");
    assert.equal(envelope(r).data?.excluded, 3);
  });

  test("without --scope it is a usage error, exit 2", () => {
    const dir = repo();
    const r = run(dir, ["--only-scope"]);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /pre-handoff\.ts: --only-scope needs --scope/);
    assert.deepEqual(rules(run(dir, ["--only-scope", "--json"])), ["usage"]);
  });

  test("it takes no value: --only-scope=x, and a path after it, exit 2", () => {
    const dir = repo();
    for (const args of [
      ["--only-scope=x", "--scope", "src/"],
      ["--only-scope=", "--scope", "src/"],
      ["--only-scope", "--scope", "src/", "src/"],
    ]) {
      const r = run(dir, args);
      assert.equal(r.status, 2, args.join(" "));
      assert.equal(r.stdout, "", args.join(" "));
      assert.match(r.stderr, /pre-handoff\.ts:/);
    }
    assert.match(run(dir, ["--only-scope=x", "--scope", "src/"]).stderr, /takes no value/);
  });

  test("the informational line is printed on every run with the flag, and data.excluded counts the left-out files", () => {
    const dir = shared();
    put(dir, "other/doc.md", "key -> value\n");
    put(dir, "src/a.txt", "one\ntwo\n");
    const text = run(dir, ["--only-scope", "--scope", "src/"]);
    assert.equal(text.status, 0, text.stdout + text.stderr);
    assert.equal(
      text.stdout,
      "pre-handoff.ts: 1 changed file(s) outside the declared scope not examined (--only-scope)\n" +
        "pre-handoff.ts: 1 changed file(s) against HEAD, 0 error(s), 0 warning(s)\n",
    );
    const json = run(dir, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(json.status, 0);
    assert.equal(envelope(json).data?.excluded, 1);
    assert.match(
      json.stderr,
      /^pre-handoff\.ts: 1 changed file\(s\) outside the declared scope not examined/,
    );
    const plain = run(dir, ["--scope", "src/", "--json"]);
    assert.equal(plain.status, 1);
    assert.equal(
      Object.hasOwn(envelope(plain).data ?? {}, "excluded"),
      false,
      "without the flag the data has no excluded key",
    );
    assert.doesNotMatch(plain.stdout + plain.stderr, /not examined/);
  });

  test("a scope-empty warning when no changed file matches but some were left out, exit 0", () => {
    const dir = shared();
    put(dir, "other/doc.md", "key -> value\n");
    const r = run(dir, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(envelope(r).ok, true);
    assert.deepEqual(rules(r), ["scope-empty"]);
    assert.equal(envelope(r).findings[0]?.severity, "warning");
    assert.match(envelope(r).findings[0]?.message ?? "", /src\/.*left out/);
    assert.deepEqual(envelope(r).data?.changed, []);
    assert.equal(envelope(r).data?.excluded, 1);
  });

  test("no scope-empty warning on a clean tree; the line reports 0", () => {
    const dir = shared();
    const r = run(dir, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(r.status, 0);
    assert.deepEqual(envelope(r).findings, []);
    assert.equal(envelope(r).data?.excluded, 0);
    assert.equal(
      run(dir, ["--only-scope", "--scope", "src/"]).stdout,
      "pre-handoff.ts: 0 changed file(s) outside the declared scope not examined (--only-scope)\n" +
        "pre-handoff.ts: 0 changed file(s) against HEAD, 0 error(s), 0 warning(s)\n",
    );
  });

  test("scope entries are read as --scope reads them: ./ prefix, no slash, glob", () => {
    const dir = shared();
    put(dir, "other/doc.md", "key -> value\n");
    put(dir, "src/a.txt", "one\ntwo\n");
    for (const entry of ["./src/", "src", "src/*.txt", "src/**"]) {
      const r = run(dir, ["--only-scope", `--scope=${entry}`, "--json"]);
      assert.equal(r.status, 0, `${entry}: ${r.stdout}${r.stderr}`);
      assert.deepEqual(envelope(r).data?.changed, [{ path: "src/a.txt", status: "M" }], entry);
    }
  });

  test("--base and --since filter the committed changes of other authors too", () => {
    const dir = shared();
    git(dir, "checkout", "-q", "-b", "work");
    put(dir, "other/doc.md", "key -> value\n");
    git(dir, "add", "other/doc.md");
    git(dir, "commit", "-q", "-m", "a sibling's commit");
    put(dir, "src/a.txt", "one\ntwo\n");
    const scoped = run(dir, ["--base", "main", "--only-scope", "--scope", "src/", "--json"]);
    assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
    assert.deepEqual(envelope(scoped).data?.changed, [{ path: "src/a.txt", status: "M" }]);
    assert.equal(envelope(scoped).data?.excluded, 1);
    assert.equal(run(dir, ["--since", "main", "--only-scope", "--scope", "src/"]).status, 0);
    const wide = run(dir, ["--base", "main", "--scope", "src/", "--json"]);
    assert.equal(wide.status, 1);
    assert.deepEqual(rules(wide), ["scope", "non-ascii-lost"]);
  });

  test("a deleted file is examined by its path: in scope it counts, out of scope it is left out", () => {
    const inScope = shared();
    fs.rmSync(path.join(inScope, "src/a.txt")); // committed by repo(), so this is a deletion
    const r = run(inScope, ["--only-scope", "--scope", "src/a.txt", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).data?.changed, [{ path: "src/a.txt", status: "D" }]);
    assert.equal(envelope(r).data?.excluded, 0);

    const outOfScope = shared();
    fs.rmSync(path.join(outOfScope, "other/notes.md"));
    assert.deepEqual(rules(run(outOfScope, ["--scope", "src/", "--json"])), ["scope"]);
    const left = run(outOfScope, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(left.status, 0);
    assert.deepEqual(rules(left), ["scope-empty"]);
    assert.equal(envelope(left).data?.excluded, 1);
  });

  test("a rename is an add and a delete: both paths must be declared", () => {
    const dir = shared();
    git(dir, "mv", "src/a.txt", "src/b.txt");
    const both = run(dir, [
      "--only-scope",
      "--scope",
      "src/a.txt",
      "--scope",
      "src/b.txt",
      "--json",
    ]);
    assert.equal(both.status, 0, both.stdout + both.stderr);
    assert.deepEqual(envelope(both).data?.changed, [
      { path: "src/a.txt", status: "D" },
      { path: "src/b.txt", status: "A" },
    ]);
    assert.equal(envelope(both).data?.excluded, 0);

    const newOnly = run(dir, ["--only-scope", "--scope", "src/b.txt", "--json"]);
    assert.equal(newOnly.status, 0, newOnly.stdout + newOnly.stderr);
    assert.deepEqual(envelope(newOnly).data?.changed, [{ path: "src/b.txt", status: "A" }]);
    assert.equal(envelope(newOnly).data?.excluded, 1);

    const elsewhere = shared();
    git(elsewhere, "mv", "other/notes.md", "other/n2.md");
    const none = run(elsewhere, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(none.status, 0);
    assert.deepEqual(rules(none), ["scope-empty"]);
    assert.equal(envelope(none).data?.excluded, 2);
  });

  test("an untracked file outside the scope is left out: its non-ASCII content is not examined", () => {
    const dir = repo();
    put(dir, "notes.txt", "café\n"); // untracked; a warning if it were examined
    put(dir, "src/a.txt", "one\ntwo\n");
    assert.deepEqual(rules(run(dir, ["--scope", "src/", "--json"])), ["scope", "non-ascii-added"]);
    const r = run(dir, ["--only-scope", "--scope", "src/", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(rules(r), []);
    assert.deepEqual(envelope(r).data?.changed, [{ path: "src/a.txt", status: "M" }]);
    assert.equal(envelope(r).data?.excluded, 1);
  });

  test("--help documents --only-scope", () => {
    assert.match(run(repo(), ["--help"]).stdout, /--only-scope/);
  });
});

describe("pre-handoff: scope-unmatched (--only-scope)", () => {
  test("an absolute path, '.', a typo and a subdirectory-relative entry each warn; exit stays 0", () => {
    const dir = shared();
    put(dir, "src/a.txt", "one\ntwo\n");
    const cases: [string, string][] = [
      [dir, path.join(dir, "src/a.txt")],
      [dir, "."],
      [dir, "scr/"],
      [path.join(dir, "src"), "a.txt"],
    ];
    for (const [cwd, entry] of cases) {
      const r = run(cwd, ["--only-scope", "--scope", entry, "--json"]);
      assert.equal(r.status, 0, `${entry}: ${r.stdout}${r.stderr}`);
      const unmatched = envelope(r).findings.filter((f) => f.rule === "scope-unmatched");
      assert.equal(unmatched.length, 1, entry);
      assert.equal(unmatched[0]?.severity, "warning", entry);
      assert.ok(unmatched[0]?.message.includes(entry), entry);
    }
    const absolute = run(dir, ["--only-scope", "--scope", path.join(dir, "src/a.txt"), "--json"]);
    assert.deepEqual(rules(absolute), ["scope-empty", "scope-unmatched"]);
    const text = run(dir, ["--only-scope", "--scope", "."]);
    assert.match(text.stdout, /^warning scope-unmatched: --scope \. matches no tracked/m);
  });

  test("an unmodified existing file and a glob matching a tracked file raise no scope-unmatched", () => {
    const dir = shared();
    for (const entry of ["src/a.txt", "src/*.txt", "src/"]) {
      const r = run(dir, ["--only-scope", "--scope", entry, "--json"]);
      assert.equal(r.status, 0, `${entry}: ${r.stdout}${r.stderr}`);
      assert.deepEqual(rules(r), [], entry);
    }
    put(dir, "other/doc.md", "key -> value\n"); // a sibling's change only
    const sibling = run(dir, ["--only-scope", "--scope", "src/a.txt", "--json"]);
    assert.deepEqual(rules(sibling), ["scope-empty"]);
  });

  test("a declared file that is new, untracked or removed from the index is matched by its change", () => {
    const dir = shared();
    put(dir, "src/new.txt", "fresh\n"); // untracked: only the changed list holds it
    git(dir, "rm", "-q", "other/notes.md"); // removed from the index: not in git ls-files
    const r = run(dir, [
      "--only-scope",
      "--scope",
      "src/new.txt",
      "--scope",
      "other/notes.md",
      "--json",
    ]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).data?.changed, [
      { path: "other/notes.md", status: "D" },
      { path: "src/new.txt", status: "A" },
    ]);
    assert.deepEqual(rules(r), []);
  });

  test("without --only-scope an unmatched entry raises no scope-unmatched", () => {
    const dir = shared();
    put(dir, "src/a.txt", "one\ntwo\n");
    const r = run(dir, ["--scope", path.join(dir, "src/a.txt"), "--scope", ".", "--json"]);
    assert.doesNotMatch(r.stdout + r.stderr, /scope-unmatched/);
  });

  test("--help documents scope-unmatched", () => {
    assert.match(run(repo(), ["--help"]).stdout, /scope-unmatched/);
  });
});

describe("pre-handoff: the default output is byte-identical", () => {
  /** Three changed files: README.md (out of scope), src/a.txt (a warning), src/doc.md (an error). */
  const fixture = (): string => {
    const dir = repo();
    put(dir, "README.md", "readme\nmore\n");
    put(dir, "src/a.txt", "one\ncafé\n");
    put(dir, "src/doc.md", "key -> value\n");
    return dir;
  };

  test("the text output without a flag", () => {
    const r = run(fixture(), ["--scope", "src/"]);
    assert.equal(r.status, 1);
    assert.equal(
      r.stdout,
      [
        "error scope: README.md is changed but outside the declared scope; revert it, or confirm it is intended and widen the scope",
        'warning non-ascii-added: src/a.txt gains "é"; confirm the project allows non-ASCII there',
        'error non-ascii-lost: src/doc.md loses "→" (U+2192); restore it, or state in the report that the removal is intended',
        "pre-handoff.ts: 3 changed file(s) against HEAD, 2 error(s), 1 warning(s)",
        "",
      ].join("\n"),
    );
    assert.equal(r.stderr, "");
  });

  test("the JSON output without a flag, with no data.excluded", () => {
    const r = run(fixture(), ["--scope", "src/", "--json"]);
    assert.equal(
      r.stdout,
      '{"ok":false,"data":{"base":"HEAD","scope":["src/"],"changed":[{"path":"README.md","status":"M"},{"path":"src/a.txt","status":"M"},{"path":"src/doc.md","status":"M"}]},"findings":[{"rule":"scope","message":"README.md is changed but outside the declared scope; revert it, or confirm it is intended and widen the scope"},{"rule":"non-ascii-added","severity":"warning","message":"src/a.txt gains \\"é\\"; confirm the project allows non-ASCII there"},{"rule":"non-ascii-lost","message":"src/doc.md loses \\"→\\" (U+2192); restore it, or state in the report that the removal is intended"}]}\n',
    );
    assert.equal(
      r.stderr,
      [
        "error scope: README.md is changed but outside the declared scope; revert it, or confirm it is intended and widen the scope",
        'warning non-ascii-added: src/a.txt gains "é"; confirm the project allows non-ASCII there',
        'error non-ascii-lost: src/doc.md loses "→" (U+2192); restore it, or state in the report that the removal is intended',
        "pre-handoff.ts: 3 changed file(s) against HEAD, 2 error(s), 1 warning(s)",
        "",
      ].join("\n"),
    );
  });
});

describe("pre-handoff: a path with a space", () => {
  /** A committed file whose name holds a space; git puts a TAB after such a name on --- and +++ lines. */
  const spaced = (): string => {
    const dir = repo();
    put(dir, "docs/my notes.md", "key → value\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "a file with a space in its name");
    return dir;
  };

  test("a lost non-ASCII character is an error finding naming the file", () => {
    const dir = spaced();
    put(dir, "docs/my notes.md", "key -> value\n");
    const r = run(dir, ["--scope", "docs/", "--json"]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.deepEqual(rules(r), ["non-ascii-lost"]);
    assert.match(
      envelope(r).findings[0]?.message ?? "",
      /^docs\/my notes\.md loses "→" \(U\+2192\)/,
    );
  });

  test("an added non-ASCII character is a warning naming the file", () => {
    const dir = spaced();
    put(dir, "docs/my notes.md", "key → value café\n");
    const r = run(dir, ["--scope", "docs/", "--json"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(rules(r), ["non-ascii-added"]);
    assert.match(envelope(r).findings[0]?.message ?? "", /^docs\/my notes\.md gains "é"/);
  });
});

describe("pre-handoff: run from a subdirectory", () => {
  test("untracked files are listed by their repository-root path, wherever the run starts", () => {
    const dir = repo();
    put(dir, "notes.txt", "café\n"); // untracked, at the root and outside src/
    put(dir, "src/new.txt", "naïve\n"); // untracked, inside src/
    const r = run(path.join(dir, "src"), ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const env = envelope(r);
    assert.deepEqual(env.data?.changed, [
      { path: "notes.txt", status: "A" },
      { path: "src/new.txt", status: "A" },
    ]);
    assert.deepEqual(
      env.findings.map((f) => f.rule),
      ["scope", "non-ascii-added", "non-ascii-added"],
    );
    assert.match(env.findings[1]?.message ?? "", /^notes\.txt gains/);
    assert.match(env.findings[2]?.message ?? "", /^src\/new\.txt gains/);
  });

  test("a diff.relative setting does not make the tracked paths relative to the subdirectory", () => {
    const dir = repo();
    git(dir, "config", "diff.relative", "true");
    put(dir, "README.md", "readme\nmore\n");
    put(dir, "src/a.txt", "one\ntwo\n");
    const r = run(path.join(dir, "src"), ["--scope", "src/", "--json"]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.deepEqual(envelope(r).data?.changed, [
      { path: "README.md", status: "M" },
      { path: "src/a.txt", status: "M" },
    ]);
  });
});
