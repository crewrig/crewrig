/*
provenance:
  version: "1.0.0"
  canonical: "${CANONICAL_REPO}"
  feedback: "${CANONICAL_REPO}"
*/
// org-hook-runner.cjs — the command of an organization hook entry (spec 0324 R9, R12, R18), run as
//   node hooks/org-hook-runner.cjs <cli> <event> <dir> <digest> <on-error>
// with the CLI's native payload on standard input.
//
// Plain ES5 on purpose: any Node.js able to start this file reaches the floor check, as the floor guard of spec 0240
// does. Below the floor this file runs no script, reads no hook file and does not load the floor guard module (which
// exits the process at load); it prints one line naming the hook and the floor, and answers `on-error` with its own
// copy of the CLI answers below. At or above the floor it loads the runner body, scripts/lib/org-hooks/runner.ts, which
// is ECMAScript and is loaded by require() with no top-level await. The copy of the answers here is kept equal to
// scripts/lib/org-hooks/verdict.ts by a test, so the two never drift.
//
// The file is CommonJS by its extension whatever the nearest package.json says (spec 0324 R18). The body's module type
// comes from the archive root (type module). The warning listeners are cleared before the body loads, as the
// worktree guard does, so that a checkout whose root has no type prints no module-type notice on standard error.
//
// Admitted to the JavaScript ratchet through ci/js-exceptions.txt, category `node-floor-guard` (spec 0324 R9).

"use strict";

var FLOOR = 24;
var DOWNLOAD_URL = "https://nodejs.org/en/download";
var NAME = /^[a-z][a-z0-9-]{0,39}$/;
var LINE = "\n";

// The allow answers: empty for the three CLIs that allow by silence, and the `ask` form of Antigravity CLI (spec 0248 R40).
var ALLOW = {
  claude: "",
  gemini: "",
  copilot: "",
  antigravity: '{"decision": "ask"}' + LINE,
};

// The deny answers, with the forms of scripts/lib/org-hooks/verdict.ts, which states the source of each one.
function denyAnswer(cli, reason) {
  if (cli === "claude") {
    return (
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      }) + LINE
    );
  }
  if (cli === "copilot") {
    return JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: reason }) + LINE;
  }
  return JSON.stringify({ decision: "deny", reason: reason }) + LINE;
}

// The floor message of scripts/lib/node-floor-guard.js evaluate(), composed here with the same words.
function floorMessage(version) {
  var match = /^v?(\d+)\./.exec(String(version));
  var major = match ? parseInt(match[1], 10) : NaN;
  if (major >= FLOOR) return "";
  return (
    "crewrig: Node.js " +
    version +
    " detected; crewrig requires Node.js >= " +
    FLOOR +
    ". Install a supported release from " +
    DOWNLOAD_URL
  );
}

// The name of the hook: the last segment of its directory when it is a valid hook name, `unknown` otherwise.
function hookName(dir) {
  var parts = String(dir)
    .split(/[\\/]/)
    .filter(function (part) {
      return part !== "";
    });
  var last = parts.length > 0 ? parts[parts.length - 1] : "";
  return NAME.test(last) ? last : "unknown";
}

// Writes the answer of an error under the rules of scripts/lib/org-hooks/runner.ts: a pre-tool call gets the CLI's allow,
// or its deny when on-error is the word `deny`; a session-end gets no output; a CLI outside the four gets none. The
// diagnostic is the one line of runner.ts for the same case, with the same suffix.
function answerError(args, cause) {
  var cli = args[0];
  var name = hookName(args.length > 2 ? args[2] : "");
  var message = "crewrig: org hook " + name + ": " + cause;
  var sessionEnd = args[1] === "session-end";
  var deny = args.length === 5 && args[4] === "deny";
  var known = cli === "claude" || cli === "gemini" || cli === "copilot" || cli === "antigravity";
  if (!known) {
    process.stderr.write(message + "\n");
    return;
  }
  if (sessionEnd) {
    process.stderr.write(message + "; the session is unchanged\n");
    return;
  }
  if (deny) {
    process.stderr.write(message + "; the call is refused (on-error deny)\n");
    process.stdout.write(denyAnswer(cli, message));
    return;
  }
  process.stderr.write(message + "; the call proceeds (on-error allow)\n");
  process.stdout.write(ALLOW[cli]);
}

function drainStdin() {
  if (!process.stdin.isTTY) process.stdin.resume();
}

var args = process.argv.slice(2);
var name = hookName(args.length > 2 ? args[2] : "");
var floor = floorMessage(process.version);

if (floor !== "") {
  // Below the floor the line is the guard's own message, named by the hook, and the answer follows on-error.
  var cli = args[0];
  var known = cli === "claude" || cli === "gemini" || cli === "copilot" || cli === "antigravity";
  var line = "crewrig: org hook " + name + ": " + floor;
  process.stderr.write(line + "\n");
  drainStdin();
  if (known && args[1] !== "session-end") {
    if (args.length === 5 && args[4] === "deny") process.stdout.write(denyAnswer(cli, line));
    else process.stdout.write(ALLOW[cli]);
  }
} else {
  process.removeAllListeners("warning");
  var body = null;
  try {
    body = require("../scripts/lib/org-hooks/runner.ts");
  } catch (err) {
    drainStdin();
    answerError(
      args,
      "the runner cannot be loaded (" + (err && err.code ? String(err.code) : "load error") + ")",
    );
  }
  if (body !== null) {
    try {
      Promise.resolve(body.run(args)).then(undefined, function () {
        answerError(args, "the runner failed internally");
      });
    } catch (err) {
      answerError(args, "the runner failed internally");
    }
  }
}
