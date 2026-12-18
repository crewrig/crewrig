// mempalace-install-plan.test.ts — scripts/lib/mempalace-install-plan.ts and scripts/install-mempalace.ts
// (issue #2382): `task install-mempalace` uses pipx when it is on PATH, `uv` otherwise, and refuses, naming
// both, when neither exists. The requirement spec comes from scripts/lib/mempalace-pin.json only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { NEITHER_MESSAGE, planMempalaceInstall } from "../lib/mempalace-install-plan.ts";
import { installSpec, readMempalacePin } from "../lib/mempalace-pin.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const SPEC = installSpec(readMempalacePin(REPO));
const probe = (o: { hasPipx?: boolean; hasUv?: boolean; venvPython?: string }) =>
  planMempalaceInstall({ hasPipx: false, hasUv: false, venvPython: undefined, spec: SPEC, ...o });

describe("planMempalaceInstall", () => {
  test("pipx on PATH: pipx install --force, even when uv is present too", () => {
    assert.deepEqual(probe({ hasPipx: true, hasUv: true, venvPython: "/v/bin/python" }), {
      kind: "run",
      argv: ["pipx", "install", "--force", SPEC],
    });
  });

  test("regression #2382: no pipx and no uv is a refusal naming both", () => {
    const plan = probe({});

    assert.deepEqual(plan, { kind: "refused", message: NEITHER_MESSAGE });
    assert.match(NEITHER_MESSAGE, /pipx/);
    assert.match(NEITHER_MESSAGE, /uv/);
  });

  test("regression #2382: uv and an existing pipx venv python: uv pip install into that venv", () => {
    assert.deepEqual(probe({ hasUv: true, venvPython: "/v/bin/python" }), {
      kind: "run",
      argv: ["uv", "pip", "install", "--python", "/v/bin/python", SPEC],
    });
  });

  test("uv without a venv: uv tool install --force", () => {
    assert.deepEqual(probe({ hasUv: true }), {
      kind: "run",
      argv: ["uv", "tool", "install", "--force", SPEC],
    });
  });
});

describe("scripts/install-mempalace.ts", { skip: process.platform === "win32" }, () => {
  /** Run the entry with a PATH holding only the named recording stubs; returns status, stderr and the argv logs. */
  function run(tools: string[], withVenv = false) {
    const root = mkdtempSync(path.join(tmpdir(), "install-mempalace-"));
    try {
      const bin = path.join(root, "bin");
      const pipxHome = path.join(root, "pipx");
      mkdirSync(bin);
      for (const tool of tools) {
        writeFileSync(
          path.join(bin, tool),
          `#!/bin/sh\necho "${tool} $*" >> "${root}/calls.log"\nexit 0\n`,
        );
        chmodSync(path.join(bin, tool), 0o755);
      }
      if (withVenv) {
        mkdirSync(path.join(pipxHome, "venvs", "mempalace", "bin"), { recursive: true });
        writeFileSync(path.join(pipxHome, "venvs", "mempalace", "bin", "python"), "");
      }
      const r = spawnSync(process.execPath, ["scripts/install-mempalace.ts"], {
        cwd: REPO,
        env: { PATH: bin, HOME: root, PIPX_HOME: pipxHome },
        encoding: "utf8",
      });
      const log = path.join(root, "calls.log");
      const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
      return {
        status: r.status,
        stderr: r.stderr,
        calls,
        venvPython: path.join(pipxHome, "venvs", "mempalace", "bin", "python"),
      };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("pipx on PATH installs the pinned spec with pipx", () => {
    const r = run(["pipx", "uv"]);

    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      r.calls.filter((c) => c.includes("install")),
      [`pipx install --force ${SPEC}`],
    );
  });

  test("neither tool: exit 1 with the refusal naming both, nothing run", () => {
    const r = run([]);

    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(NEITHER_MESSAGE), r.stderr);
    assert.deepEqual(r.calls, []);
  });

  test("uv alone with a pipx venv interpreter: uv pip install --python <venv>/bin/python", () => {
    const r = run(["uv"], true);

    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      r.calls.filter((c) => c.includes("install")),
      [`uv pip install --python ${r.venvPython} ${SPEC}`],
    );
  });

  test("uv alone without a venv: uv tool install --force", () => {
    const r = run(["uv"]);

    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      r.calls.filter((c) => c.includes("install")),
      [`uv tool install --force ${SPEC}`],
    );
  });
});
