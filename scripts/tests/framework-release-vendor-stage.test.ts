// framework-release-vendor-stage.test.ts — what stageJsYaml does when Windows refuses to replace its target
// (issue #2445, item 2). Split from framework-release-vendor.test.ts to keep both files within the 300-line limit
// of monorepo-release-file-size.test.ts.
//
// Windows refuses to rename over a file that a peer process has open or is replacing (EPERM, EACCES, EBUSY).
// Every build stages the same lock-pinned bytes, so when the target already holds them a peer has published
// and the refusal is not an error. The tests patch `fs.renameSync` and `process.platform`, so they are
// deterministic on every OS.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  VENDOR_DIR,
  isTransientReplaceError,
  stageJsYaml,
} from "../lib/framework-release/vendor.ts";

let root = "";
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-vendor-stage-")));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

interface Package {
  yaml: string;
  license: string;
}

/** A root holding an installed js-yaml 4.3.2 and a package-lock.json that pins it. */
function install(): Package {
  const pkg: Package = {
    yaml: "export const load = () => 'one';\n",
    license: "MIT licence text\n",
  };
  const dir = path.join(root, "node_modules", "js-yaml");
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "js-yaml", version: "4.3.2" }),
  );
  fs.writeFileSync(path.join(dir, "dist", "js-yaml.mjs"), pkg.yaml);
  fs.writeFileSync(path.join(dir, "LICENSE"), pkg.license);
  fs.writeFileSync(
    path.join(root, "package-lock.json"),
    JSON.stringify({ packages: { "node_modules/js-yaml": { version: "4.3.2" } } }),
  );
  return pkg;
}

const staged = (name: string): string => path.join(root, VENDOR_DIR, name);

describe("a rename that a Windows peer holds", () => {
  // Windows refuses to replace a file that a peer has open or is replacing (EPERM, EACCES, EBUSY). Every build
  // stages the same locked bytes, so when the target already holds them the peer has published and the error is
  // swallowed. Anything else rethrows at once: no retry, no sleep. The patches below keep these tests
  // deterministic on every OS.
  const realRename = fs.renameSync;
  const platform = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
  let renames: string[] = [];

  afterEach(() => {
    fs.renameSync = realRename;
    Object.defineProperty(process, "platform", platform);
  });

  const setPlatform = (value: NodeJS.Platform): void => {
    Object.defineProperty(process, "platform", { ...platform, value });
  };

  /** Every rename throws `code`; `peer` first copies the temporary file (the same bytes) over the target. */
  function failRenames(code: string, peer: boolean): void {
    renames = [];
    fs.renameSync = (from: fs.PathLike, to: fs.PathLike): void => {
      renames.push(String(to));
      if (peer) fs.copyFileSync(from, to);
      throw Object.assign(new Error(`${code}: simulated`), { code });
    };
  }

  const temps = (): string[] =>
    fs.readdirSync(path.join(root, VENDOR_DIR)).filter((name) => name.endsWith(".tmp"));

  const raisesCode = (code: string) => (error: unknown) => {
    assert.equal((error as NodeJS.ErrnoException).code, code);
    return true;
  };

  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    it(`on win32, ${code} with the peer's identical bytes in place is not an error`, () => {
      const pkg = install();
      setPlatform("win32");
      failRenames(code, true);

      stageJsYaml(root);

      assert.equal(fs.readFileSync(staged("js-yaml.mjs"), "utf8"), pkg.yaml);
      assert.equal(fs.readFileSync(staged("LICENSE"), "utf8"), pkg.license);
      assert.deepEqual(temps(), []);
    });
  }

  for (const [label, stale] of [
    ["absent", false],
    ["holding stale bytes", true],
  ] as const) {
    it(`on win32, EPERM with the target ${label} throws at once, without a retry`, () => {
      install();
      fs.mkdirSync(path.join(root, VENDOR_DIR), { recursive: true });
      if (stale) fs.writeFileSync(staged("js-yaml.mjs"), "stale\n");
      setPlatform("win32");
      failRenames("EPERM", false);

      assert.throws(() => stageJsYaml(root), raisesCode("EPERM"));

      assert.equal(renames.length, 1);
      if (stale) assert.equal(fs.readFileSync(staged("js-yaml.mjs"), "utf8"), "stale\n");
      else assert.ok(!fs.existsSync(staged("js-yaml.mjs")));
      assert.deepEqual(temps(), []);
    });
  }

  it("on linux, EPERM stays loud even with the peer's identical bytes in place", () => {
    install();
    setPlatform("linux");
    failRenames("EPERM", true);

    assert.throws(() => stageJsYaml(root), raisesCode("EPERM"));

    assert.equal(renames.length, 1);
    assert.deepEqual(temps(), []);
  });

  for (const code of ["ENOSPC", "EIO"]) {
    it(`on win32, ${code} is not transient and throws even with the peer's bytes in place`, () => {
      install();
      setPlatform("win32");
      failRenames(code, true);

      assert.throws(() => stageJsYaml(root), raisesCode(code));

      assert.equal(renames.length, 1);
      assert.deepEqual(temps(), []);
    });
  }
});

describe("isTransientReplaceError", () => {
  const coded = (code: string): Error => Object.assign(new Error(code), { code });

  it("is true for EPERM, EACCES and EBUSY on win32 only", () => {
    for (const code of ["EPERM", "EACCES", "EBUSY"]) {
      assert.equal(isTransientReplaceError(coded(code), "win32"), true, code);
      for (const other of ["linux", "darwin"] as const) {
        assert.equal(isTransientReplaceError(coded(code), other), false, `${code} on ${other}`);
      }
    }
  });

  it("is false on win32 for any other code", () => {
    for (const code of ["ENOENT", "ENOSPC", "EEXIST"]) {
      assert.equal(isTransientReplaceError(coded(code), "win32"), false, code);
    }
  });

  it("is false for a value that is not an error with a code", () => {
    for (const value of [undefined, null, "EPERM", {}, new Error("EPERM")]) {
      assert.equal(isTransientReplaceError(value, "win32"), false, String(value));
    }
  });
});
