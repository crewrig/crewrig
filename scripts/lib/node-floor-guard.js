// node-floor-guard.js — Node.js floor guard (spec 0240 R1-R3, R16).
//
// Plain ES5 on purpose: it must parse and run on Node.js releases that cannot
// strip TypeScript types, so it uses no `const`/`let`, no arrow function, no
// template literal and no `import`. By default it imports nothing — not even a
// built-in module — and touches no file, so a rejected release leaves the disk
// exactly as it found it. The opt-in `--deps` branch is the one exception,
// described below. It runs unchanged as CommonJS (typeless root) and as an ES
// module (archive root with "type": "module"), where the export and the
// `--deps` branch are skipped.
//
// Two ways to use it:
//   node scripts/lib/node-floor-guard.js   exits 1 with one diagnostic line on
//                                           stderr below the floor; exits 0
//                                           silently otherwise.
//   node scripts/lib/node-floor-guard.js --deps
//                                           the same floor check, then the
//                                           dependency check: exits 1 with one
//                                           line on stderr naming
//                                           `task lint-bootstrap` when
//                                           node_modules/js-yaml is missing from
//                                           the repository root (two levels above
//                                           this file); exits 0 silently otherwise.
//   require('./node-floor-guard.js')       same check on load; the exported
//                                           `evaluate` and `evaluateDeps` are pure
//                                           functions.
//
// Only the `--deps` branch loads the built-in 'fs' and 'path', and only after
// the floor check; it tests one path for existence and reads no file content.
// Callers that run the guard bare, before `npm ci`, pass no flag and see no
// change.
//
// Stable tokens: the floor diagnostic always contains `requires Node.js >= 24`.
// The assertions that depend on it live in scripts/tests/node-floor-guard.test.ts,
// run by the `node-floor-guard` CI capability (ci/capabilities/). Change the
// wording only together with that test. The dependency diagnostic always
// contains `run: task lint-bootstrap`, asserted by the same test file.
//
// Admitted to the JavaScript ratchet through ci/js-exceptions.txt, category
// `node-floor-guard` (spec 0238 R3).

"use strict";

var FLOOR = 24;
var DOWNLOAD_URL = "https://nodejs.org/en/download";
var JS_YAML_MANIFEST = "node_modules/js-yaml/package.json";

/**
 * Decide whether a `process.version`-style string meets the floor.
 * @param {string} versionString e.g. "v24.0.0"
 * @returns {{ ok: boolean, message: string }} `message` is empty when ok.
 */
function evaluate(versionString) {
  var match = /^v?(\d+)\./.exec(String(versionString));
  var major = match ? parseInt(match[1], 10) : NaN;
  if (major >= FLOOR) {
    return { ok: true, message: "" };
  }
  return {
    ok: false,
    message:
      "crewrig: Node.js " +
      versionString +
      " detected; crewrig requires Node.js >= " +
      FLOOR +
      ". Install a supported release from " +
      DOWNLOAD_URL,
  };
}

/**
 * Decide whether the opt-in dependency check passes. Pure: the caller supplies
 * the existence test, so nothing here touches the disk.
 * @param {(relativePath: string) => boolean} existsFn tests one path relative
 *   to the repository root
 * @returns {{ ok: boolean, message: string }} `message` is empty when ok.
 */
function evaluateDeps(existsFn) {
  if (existsFn(JS_YAML_MANIFEST)) {
    return { ok: true, message: "" };
  }
  return {
    ok: false,
    message:
      "crewrig: dependencies are missing (node_modules/js-yaml not found); " +
      "run: task lint-bootstrap",
  };
}

var verdict = evaluate(process.version);
if (!verdict.ok) {
  process.stderr.write(verdict.message + "\n");
  process.exit(1);
}

// Under an ES-module root (the archive root of spec 0315 R11) `module` and `require` are not defined and the file
// runs as an ES module: the check above still decides, and only the opt-in branch and the export are skipped.
var isCommonJs = typeof module === "object" && module !== null && typeof require === "function";

// Opt-in: the flag is read only when this file is the entry point, and only
// this branch loads the built-in modules. The version check above runs first.
if (isCommonJs && require.main === module && process.argv.indexOf("--deps") !== -1) {
  var fs = require("fs");
  var path = require("path");
  var repoRoot = path.resolve(__dirname, "..", "..");
  var depsVerdict = evaluateDeps(function (relativePath) {
    return fs.existsSync(path.join(repoRoot, relativePath));
  });
  if (!depsVerdict.ok) {
    process.stderr.write(depsVerdict.message + "\n");
    process.exit(1);
  }
}

if (typeof module === "object" && module !== null) {
  module.exports = { FLOOR: FLOOR, evaluate: evaluate, evaluateDeps: evaluateDeps };
}
