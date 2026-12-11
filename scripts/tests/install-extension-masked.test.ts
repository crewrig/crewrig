// install-extension-masked.test.ts — the extension install path (`installOne`, scripts/lib/install/
// extension.ts) places the build directory through `placeCopy`, so the copy lands masked (spec 0255
// delta-05 R35, ticket #2282). Real fixture repository; the build runs under `process.umask(0)`, so the
// build directory holds 0666 files and 0777 directories.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { extBuildDir } from "../lib/extension/manifest.ts";
import { installOne } from "../lib/install/extension.ts";
import type { InstallCtx } from "../lib/install/ctx.ts";
import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import { minimalTree, writeTree } from "./lib/extension-trees.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;

test(
  "a 0666/0777 build directory is installed masked, no group or other write bit",
  { skip: SKIP },
  async () => {
    const tree = createFixtureTree();
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ext-masked-home-")));
    const previous = process.umask(0);
    try {
      writeTree(path.join(tree.root, "extensions", "core", "minimal"), minimalTree());
      const ctx: InstallCtx = {
        io: { out: () => {}, err: () => {}, errRaw: () => {} },
        env: { ...process.env, HOME: home },
        platform: process.platform,
        home,
        repoDir: tree.root,
      };
      const status = await installOne(ctx, "minimal", "install", []);
      assert.equal(status, 0);

      const build = extBuildDir(tree.root, "minimal");
      const dest = path.join(home, ".gemini", "extensions", "minimal");
      assert.ok(
        (fs.statSync(build).mode & 0o022) !== 0,
        "fixture: the build directory is group/other writable",
      );
      const walk = (p: string): void => {
        assert.equal(fs.statSync(p).mode & 0o022, 0, `${p} keeps a write bit`);
        if (fs.statSync(p).isDirectory()) for (const n of fs.readdirSync(p)) walk(path.join(p, n));
      };
      walk(dest);
      assert.deepEqual(
        fs.readdirSync(path.dirname(dest)).filter((n) => n.includes(".crewrig-stage-")),
        [],
      );
    } finally {
      process.umask(previous);
      fs.rmSync(home, { recursive: true, force: true });
    }
  },
);
