// model-ci-tooling-differential-b.test.ts — the shared-repository and pure-checker half of the shell-versus-TS
// differential helper tests (spec 0262 req 21, 22, 28). The positive controls and the scratch-remote guards
// run in model-ci-tooling-differential.test.ts; the file is split by describe so that CI runs the two halves
// in parallel. Fixture scripts are generated at runtime; shell legs are POSIX only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import {
  createDifferential,
  installWrapper,
  runDifferential,
  type SideCtx,
} from "./lib/bash-suite-differential.ts";
import { git, refsOf } from "./lib/scratch-remote.ts";

const posix = process.platform === "win32" ? { skip: "shell legs need bash" } : {};

function put(ctx: SideCtx, rel: string, body: string): void {
  const file = path.join(ctx.root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o755 });
}

describe("shared repositories named by the suite are isolated per leg", posix, () => {
  const PUSH = 'git -C "$SHARED" update-ref refs/heads/x refs/heads/main\n';
  const run = (shellPush: boolean, tsPush: boolean): { diffs: string[]; refs: string } => {
    const d = createDifferential(
      { script: "scripts/fx.sh", tsCommand: ["bash"] },
      {
        setup: (ctx) => {
          put(ctx, "scripts/fx.sh", shellPush ? PUSH : "true\n");
          put(ctx, "scripts/fx.ts", tsPush ? PUSH : "true\n");
        },
      },
    );
    const shared = path.join(d.root, "shared.git");
    try {
      git(d.root, ["init", "--quiet", "--bare", shared]);
      // A parentless seed commit: the CI checkout is shallow, so pushing its HEAD is refused
      // ("shallow update not allowed").
      const tree = git(d.a, ["hash-object", "-w", "-t", "tree", "--stdin"]).trim();
      const seed = git(d.a, ["commit-tree", tree, "-m", "seed"]).trim();
      git(d.a, ["push", "--quiet", shared, `${seed}:refs/heads/main`]);
      const record = installWrapper(d, "fx");
      const res = spawnSync("bash", ["scripts/fx.sh"], {
        cwd: d.a,
        encoding: "utf8",
        env: { ...process.env, SHARED: shared },
      });
      assert.equal(res.status, 0, res.stderr);
      const entry = JSON.parse(fs.readFileSync(record, "utf8").trim()) as { diffs: string[] };
      return { diffs: entry.diffs, refs: refsOf(shared) };
    } finally {
      d.cleanup();
    }
  };

  test("the same push on both legs shows no difference", () => {
    const r = run(true, true);
    assert.deepEqual(r.diffs, []);
    assert.match(r.refs, /refs\/heads\/x/, "the suite continues from the shell's state");
  });

  test("a push by only one leg is a difference", () => {
    assert.match(run(false, true).diffs.join("\n"), /shared repository refs differ/);
    const shellOnly = run(true, false);
    assert.match(shellOnly.diffs.join("\n"), /shared repository refs differ/);
    assert.match(shellOnly.refs, /refs\/heads\/x/);
  });
});

describe("pure-checker mode (compareState: false)", posix, () => {
  test("output mutation is still a DIFF; a marker file is NOT a state diff", () => {
    const base = { script: "scripts/fx.sh", compareState: false };
    const clean = runDifferential({
      ...base,
      setup: (ctx) => {
        put(ctx, "scripts/fx.sh", "echo ok\ntouch .marker\n");
        put(ctx, "scripts/fx.ts", 'console.log("ok");\n');
      },
    });
    assert.deepEqual(clean.diffs, [], "marker written by one side only is not compared");
    const full = runDifferential({
      script: "scripts/fx.sh",
      setup: (ctx) => {
        put(ctx, "scripts/fx.sh", "echo ok\ntouch .marker\n");
        put(ctx, "scripts/fx.ts", 'console.log("ok");\n');
      },
    });
    assert.match(full.diffs.join("\n"), /tree state differs/, "default still compares state");
    const mutated = runDifferential({
      ...base,
      setup: (ctx) => {
        put(ctx, "scripts/fx.sh", "echo ok\n");
        put(ctx, "scripts/fx.ts", `console.log("${ctx.side === "ts" ? "ok!" : "ok"}");\n`);
      },
    });
    assert.equal(mutated.equal, false);
    assert.match(mutated.diffs.join("\n"), /stdout differs/);
  });
});
