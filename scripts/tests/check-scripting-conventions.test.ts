// check-scripting-conventions.test.ts — tests for scripts/check-scripting-conventions.ts (issue #2321, step 5b).
//
// Each rule flags its violating fixture, a clean tree passes, the exception tag exempts a line, only scripts/ and
// hooks/ are scanned, and the real repository passes with a scan that reads its Python and TypeScript files. The
// fixtures are written to temporary directories. The source spells the violating text in pieces, so this file is
// not itself a hit of the scan it tests.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluate,
  hitLines,
  RULES,
  scanRoots,
  type ScannedFile,
} from "../check-scripting-conventions.ts";

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(SCRIPTS, "..");
const ENTRY = path.join(SCRIPTS, "check-scripting-conventions.ts");
const [CHAINED, BARE] = RULES;
const RULE3_MESSAGE =
  "::error::Rule 3 violation — chained-test exit pattern (see docs/scripting-conventions.md)";
const RULE1_MESSAGE =
  "::error::Rule 1 violation — bare/broad except (see docs/scripting-conventions.md)";
const CLEAN = "Rule 3 clean.\nRule 1 clean.\n";

const KW = "ex" + "cept";
const CHAIN = "[ -f marker ] " + "&& run_check " + "&& exit 1";
const DOUBLE_CHAIN = "[[ -f marker ]] " + "&& run_check " + "&& exit 2";

