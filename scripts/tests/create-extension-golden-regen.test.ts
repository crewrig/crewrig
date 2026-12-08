// create-extension-golden-regen.test.ts — the restore round trip of the scaffolder manifest regen
// (spec 0258 R29). Masks 0, 1 and 2 are regenerated into a temporary directory. Then the manifest
// of mask 0 is deleted and the one of mask 1 corrupted, and a second regen must rewrite exactly
// those two, byte-identical to the committed files; mask 2 is intact and must not be listed. A third
// regen must write nothing. The committed fixtures are never written: the regen runs with
// CREATE_EXTENSION_GOLDEN_OUT pointing at the temporary directory.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { goldenFile } from "./lib/create-extension-golden.ts";

const REGEN = path.resolve(import.meta.dirname, "lib", "create-extension-golden-regen.ts");
const MASKS = [0, 1, 2];

const out = fs.mkdtempSync(path.join(os.tmpdir(), "create-extension-regen-"));
after(() => fs.rmSync(out, { recursive: true, force: true }));

/** Run the regen on `masks` into `out`. The test runner's context variable is withheld from the child. */
function regen(masks: readonly number[]) {
  const env = Object.fromEntries(
    Object.entries({ ...process.env, CREATE_EXTENSION_GOLDEN_OUT: out }).filter(
      ([key, value]) => value !== undefined && key !== "NODE_TEST_CONTEXT",
    ),
  );
  return spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", REGEN, ...masks.map(String)],
    { encoding: "utf8", env },
  );
}

const bytes = (file: string): Buffer => fs.readFileSync(file);
const listed = (masks: readonly number[]): string =>
  masks.map((mask) => `${goldenFile(mask, out)}\n`).join("");

test("a deleted and a corrupted manifest are restored byte-identical; the intact one is left alone", () => {
  const first = regen(MASKS);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, listed(MASKS));
  for (const mask of MASKS)
    assert.ok(bytes(goldenFile(mask, out)).equals(bytes(goldenFile(mask))), `mask ${mask}`);

  fs.rmSync(goldenFile(0, out));
  const corrupted = goldenFile(1, out);
  fs.writeFileSync(
    corrupted,
    fs
      .readFileSync(corrupted, "utf8")
      .replace(/"stdout": "[0-9a-f]+"/, `"stdout": "${"0".repeat(64)}"`),
  );
  assert.notDeepEqual(bytes(corrupted), bytes(goldenFile(1)));

  const second = regen(MASKS);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stdout, listed([0, 1]));
  for (const mask of [0, 1])
    assert.ok(bytes(goldenFile(mask, out)).equals(bytes(goldenFile(mask))), `mask ${mask}`);

  const third = regen(MASKS);
  assert.equal(third.status, 0, third.stderr);
  assert.equal(third.stdout, "golden unchanged\n");
});
