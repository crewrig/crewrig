// crewrig-setup-extensions-pty.test.ts — the checklist and the consent of `setup` THROUGH THE REAL LAUNCHER on a pseudo-terminal (spec 0335
// R2, R5): `node <org>/crewrig setup` runs under pty-drive.ts, which types the answers when the text of each question shows. A number or
// a name ticks the list, `none` and an empty line keep it as the spec says, Ctrl-D keeps the list, three invalid answers end the run with
// status 2, and Ctrl-C at a question installs nothing: the launcher, which has no listener, ends by the signal, as a shell reports 130. No
// escape byte reaches the terminal. POSIX only: Windows has no pseudo-terminal in these tests.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { answerArgs } from "./lib/org-rig.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { drivePty, type PtyResult, type PtyStep } from "./lib/pty-drive.ts";
import { extensionWorld, type ExtensionWorld } from "./lib/setup-extension-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const POSIX_ONLY =
  process.platform === "win32"
    ? "Windows has no pseudo-terminal in these tests: the key handling and the terminal's signal to a process group are not covered there"
    : false;

const GUARD = { name: "guard", files: { "hooks/guard.js": "0;\n" } };
const AUDIT = { name: "audit", files: { "hooks/audit.js": "0;\n" } };

/** `guard` forced, `audit` optional; nothing installed yet. */
async function published(): Promise<ExtensionWorld> {
  return extensionWorld(rigs, servers, [GUARD, AUDIT], { forced: ["guard"] });
}

/** The claude plugin ids the stand-in holds. */
function claudeIds(w: ExtensionWorld): string[] {
  const file = path.join(w.bin, "plugins-state.json");
  if (!fs.existsSync(file)) return [];
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { claude: { id: string }[] }).claude.map(
    (entry) => entry.id,
  );
}

/** `node <org>/crewrig setup --cli claude` on a terminal, with the other questions answered in advance and the given steps typed. */
function ptyRun(
  w: ExtensionWorld,
  steps: readonly PtyStep[],
  extra: readonly string[] = [],
): Promise<PtyResult> {
  return drivePty({
    argv: [
      process.execPath,
      path.join(w.org, "crewrig"),
      "setup",
      "--cli",
      "claude",
      ...answerArgs({}),
      ...extra,
    ],
    cwd: w.org,
    env: Object.fromEntries(
      Object.entries(w.runtime.rig.env(w.env())).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    answers: [],
    steps,
    timeoutMs: 120_000,
  });
}

/** No escape byte reached the terminal: the bytes of a cursor sequence are neither text nor a key echo. */
function assertPlainText(transcript: Buffer): void {
  assert.equal(transcript.includes(0x1b), false, "an escape byte reached the terminal");
}

const CHECKLIST = "Keep ticked:";
const CONSENT = "Install audit 1.0.0 for Claude Code?";

describe("R2, R5: the checklist and the consent on a terminal", { skip: POSIX_ONLY }, () => {
  test("a number ticks the optional extension and yes installs it; the forced one is placed too", async () => {
    const w = await published();
    const result = await ptyRun(w, [
      { after: CHECKLIST, keys: "1\n" },
      { after: CONSENT, keys: "yes\n" },
    ]);
    const text = result.transcript.toString("utf8");
    assert.equal(result.status, 0, text);
    assert.match(text, /\[INSTALLED\] claude: audit 1\.0\.0/, text);
    assert.match(text, /\[INSTALLED\] claude: guard 1\.0\.0/, text);
    assert.deepEqual(claudeIds(w).sort(), ["audit@crewrig-launcher", "guard@crewrig-launcher"]);
    assertPlainText(result.transcript);
  });

  test("none keeps only the forced extension, and a question is not asked for the one not ticked", async () => {
    const w = await published();
    const result = await ptyRun(w, [{ after: CHECKLIST, keys: "none\n" }]);
    const text = result.transcript.toString("utf8");
    assert.equal(result.status, 0, text);
    assert.equal(text.includes(CONSENT), false, "no consent question for an extension not ticked");
    assert.deepEqual(claudeIds(w), ["guard@crewrig-launcher"]);
    assertPlainText(result.transcript);
  });

  test("Ctrl-D at the checklist keeps the list as shown, and a terminal is not told that there is no terminal", async () => {
    const w = await published();
    const result = await ptyRun(w, [{ after: CHECKLIST, keys: "\u0004" }]);
    const text = result.transcript.toString("utf8");
    assert.equal(result.status, 0, text);
    assert.equal(text.includes("no answer on a run without a terminal"), false, text);
    assert.deepEqual(claudeIds(w), ["guard@crewrig-launcher"]);
  });

  test("three invalid answers on a terminal end the run with status 2, and nothing is installed", async () => {
    const w = await published();
    // The question is printed once; each retry is asked after the error line of the one before it (spec 0256 R15).
    const error = "invalid answer for 'extensions'";
    const result = await ptyRun(w, [
      { after: CHECKLIST, keys: "bogus\n" },
      { after: error, keys: "bogus\n" },
      { after: error, keys: "bogus\n" },
    ]);
    const text = result.transcript.toString("utf8");
    assert.equal(result.status, 2, text);
    assert.match(text, /invalid answer for 'extensions'/, text);
    assert.deepEqual(claudeIds(w), []);
    assertPlainText(result.transcript);
  });

  test("Ctrl-C at the consent question installs nothing, and the launcher ends by the signal (spec 0334 R11)", async () => {
    const w = await published();
    const result = await ptyRun(w, [
      { after: CHECKLIST, keys: "1\n" },
      { after: CONSENT, keys: "\u0003" },
    ]);
    const text = result.transcript.toString("utf8");
    // Through the launcher the signal ends the launcher itself, which a shell reports as 130; the run's own code is 1 when run directly.
    assert.ok(result.signal === "SIGINT" || result.status === 130 || result.status === 1, text);
    assert.equal(text.includes("[INSTALLED]"), false, text);
    assert.deepEqual(claudeIds(w), []);
    assertPlainText(result.transcript);
  });

  test("a name ticks the optional extension and no refuses it: the refusal is named and only the forced one is placed", async () => {
    const w = await published();
    const result = await ptyRun(w, [
      { after: CHECKLIST, keys: "audit\n" },
      { after: CONSENT, keys: "no\n" },
    ]);
    const text = result.transcript.toString("utf8");
    assert.equal(result.status, 0, text);
    assert.match(text, /audit: refused; the Claude Code copy stays as it was/, text);
    assert.deepEqual(claudeIds(w), ["guard@crewrig-launcher"]);
    assertPlainText(result.transcript);
  });

  test("Ctrl-D at the consent question is no answer: that copy fails, is named with the answer to give, and exits 1", async () => {
    const w = await published();
    const result = await ptyRun(w, [
      { after: CHECKLIST, keys: "audit\n" },
      { after: CONSENT, keys: "\u0004" },
    ]);
    const text = result.transcript.toString("utf8");
    assert.equal(result.status, 1, text);
    assert.match(text, /audit: no answer; the Claude Code copy stays as it was/, text);
    assert.match(text, /--answer extension-consent\.audit=yes/, text);
    assert.deepEqual(claudeIds(w), ["guard@crewrig-launcher"]);
    assertPlainText(result.transcript);
  });
});
