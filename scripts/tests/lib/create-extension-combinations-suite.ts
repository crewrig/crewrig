// create-extension-combinations-suite.ts — the G1 cases of the component-subset suite, one test per mask of a half
// (the halves are in create-extension-mask-halves.ts). create-extension-combinations.test.ts and its -b twin call
// `defineCombinations` with their half, so the names and bodies are the same whichever half runs them.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";

import {
  check,
  cloneTemplate,
  createTemplate,
  extDir,
  runEntry,
  selectionOf,
} from "./extension-sandbox.ts";

const BUDGET_MS = 300_000;

/** True when any file under `dir` (binary included) holds the literal `${SKELETON_`. */
function placeholderHits(dir: string): string[] {
  const needle = Buffer.from("${SKELETON_");
  const hits: string[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && fs.readFileSync(full).includes(needle)) hits.push(full);
    }
  };
  walk(dir);
  return hits;
}

export function defineCombinations(masks: readonly number[]): void {
  let template = "";
  before(() => {
    template = createTemplate();
  });

  describe(
    "G1 — every component subset scaffolds, renders and passes --check",
    { timeout: BUDGET_MS },
    () => {
      for (const mask of masks) {
        const selection = selectionOf(mask).split("\n").filter(Boolean);
        const label = `mask ${mask} (${selection.join(",") || "base-only"})`;
        test(`combinations::${label} scaffolds, has a manifest name, no placeholder, passes --check`, () => {
          const root = cloneTemplate(template);
          const scaffold = runEntry(
            root,
            "create-extension.ts",
            [`--components=${selection.join(",")}`],
            { NAME: `combo${mask}`, TIER: "org" },
          );
          assert.equal(scaffold.status, 0, `scaffold failed:\n${scaffold.combined}`);

          // G1 manifest: the name is read from the produced manifest, never assumed from NAME.
          const manifest = path.join(extDir(root, `combo${mask}`, "org"), "extension.json");
          assert.ok(fs.existsSync(manifest), "no extension.json produced");
          const realName = (JSON.parse(fs.readFileSync(manifest, "utf8")) as { name: string }).name;
          assert.equal(typeof realName, "string");

          // G1 placeholders: a recursive sweep over every file, binary included.
          assert.deepEqual(placeholderHits(path.dirname(manifest)), []);

          // G1 check: ONE combined --check, never a preceding `--target all`: that would leave
          // dist-claude-plugin/ in the extension source and make --check charge it as an
          // undeclared tool-designated file, a false failure of the test's own making. --check's
          // own RENDER-FAIL arm already forces a fresh render.
          const res = check(root, realName);
          assert.equal(res.status, 0, `--check failed:\n${res.combined}`);
        });
      }
    },
  );
}