const tmp = mkdtempSync(path.join(tmpdir(), "scripting-conventions-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
let seq = 0;

/** A fresh repository-shaped directory holding the given files (relative path -> text). */
function tree(files: Record<string, string>): string {
  const root = path.join(tmp, `case-${seq++}`);
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  return root;
}

/** Run the entry point against a repository root; the default root is not used. */
function run(root: string): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ENTRY], {
    cwd: tmp,
    encoding: "utf8",
    env: { ...process.env, CREWRIG_REPO_DIR: root },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function file(filePath: string, text: string): ScannedFile {
  return { path: filePath, text };
}

describe("the rules, line by line", () => {
  it("Rule 3 flags a chained test that ends in exit N, with [ or [[", () => {
    assert.deepEqual(hitLines(CHAINED, file("scripts/a.sh", `${CHAIN}\n`)), [
      `scripts/a.sh:1:${CHAIN}`,
    ]);
    assert.equal(hitLines(CHAINED, file("hooks/b.sh", `${DOUBLE_CHAIN}\n`)).length, 1);
    // A carriage return inside the chain still matches: the chain is read as bytes, not as a JavaScript line.
    assert.equal(
      hitLines(CHAINED, file("scripts/c.sh", "[ -f m ] " + "&& run\r" + "&& exit 1\n")).length,
      1,
    );
  });

  it("Rule 3 ignores a single && chain and an exit without a status", () => {
    assert.deepEqual(hitLines(CHAINED, file("scripts/a.sh", "[ -f m ] " + "&& run_check\n")), []);
    assert.deepEqual(
      hitLines(CHAINED, file("scripts/a.sh", "[ -f m ] " + "&& run " + "&& exit\n")),
      [],
    );
    assert.deepEqual(
      hitLines(CHAINED, file("scripts/a.sh", "[ -f m ] " + "&& run " + "&& exit x\n")),
      [],
    );
  });

  it("Rule 1 flags a bare clause and a clause naming Exception or BaseException", () => {
    const positives = [
      `${KW}:`,
      `    ${KW} :`,
      `${KW} Exception:`,
      `${KW} Exception as err:`,
      `${KW} BaseException  as e2 :`,
      `${KW} Exception as ñame:`,
      `${KW}\tException:`,
      `# a comment that says ${KW}:`,
    ];
    for (const line of positives) {
      assert.equal(hitLines(BARE, file("scripts/p.py", `${line}\n`)).length, 1, line);
    }
  });

  it("Rule 1 ignores a clause naming another exception and a word that only ends in except", () => {
    const negatives = [
      `${KW} ValueError:`,
      `${KW} Exceptionx:`,
      `${KW} (Exception):`,
      "accept:",
      "Except:",
    ];
    for (const line of negatives) {
      assert.deepEqual(hitLines(BARE, file("scripts/n.py", `${line}\n`)), [], line);
    }
  });

  it("a line carrying the exception tag is not a hit of either rule", () => {
    const tagged = `${KW}:  # acknowledged-exception: vendored library raises bare strings`;
    assert.deepEqual(hitLines(BARE, file("scripts/t.py", `${tagged}\n`)), []);
    assert.deepEqual(
      hitLines(CHAINED, file("scripts/t.sh", `${CHAIN} # acknowledged-exception: legacy\n`)),
      [],
    );
  });
});

describe("the verdict", () => {
  it("a clean set of files passes both rules, in order", () => {
    assert.deepEqual(evaluate([file("scripts/a.ts", "const x = 1;\n")]), {
      code: 0,
      lines: ["Rule 3 clean.", "Rule 1 clean."],
    });
  });

  it("a Rule 1 hit keeps the Rule 3 clean line before its own report", () => {
    const verdict = evaluate([file("scripts/x.py", `${KW}:\n`)]);
    assert.equal(verdict.code, 1);
    assert.deepEqual(verdict.lines, ["Rule 3 clean.", RULE1_MESSAGE, `scripts/x.py:1:${KW}:`]);
  });

  it("a Rule 3 hit ends the run before Rule 1 is read", () => {
    const verdict = evaluate([file("scripts/a.sh", `${CHAIN}\n`), file("hooks/b.py", `${KW}:\n`)]);
    assert.equal(verdict.code, 1);
    assert.deepEqual(verdict.lines, [RULE3_MESSAGE, `scripts/a.sh:1:${CHAIN}`]);
  });
});

describe("the scanned roots and files", () => {
  it("scans scripts/ and hooks/ only", () => {
    const root = tree({
      "scripts/a.ts": "ok\n",
      "hooks/h.sh": "ok\n",
      "docs/x.md": `${KW}:\n${CHAIN}\n`,
      "artifacts/core/x.py": `${KW}:\n`,
      "taskfiles/ci/x.yml": `${CHAIN}\n`,
      "README.md": `${KW}:\n`,
    });
    assert.deepEqual(
      scanRoots(root).map((f) => f.path),
      ["scripts/a.ts", "hooks/h.sh"],
    );
    assert.equal(run(root).status, 0);
  });

  it("does not follow symbolic links and skips binary files", () => {
    const root = tree({
      "outside/evil.py": `${KW}:\n`,
      "scripts/bin.dat": `${KW}:\n\u0000\n`,
      "scripts/ok.ts": "ok\n",
      "hooks/.keep": "",
    });
    symlinkSync(path.join(root, "outside", "evil.py"), path.join(root, "scripts", "link.py"));
    assert.deepEqual(
      scanRoots(root).map((f) => f.path),
      ["scripts/ok.ts", "hooks/.keep"],
    );
    assert.equal(run(root).status, 0);
  });

  it("a missing root contributes nothing and is named on stderr", () => {
    const root = tree({ "scripts/a.ts": "ok\n" });
    const result = run(root);
    assert.equal(result.status, 0);
    assert.match(result.stderr, /hooks\/ not found, nothing to scan/);
  });
});

describe("the CLI", () => {
  it("passes a clean tree and prints both clean lines", () => {
    const result = run(tree({ "scripts/a.ts": "const x = 1;\n", "hooks/b.sh": "echo hi\n" }));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, CLEAN);
  });

  it("fails a chained test in scripts/ with the Rule 3 annotation and the hit", () => {
    const result = run(tree({ "scripts/a.sh": `ok\n${CHAIN}\n` }));
    assert.equal(result.status, 1);
    assert.equal(result.stdout, `${RULE3_MESSAGE}\nscripts/a.sh:2:${CHAIN}\n`);
  });

  it("fails a bare except in hooks/ with the Rule 1 annotation, after the Rule 3 clean line", () => {
    const result = run(tree({ "hooks/h.py": `${KW}:\n` }));
    assert.equal(result.status, 1);
    assert.equal(result.stdout, `Rule 3 clean.\n${RULE1_MESSAGE}\nhooks/h.py:1:${KW}:\n`);
  });

  it("passes a tree whose only hits carry the exception tag", () => {
    const result = run(
      tree({
        "scripts/a.sh": `${CHAIN} # acknowledged-exception: legacy\n`,
        "scripts/b.py": `${KW}:  # acknowledged-exception: vendored\n`,
      }),
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, CLEAN);
  });
});

describe("the real repository", () => {
  it("passes the scan of the repository", () => {
    const env = { ...process.env };
    delete env["CREWRIG_REPO_DIR"];
    const r = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ENTRY],
      {
        cwd: tmp,
        encoding: "utf8",
        env,
      },
    );
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout, CLEAN);
  });

  it("reads the Python and TypeScript files it guards, so the pass is not vacuous", () => {
    const paths = scanRoots(REPO).map((f) => f.path);
    assert.ok(
      paths.some((p) => p.endsWith(".py")),
      "a Python file is scanned",
    );
    assert.ok(
      paths.some((p) => p.endsWith(".ts")),
      "a TypeScript file is scanned",
    );
  });
});
