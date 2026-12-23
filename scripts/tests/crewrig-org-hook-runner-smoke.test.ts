// crewrig-org-hook-runner-smoke.test.ts — smoke tests of the organization hook runner (spec 0324 R5, R6, R9, R18):
// the probe hook of scripts/tests/fixtures/org-hooks/probe, copied per CLI, run through the command line of
// hooks/org-hook-runner.cjs with each CLI's native payload. The failure classes are in
// crewrig-org-hook-runner-smoke-failures.test.ts; the full R21 suite is written separately.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import {
  CLIS,
  DENY_REASON,
  ROOT,
  SHIM,
  digestOf,
  makeCopy,
  markerOf,
  probeEnv,
  runShim,
  shellPayload,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("pre-tool: the script answers, and the runner renders the answer in the CLI's form", () => {
  for (const cli of CLIS) {
    test(`${cli}: an allowed shell call is allowed in the CLI's form, with nothing on stderr`, () => {
      const copy = makeCopy(path.join(tmp, "allow"), cli);
      const marker = path.join(tmp, `allow-${cli}.log`);
      const run = runShim([cli, "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload(cli, tmp, "echo ok"),
        env: probeEnv(marker),
      });
      assert.equal(run.code, 0);
      assert.equal(run.stdout, VERDICTS[cli].allow);
      assert.equal(run.stderr, "");
      const [record] = markerOf(marker);
      assert.equal(record?.["cli"], cli);
      assert.equal(record?.["toolKind"], "shell");
      assert.equal(record?.["cwd"], tmp);
    });

    test(`${cli}: a refusal by the script is rendered in the CLI's deny form, with its reason`, () => {
      const copy = makeCopy(path.join(tmp, "deny"), cli);
      const run = runShim([cli, "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload(cli, tmp, "rm -rf x"),
        env: probeEnv(path.join(tmp, `deny-${cli}.log`), "deny"),
      });
      assert.equal(run.code, 0);
      assert.equal(run.stdout, VERDICTS[cli].deny(DENY_REASON));
      assert.equal(run.stderr, "");
    });
  }
});

describe("the command line: a malformed line runs nothing and is answered from its own words", () => {
  test("a line with four arguments is allowed by the CLI's form", () => {
    const copy = makeCopy(path.join(tmp, "malformed"), "claude");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy)], {
      payload: shellPayload("claude", tmp, "x"),
      env: probeEnv(path.join(tmp, "malformed.log")),
    });
    assert.equal(run.stdout, "");
    assert.equal(
      run.stderr,
      "crewrig: org hook probe: malformed command line: the command line has the wrong number of arguments; the call proceeds (on-error allow)\n",
    );
  });

  test("a bad digest with on-error deny is refused in the CLI's form", () => {
    const copy = makeCopy(path.join(tmp, "bad-digest"), "antigravity");
    const run = runShim(["antigravity", "pre-tool", copy, "not-a-digest", "deny"], {
      payload: shellPayload("antigravity", tmp, "x"),
      env: probeEnv(path.join(tmp, "bad-digest.log")),
    });
    assert.equal(
      run.stdout,
      VERDICTS.antigravity.deny(
        "crewrig: org hook probe: malformed command line: the digest is not a SHA-256 hex digest",
      ),
    );
  });

  test("an unknown CLI has no answer form and gets no standard output", () => {
    const copy = makeCopy(path.join(tmp, "unknown-cli"), "claude");
    const run = runShim(["cursor", "pre-tool", copy, digestOf(copy), "deny"], {
      payload: shellPayload("claude", tmp, "x"),
    });
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /the CLI is not one of the four CLIs/);
  });
});

describe("the runner under a package.json that declares a module type", () => {
  test("a root declaring type module runs the runner with nothing on stderr", () => {
    const root = path.join(tmp, "archive-root");
    fs.mkdirSync(path.join(root, "hooks"), { recursive: true });
    fs.mkdirSync(path.join(root, "scripts", "lib", "org-hooks"), { recursive: true });
    fs.mkdirSync(path.join(root, "scripts", "lib", "setup"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), '{"name": "crewrig", "type": "module"}\n');
    fs.copyFileSync(SHIM, path.join(root, "hooks", "org-hook-runner.cjs"));
    for (const file of ["runner.ts", "payload.ts", "run-script.ts", "verdict.ts", "copy.ts"]) {
      fs.copyFileSync(
        path.join(ROOT, "scripts", "lib", "org-hooks", file),
        path.join(root, "scripts", "lib", "org-hooks", file),
      );
    }
    fs.copyFileSync(
      path.join(ROOT, "scripts", "lib", "setup", "tree-digest.ts"),
      path.join(root, "scripts", "lib", "setup", "tree-digest.ts"),
    );
    const copy = makeCopy(path.join(tmp, "module-root"), "claude");
    const marker = path.join(tmp, "module-root.log");
    const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: shellPayload("claude", tmp, "echo ok"),
      env: probeEnv(marker, "deny"),
      shim: path.join(root, "hooks", "org-hook-runner.cjs"),
    });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, VERDICTS.claude.deny(DENY_REASON));
    assert.equal(run.stderr, "");
    assert.equal(markerOf(marker).length, 1);
  });
});

describe("the script under an ancestor package.json of any type (spec 0324 R18)", () => {
  for (const type of ["commonjs", "module"]) {
    test(`an ancestor declaring ${type} does not change how the script loads: nothing on stderr`, () => {
      const ancestor = path.join(tmp, `ancestor-${type}`);
      fs.mkdirSync(ancestor, { recursive: true });
      fs.writeFileSync(
        path.join(ancestor, "package.json"),
        `{"name": "user", "type": "${type}"}\n`,
      );
      const copy = makeCopy(path.join(ancestor, "hooks"), "gemini");
      const marker = path.join(tmp, `ancestor-${type}.log`);
      const run = runShim(["gemini", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: shellPayload("gemini", tmp, "echo ok"),
        env: probeEnv(marker, "deny"),
      });
      assert.equal(run.code, 0);
      assert.equal(run.stdout, VERDICTS.gemini.deny(DENY_REASON));
      assert.equal(run.stderr, "");
      assert.equal(markerOf(marker).length, 1);
    });
  }
});
