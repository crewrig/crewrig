// Spec 0287 R22: the pr-scope classifier. Offline: `classify` is pure, the CLI runs in a
// temporary git repository holding a merge commit (HEAD^1 is the base, HEAD the merge).
// Spec 0287 R35: the `tier` output. `classifyTier` and `readQueueBases` are pure and run over the hand-written
// tables of fixtures/ci-pr-scope-tier.json; the CLI cases read ci/queue-protected-bases.txt of the temporary repository.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { classify, classifyTier, QUEUE_FILE, readQueueBases, type Tier } from "../ci-pr-scope.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "ci-pr-scope.ts");
const many = (n: number, prefix = "specs/"): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}f${i}.md`);

describe("classify", () => {
  it("is true only when every path is under specs/", () => {
    assert.equal(classify("pull_request", ["specs/a.md"]), "true");
    assert.equal(classify("pull_request", ["specs/a/b/c.md", "specs/d.md"]), "true");
  });
  it("is false for one path outside specs/", () => {
    assert.equal(classify("pull_request", ["specs/a.md", "docs/b.md"]), "false");
  });
  it("is false for the specs-old/ prefix trap and a bare specs file", () => {
    assert.equal(classify("pull_request", ["specs-old/x.md"]), "false");
    assert.equal(classify("pull_request", ["specs"]), "false");
  });
  it("is false for an empty list", () => {
    assert.equal(classify("pull_request", []), "false");
  });
  it("is true at 2,999 paths and throws at 3,000", () => {
    assert.equal(classify("pull_request", many(2999)), "true");
    assert.throws(() => classify("pull_request", many(3000)), /3,?000|cap|limit/i);
  });
  it("is false for any other event, before the cap is applied", () => {
    assert.equal(classify("push", ["specs/a.md"]), "false");
    assert.equal(classify("workflow_dispatch", ["specs/a.md"]), "false");
    assert.equal(classify("merge_group", ["specs/a.md"]), "false");
    assert.equal(classify("merge_group", many(3000)), "false");
    assert.equal(classify("push", many(3000)), "false");
  });
});

function sh(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

/** A repo with a base commit holding `base`, then a merge commit applying `change(dir)` on a side branch. */
function mergeRepo(base: Record<string, string>, change: (dir: string) => void): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-scope-"));
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.email", "t@example.com");
  sh(dir, "config", "user.name", "t");
  sh(dir, "config", "commit.gpgsign", "false");
  for (const [f, c] of Object.entries(base)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "base");
  sh(dir, "checkout", "-q", "-b", "side");
  change(dir);
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "change");
  sh(dir, "checkout", "-q", "main");
  sh(dir, "commit", "-q", "--allow-empty", "-m", "main moves");
  sh(dir, "merge", "-q", "--no-ff", "-m", "merge", "side");
  return dir;
}

function runCli(
  cwd: string,
  event: string,
  env: Record<string, string> = {},
  seed = "",
): { status: number | null; out: string; stderr: string } {
  const outFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pr-scope-out-")), "output");
  if (seed !== "") fs.writeFileSync(outFile, seed);
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT],
    {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: event,
        GITHUB_OUTPUT: outFile,
        GITHUB_REF: "",
        GITHUB_BASE_REF: "",
        PR_DRAFT: "",
        ...env,
      },
    },
  );
  const out = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
  return { status: r.status, out, stderr: r.stderr };
}

describe("the CLI", () => {
  it("writes spec-only=true for a spec-only merge commit", () => {
    const dir = mergeRepo({ "README.md": "x" }, (d) => {
      fs.mkdirSync(path.join(d, "specs"));
      fs.writeFileSync(path.join(d, "specs", "a.md"), "a");
    });
    const r = runCli(dir, "pull_request");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out, "spec-only=true\ntier=full\n");
  });
  it("writes false when one path is outside specs/", () => {
    const dir = mergeRepo({ "README.md": "x" }, (d) => {
      fs.mkdirSync(path.join(d, "specs"));
      fs.writeFileSync(path.join(d, "specs", "a.md"), "a");
      fs.writeFileSync(path.join(d, "README.md"), "y");
    });
    assert.equal(runCli(dir, "pull_request").out, "spec-only=false\ntier=full\n");
  });
  it("counts the old path of a rename out of specs/ (a delete plus an add)", () => {
    const dir = mergeRepo({ "docs/a.md": "same content\nmore\n" }, (d) => {
      fs.mkdirSync(path.join(d, "specs"));
      sh(d, "mv", "docs/a.md", "specs/a.md");
    });
    assert.equal(runCli(dir, "pull_request").out, "spec-only=false\ntier=full\n");
  });
  it("counts the new path of a rename into docs/ (a delete plus an add)", () => {
    const dir = mergeRepo({ "specs/a.md": "same content\nmore\n" }, (d) => {
      fs.mkdirSync(path.join(d, "docs"));
      sh(d, "mv", "specs/a.md", "docs/a.md");
    });
    assert.equal(runCli(dir, "pull_request").out, "spec-only=false\ntier=full\n");
  });
  it("a rename inside specs/ stays spec-only", () => {
    const dir = mergeRepo({ "specs/a.md": "same content\nmore\n" }, (d) => {
      sh(d, "mv", "specs/a.md", "specs/b.md");
    });
    assert.equal(runCli(dir, "pull_request").out, "spec-only=true\ntier=full\n");
  });
  it("fails with no output line when HEAD^1 is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-scope-"));
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "config", "user.email", "t@example.com");
    sh(dir, "config", "user.name", "t");
    sh(dir, "config", "commit.gpgsign", "false");
    sh(dir, "commit", "-q", "--allow-empty", "-m", "only");
    const r = runCli(dir, "pull_request");
    assert.notEqual(r.status, 0);
    assert.equal(r.out, "");
    assert.match(r.stderr, /git/i);
  });
  it("on merge_group writes false and exits 0 with no git call, even with no HEAD^1 (spec 0287 R32)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-scope-"));
    sh(dir, "init", "-q", "-b", "main");
    const r = runCli(dir, "merge_group");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out, "spec-only=false\ntier=queue\n");
  });
  it("on push writes false and exits 0 with no git call, even with no HEAD^1", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-scope-"));
    sh(dir, "init", "-q", "-b", "main");
    const r = runCli(dir, "push");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out, "spec-only=false\ntier=full\n");
  });
});

// ---------------------------------------------------------------------------------------------- spec 0287 R35

interface TierRow {
  name: string;
  event: string;
  draft: string;
  baseRef: string;
  ref: string;
  queueBases: string[] | null;
  expected: Tier;
}
interface ReaderRow {
  name: string;
  text: string;
  expected: string[] | "unreadable";
}
const TABLE = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "fixtures", "ci-pr-scope-tier.json"), "utf8"),
) as { classify: TierRow[]; reader: ReaderRow[] };
const TIERS: readonly string[] = ["draft", "ready", "queue", "push", "full"];

describe("classifyTier: the hand-written truth table of R35 (a)", () => {
  it("covers every event, both draft flags, and every list state", () => {
    const rows = TABLE.classify;
    for (const e of ["pull_request", "merge_group", "push", "workflow_dispatch", "schedule", ""])
      assert.ok(
        rows.some((x) => x.event === e),
        e,
      );
    for (const t of TIERS)
      assert.ok(
        rows.some((x) => x.expected === t),
        `no row expects ${t}`,
      );
    assert.ok(
      rows.some((x) => x.queueBases !== null && x.queueBases.length === 0),
      "empty list",
    );
    assert.ok(
      rows.some((x) => x.queueBases === null),
      "unreadable list",
    );
    assert.ok(rows.some((x) => x.event === "push" && x.ref.startsWith("refs/heads/release/")));
  });
  for (const row of TABLE.classify)
    it(`${row.name}: ${row.expected}`, () =>
      assert.equal(
        classifyTier({
          event: row.event,
          draft: row.draft,
          baseRef: row.baseRef,
          ref: row.ref,
          queueBases: row.queueBases,
        }),
        row.expected,
      ));
  it("is draft or ready only for a pull request whose base is listed", () => {
    for (const row of TABLE.classify)
      if (row.expected === "draft" || row.expected === "ready") {
        assert.equal(row.event, "pull_request");
        assert.ok(row.queueBases?.includes(row.baseRef), row.name);
      }
  });
});

describe("readQueueBases: the list reader of R35 (b)", () => {
  for (const row of TABLE.reader)
    it(row.name, () =>
      assert.deepEqual(
        readQueueBases(row.text),
        row.expected === "unreadable" ? null : row.expected,
      ),
    );
});

describe("the CLI writes the tier (R35)", () => {
  const LIST = "# header\n\nmain\n";
  const repo = (list: string | null): string => {
    const dir = mergeRepo({ "README.md": "x" }, (d) =>
      fs.writeFileSync(path.join(d, "README.md"), "y"),
    );
    if (list !== null) {
      fs.mkdirSync(path.join(dir, "ci"), { recursive: true });
      fs.writeFileSync(path.join(dir, QUEUE_FILE), list);
    }
    return dir;
  };
  const pr = (dir: string, draft: string, base: string, extra: Record<string, string> = {}) =>
    runCli(dir, "pull_request", { PR_DRAFT: draft, GITHUB_BASE_REF: base, ...extra });

  it("a draft pull request to a listed base is draft, a ready one is ready", () => {
    const dir = repo(LIST);
    assert.equal(pr(dir, "true", "main").out, "spec-only=false\ntier=draft\n");
    assert.equal(pr(dir, "false", "main").out, "spec-only=false\ntier=ready\n");
  });
  it("a base outside the list is full, draft or ready", () => {
    const dir = repo(LIST);
    assert.equal(pr(dir, "true", "develop").out, "spec-only=false\ntier=full\n");
    assert.equal(pr(dir, "false", "release/1.0").out, "spec-only=false\ntier=full\n");
  });
  it("a missing list file reads as full, and the job still succeeds", () => {
    const r = pr(repo(null), "false", "main");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out, "spec-only=false\ntier=full\n");
  });
  it("an empty list file, and one of comments only, read as full", () => {
    assert.equal(pr(repo(""), "false", "main").out, "spec-only=false\ntier=full\n");
    assert.equal(pr(repo("# none\n\n"), "true", "main").out, "spec-only=false\ntier=full\n");
  });
  it("a list that names a release branch is unreadable: full, even for the base main", () => {
    assert.equal(
      pr(repo("main\nrelease/1.0\n"), "false", "main").out,
      "spec-only=false\ntier=full\n",
    );
  });
  it("a list that is a directory is unreadable: full", () => {
    const dir = repo(null);
    fs.mkdirSync(path.join(dir, QUEUE_FILE), { recursive: true });
    const r = pr(dir, "true", "main");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.out, "spec-only=false\ntier=full\n");
  });
  it("spec-only and tier are independent: a spec-only pull request keeps its tier", () => {
    const dir = mergeRepo({ "README.md": "x", [QUEUE_FILE]: LIST }, (d) => {
      fs.mkdirSync(path.join(d, "specs"));
      fs.writeFileSync(path.join(d, "specs", "a.md"), "a");
    });
    assert.equal(pr(dir, "true", "main").out, "spec-only=true\ntier=draft\n");
    assert.equal(pr(dir, "false", "main").out, "spec-only=true\ntier=ready\n");
    assert.equal(pr(dir, "false", "develop").out, "spec-only=true\ntier=full\n");
  });
  it("push to main is push, push to release/** is full, merge_group is queue, workflow_dispatch is full", () => {
    const dir = repo(LIST);
    assert.equal(
      runCli(dir, "push", { GITHUB_REF: "refs/heads/main" }).out,
      "spec-only=false\ntier=push\n",
    );
    assert.equal(
      runCli(dir, "push", { GITHUB_REF: "refs/heads/release/1.0" }).out,
      "spec-only=false\ntier=full\n",
    );
    assert.equal(runCli(dir, "merge_group").out, "spec-only=false\ntier=queue\n");
    assert.equal(
      runCli(dir, "workflow_dispatch", { GITHUB_REF: "refs/heads/main" }).out,
      "spec-only=false\ntier=full\n",
    );
  });
  it("an unexpected draft flag, an unset one included, is full", () => {
    const dir = repo(LIST);
    for (const draft of ["", "TRUE", "yes", "null"])
      assert.equal(pr(dir, draft, "main").out, "spec-only=false\ntier=full\n", draft);
  });
  it("never echoes its input: tier is one of the five words, whatever the environment holds", () => {
    const dir = repo(LIST);
    const hostile = [
      "main\ntier=injected",
      "main$(id)",
      "`x`",
      "../../etc",
      "x\nspec-only=true",
      "${{ x }}",
    ];
    for (const v of hostile)
      for (const [draft, base] of [
        [v, "main"],
        ["true", v],
        [v, v],
      ] as const) {
        const r = pr(dir, draft, base, { GITHUB_REF: v });
        assert.equal(r.status, 0, r.stderr);
        const lines = r.out.split("\n");
        assert.equal(lines.length, 3, JSON.stringify(r.out));
        assert.equal(lines[2], "");
        assert.equal(lines[0], "spec-only=false");
        assert.match(lines[1], /^tier=(draft|ready|queue|push|full)$/);
      }
    const r = runCli(dir, "push", { GITHUB_REF: "refs/heads/main\ntier=injected" });
    assert.equal(r.out, "spec-only=false\ntier=full\n");
  });
  it("appends both outputs, in one append after what the file already holds", () => {
    const dir = repo(LIST);
    const seeded = runCli(
      dir,
      "pull_request",
      { PR_DRAFT: "true", GITHUB_BASE_REF: "main" },
      "earlier=1\n",
    );
    assert.equal(seeded.out, "earlier=1\nspec-only=false\ntier=draft\n");
  });
  it("a failing spec-only leaves BOTH outputs unwritten, whatever the tier is", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-scope-"));
    sh(dir, "init", "-q", "-b", "main");
    sh(dir, "config", "user.email", "t@example.com");
    sh(dir, "config", "user.name", "t");
    sh(dir, "config", "commit.gpgsign", "false");
    fs.mkdirSync(path.join(dir, "ci"));
    fs.writeFileSync(path.join(dir, QUEUE_FILE), LIST);
    sh(dir, "add", "-A");
    sh(dir, "commit", "-q", "-m", "only");
    for (const draft of ["true", "false"]) {
      const r = pr(dir, draft, "main");
      assert.notEqual(r.status, 0);
      assert.equal(r.out, "", `draft=${draft}`);
      assert.doesNotMatch(r.out, /tier=/);
    }
  });
  it("fails when GITHUB_OUTPUT is unset, writing nothing", () => {
    const dir = repo(LIST);
    const r = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT],
      {
        cwd: dir,
        encoding: "utf8",
        env: { PATH: process.env["PATH"] ?? "", GITHUB_EVENT_NAME: "merge_group" },
      },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /GITHUB_OUTPUT/);
  });
});

it("runs through a symbolic link to the repository (#2642)", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "entry-link-"));
  const link = path.join(tmp, "repo");
  let made = false;
  try {
    try {
      fs.symlinkSync(path.resolve(import.meta.dirname, "..", ".."), link, "junction");
      made = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EPERM")
        return t.skip("no privilege to create a link");
      throw e;
    }
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(link, "scripts", "ci-pr-scope.ts"),
      ],
      {
        cwd: tmp,
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"] ?? "",
          ...(process.env["SystemRoot"] !== undefined && { SystemRoot: process.env["SystemRoot"] }),
        },
      },
    );
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /GITHUB_OUTPUT is not set/);
  } finally {
    if (made) {
      if (process.platform === "win32") fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmdirSync(tmp);
  }
});
