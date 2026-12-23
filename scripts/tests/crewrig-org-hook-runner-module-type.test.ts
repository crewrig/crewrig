// crewrig-org-hook-runner-module-type.test.ts — the runner and a `.mjs` and a `.cjs` script behave the same under an
// ancestor package.json of any kind, with nothing on standard error (spec 0324 R18, R21; spec 0315 R11). The runner runs
// from an extracted archive built from the framework manifest alone, so a module it loads and the manifest forgets fails
// here too (spec 0315 R10).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";

import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import { extractArchive } from "./lib/archive-hooks.ts";
import { manifestArchive, trackRigs, type Archive } from "./lib/launcher-rig.ts";
import {
  CLIS,
  digestOf,
  makeScriptCopy,
  runShim,
  shellPayload,
  tmp,
} from "./lib/org-hook-smoke.ts";

const rigs = trackRigs();
let archive: Archive;
before(() => {
  archive = manifestArchive();
});
process.once("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const ANCESTORS = {
  commonjs: '{"type":"commonjs"}\n',
  module: '{"type":"module"}\n',
  "without type": '{"name":"hostile-ancestor"}\n',
  malformed: "{not json",
  absent: undefined,
} as const;
type Ancestor = keyof typeof ANCESTORS;

/** `<base>/package.json` is above both the extracted version and the hook copies, as the user's home is. */
function layout(ancestor: Ancestor): { base: string; shim: string } {
  const base = rigs.make().newDir("module-type");
  const root = path.join(base, "versions", "1");
  const text = ANCESTORS[ancestor];
  if (text !== undefined) fs.writeFileSync(path.join(base, "package.json"), text);
  fs.mkdirSync(root, { recursive: true });
  extractArchive(archive, root);
  return { base, shim: path.join(root, "hooks", "org-hook-runner.cjs") };
}

const DENY = '{"decision": "deny", "reason": "from a sibling file"}';

/**
 * Each script reads a second file of its own directory. Under a malformed ancestor, Node.js itself refuses a `require`
 * of a sibling from CommonJS, so the `.cjs` script reads its file there; the module types of R18 all load it.
 */
function scripts(ancestor: Ancestor): Record<"mjs" | "cjs", Record<string, string>> {
  const cjs: Record<string, string> =
    ancestor === "malformed"
      ? {
          "main.cjs": `process.stdout.write(require("node:fs").readFileSync(__dirname + "/verdict.json", "utf8"));\n`,
          "verdict.json": DENY,
        }
      : {
          "main.cjs": `process.stdout.write(require("./helper.cjs"));\n`,
          "helper.cjs": `module.exports = ${JSON.stringify(DENY)};\n`,
        };
  return {
    mjs: {
      "main.mjs": `import { verdict } from "./helper.mjs";\nprocess.stdout.write(verdict);\n`,
      "helper.mjs": `export const verdict = ${JSON.stringify(DENY)};\n`,
    },
    cjs,
  };
}

describe("the runner and its scripts under any ancestor package.json (spec 0324 R18)", () => {
  for (const ancestor of Object.keys(ANCESTORS) as Ancestor[]) {
    for (const extension of ["mjs", "cjs"] as const) {
      test(`ancestor ${ancestor}, a .${extension} script: the same answer, nothing on stderr`, () => {
        const { base, shim } = layout(ancestor);
        for (const cli of CLIS) {
          const copy = makeScriptCopy(
            path.join(base, "org-hooks", extension),
            cli,
            scripts(ancestor)[extension],
            { main: `main.${extension}` },
          );
          const run = runShim([cli, "pre-tool", copy, digestOf(copy), "allow"], {
            payload: shellPayload(cli, tmp, "echo ok"),
            shim,
          });
          assert.equal(run.stderr, "", cli);
          assert.equal(run.stdout, VERDICTS[cli].deny("from a sibling file"), cli);
          assert.equal(run.code, 0, cli);
        }
      });
    }
  }

  // The negative control: the root's own package.json is what makes the runner body an ECMAScript module. It also
  // reaches the answer the shim gives, with its own copy of the forms, when the body cannot be loaded.
  for (const onError of ["allow", "deny"] as const) {
    test(`a root declaring commonjs cannot load the body: on-error ${onError} is answered by the shim`, () => {
      const { base, shim } = layout("absent");
      const root = path.join(path.dirname(shim), "..", "package.json");
      fs.writeFileSync(root, '{"name":"crewrig","type":"commonjs"}\n');
      for (const cli of CLIS) {
        const copy = makeScriptCopy(path.join(base, "org-hooks"), cli, scripts("absent").mjs, {
          main: "main.mjs",
        });
        const run = runShim([cli, "pre-tool", copy, digestOf(copy), onError], {
          payload: shellPayload(cli, tmp, "x"),
          shim,
        });
        const [, message = ""] =
          /^(crewrig: org hook probe: the runner cannot be loaded \([A-Za-z_ ]+\)); /.exec(
            run.stderr,
          ) ?? [];
        assert.notEqual(message, "", run.stderr);
        assert.equal(
          run.stdout,
          onError === "deny" ? VERDICTS[cli].deny(message) : VERDICTS[cli].allow,
        );
        assert.equal(run.code, 0);
      }
    });
  }
});
