// crewrig-extension-org-consent-pty.test.ts — the consent to an organization extension THROUGH THE REAL LAUNCHER (`node crewrig`, spec
// 0334 R11). Where a terminal is the stream, the tests run the launcher on a pseudo-terminal (pty-drive.ts): the declarations of each
// extension come before its question in every run, no escape sequence reaches the user, and y, n, Ctrl-D, Ctrl-C and a SIGINT during
// the work of a run end as the spec says. Those tests are POSIX only. The piped and `--allow-code` runs need no terminal and run on
// every platform. Not covered on Windows: the pseudo-terminal cases, so the key handling and the terminal's own signal to a group.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CONFIG_TOML } from "./lib/author-rig.ts";
import { extensionArchive, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  artifact,
  copyDirOf,
  declare,
  publish,
  recordFile,
  type OrgRig,
} from "./lib/crewrig-extension-org-rig.ts";
import { drivePty, type Answer, type PtyResult } from "./lib/pty-drive.ts";
import { assertLauncherRunIsSafe, newRuntimeWorld, type RuntimeWorld } from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const POSIX_ONLY =
  process.platform === "win32"
    ? "Windows has no pseudo-terminal in these tests: the key handling and the terminal's signal to a process group are not covered there"
    : false;

/** A tool that announces itself in the marker, then waits as a fetch or a placement does: it is the work a SIGINT interrupts. */
const WAITING_TOOL = [
  "#!/bin/sh",
  'if [ -n "$INTERRUPT_MARKER" ]; then echo started > "$INTERRUPT_MARKER"; fi',
  "export PATH=/usr/bin:/bin",
  "exec sleep 60",
  "",
].join("\n");

/** A stub claude with an empty plugin list, and a `plugin install` that waits, as the placement of a copy does. */
const WAITING_CLAUDE = [
  "#!/bin/sh",
  'case "$*" in',
  '  *"plugin list"*) echo "[]"; exit 0 ;;',
  '  *"plugin install"*)',
  '    if [ -n "$INTERRUPT_MARKER" ]; then echo started > "$INTERRUPT_MARKER"; fi',
  "    export PATH=/usr/bin:/bin",
  "    exec sleep 60 ;;",
  "esac",
  "exit 0",
  "",
].join("\n");

/** A stub claude whose `plugin install` sends SIGINT to the run alone (its parent), then succeeds and lists the plugin. */
const SIGNALLING_CLAUDE = [
  "#!/bin/sh",
  "export PATH=/usr/bin:/bin",
  'case "$*" in',
  '  *"plugin list"*)',
  `    if [ -f "$INSTALLED_MARKER" ]; then echo '[{"id":"kit@crewrig-launcher"}]'; else echo "[]"; fi ;;`,
  '  *"plugin install"*) : > "$INSTALLED_MARKER"; kill -INT $PPID; sleep 1 ;;',
  "esac",
  "exit 0",
  "",
].join("\n");

/** Two organization extensions: `kit` declares a hook and an MCP server with an environment, `guard` a plain server. */
function publishTwo(rig: OrgRig, cache: boolean): void {
  publish(
    rig,
    [
      artifact(rig, "kit", {
        manifest: {
          hooks: [
            { id: "guard", event: "PreToolUse", command: "node ${extensionRoot}/hooks/guard.js" },
          ],
          mcpServers: {
            main: {
              command: "node",
              args: ["${extensionRoot}/dist/index.js"],
              env: { SMOKE_FLAG: "one" },
            },
          },
        },
        files: { "hooks/guard.js": "0;\n" },
      }),
      artifact(rig, "guard"),
    ],
    cache,
  );
}

/** A launcher world with the two extensions published into its organization clone and its home. */
async function world(cache = true): Promise<{ w: RuntimeWorld; rig: OrgRig }> {
  const archive = await extensionArchive();
  const w = await newRuntimeWorld(rigs, servers, { archive });
  await w.cache();
  fs.writeFileSync(path.join(w.org, "crewrig.config.toml"), CONFIG_TOML);
  const rig = { ...w.rig, org: w.org, archive: w.versionRoot } as unknown as OrgRig;
  declare(w.org);
  publishTwo(rig, cache);
  return { w, rig };
}

/** The environment of a child of the world, as the string map the driver passes on. */
function childEnv(
  w: RuntimeWorld,
  extra: Record<string, string | undefined> = {},
): Record<string, string> {
  const merged = w.rig.env(w.env(extra));
  return Object.fromEntries(
    Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/** `node crewrig <args>` in the organization clone on a pseudo-terminal, answering each question with the next answer. */
function ptyRun(
  w: RuntimeWorld,
  args: readonly string[],
  answers: readonly Answer[],
  extra: { interruptWhen?: string; env?: Record<string, string> } = {},
): Promise<PtyResult> {
  assertLauncherRunIsSafe(args, false, w.env());
  return drivePty({
    argv: [process.execPath, path.join(w.org, "crewrig"), ...args],
    cwd: w.org,
    env: { ...childEnv(w), ...extra.env },
    answers,
    ...(extra.interruptWhen === undefined ? {} : { interruptWhen: extra.interruptWhen }),
    timeoutMs: 120_000,
  });
}

/** No escape byte and no written escape reached the user: the bytes of a terminal's cursor sequences are neither. */
function assertPlainText(transcript: Buffer): void {
  assert.equal(transcript.includes(0x1b), false, "an escape byte reached the terminal");
  assert.equal(
    transcript.toString("utf8").includes("\\x1b"),
    false,
    "an escape was written as text",
  );
}

/** Each extension's declarations come before its own question. */
function assertDeclaredBeforeQuestion(text: string, names: readonly string[]): void {
  for (const name of names) {
    const declared = text.indexOf(`${name} 1.0.0 declares`);
    const asked = text.indexOf(`Install ${name}? [y/N]`);
    assert.ok(
      declared >= 0 && asked > declared,
      `${name}: its declarations come after its question`,
    );
  }
}

describe(
  "the consent question through the launcher on a pseudo-terminal (R11)",
  { skip: POSIX_ONLY },
  () => {
    test(
      "the declarations come before each question, in every one of 20 runs, and no escape reaches the user",
      { timeout: 600_000 },
      async () => {
        const { w } = await world();
        for (let run = 1; run <= 20; run += 1) {
          const result = await ptyRun(
            w,
            ["extension", "install", "kit", "guard", "--cli", "gemini"],
            ["y", "n"],
          );
          const text = result.transcript.toString("utf8");
          assert.equal(result.status, 0, `run ${run}: ${text}`);
          assert.equal(result.prompts, 2, `run ${run}`);
          assertPlainText(result.transcript);
          assertDeclaredBeforeQuestion(text, ["kit", "guard"]);
        }
      },
    );

    test("y installs the extension, n refuses it and the others go on", async () => {
      const { w, rig } = await world();
      const result = await ptyRun(
        w,
        ["extension", "install", "kit", "guard", "--cli", "gemini"],
        ["n", "y"],
      );
      const text = result.transcript.toString("utf8");
      assert.equal(result.status, 0, text);
      assert.match(text, /kit: refused/);
      assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "kit")), false);
      assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "guard")), true);
      assertPlainText(result.transcript);
    });

    test("Ctrl-D at the question refuses it, as an answer of no, and exits 0 with nothing installed", async () => {
      const { w, rig } = await world();
      const result = await ptyRun(w, ["extension", "install", "kit", "--cli", "gemini"], ["EOF"]);
      assert.equal(result.status, 0, result.transcript.toString("utf8"));
      assert.equal(result.prompts, 1);
      assert.equal(fs.existsSync(recordFile(rig, "gemini")), false);
      assertPlainText(result.transcript);
    });

    test("Ctrl-C at the first question stops the run with one line, exit 1, and nothing installed", async () => {
      const { w, rig } = await world();
      const result = await ptyRun(
        w,
        ["extension", "install", "kit", "guard", "--cli", "gemini"],
        ["INT"],
      );
      const text = result.transcript.toString("utf8");
      // The launcher has no SIGINT handler, so the terminal's Ctrl-C ends it by the signal (a shell shows 130); the run's own line is above.
      assert.equal(result.signal, "SIGINT", text);
      assert.equal(result.prompts, 1, "no question after the interrupt");
      assert.match(text, /interrupted at the consent question; nothing was installed/);
      assert.equal(fs.existsSync(recordFile(rig, "gemini")), false);
      assertPlainText(result.transcript);
    });

    test("Ctrl-C at the second question, after y, still installs nothing", async () => {
      const { w, rig } = await world();
      const result = await ptyRun(
        w,
        ["extension", "install", "kit", "guard", "--cli", "gemini"],
        ["y", "INT"],
      );
      assert.equal(result.signal, "SIGINT", result.transcript.toString("utf8"));
      assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "kit")), false);
      assert.equal(fs.existsSync(recordFile(rig, "gemini")), false);
    });

    test("a SIGINT to the run while it fetches the artifact ends it by that signal, with nothing recorded", async () => {
      const { w, rig } = await world(false);
      const marker = path.join(w.rig.root, "fetching");
      fs.writeFileSync(path.join(w.stubs.dir, "gh"), WAITING_TOOL, { mode: 0o755 });
      const result = await ptyRun(w, ["extension", "install", "kit", "--cli", "gemini"], [], {
        interruptWhen: marker,
        env: { INTERRUPT_MARKER: marker },
      });
      const text = result.transcript.toString("utf8");
      assert.equal(result.timedOut, false, text);
      // The launcher has no handler of its own: the signal ends it, and the run does not go on to record anything.
      assert.equal(result.signal, "SIGINT", text);
      assert.equal(fs.existsSync(recordFile(rig, "gemini")), false);
    });

    test("a SIGINT to the run while an assistant places a copy ends it, and the record does not claim that copy", async () => {
      const { w, rig } = await world();
      const marker = path.join(w.rig.root, "placing");
      fs.writeFileSync(path.join(w.stubs.dir, "claude"), WAITING_CLAUDE, { mode: 0o755 });
      // The question comes before the placement: y lets the copy be placed, and the SIGINT arrives while the assistant runs.
      const result = await ptyRun(w, ["extension", "install", "kit", "--cli", "claude"], ["y"], {
        interruptWhen: marker,
        env: { INTERRUPT_MARKER: marker },
      });
      const text = result.transcript.toString("utf8");
      assert.equal(result.timedOut, false, text);
      assert.equal(result.signal, "SIGINT", text);
      assert.equal(
        fs.existsSync(path.join(rig.home, ".crewrig", "org-extensions", "records", "claude.json")),
        false,
      );
    });

    // The signal reaches the worker only, not the launcher: a listener left behind by the question would swallow it.
    test("after y, a SIGINT to the run alone ends it: the question's listener is gone", async () => {
      const { w, rig } = await world();
      const marker = path.join(w.rig.root, "installed");
      fs.writeFileSync(path.join(w.stubs.dir, "claude"), SIGNALLING_CLAUDE, { mode: 0o755 });
      const result = await ptyRun(w, ["extension", "install", "kit", "--cli", "claude"], ["y"], {
        env: { INSTALLED_MARKER: marker },
      });
      const text = result.transcript.toString("utf8");
      assert.equal(fs.existsSync(marker), true, text);
      assert.notEqual(result.status, 0, text);
      assert.equal(text.includes("[INSTALLED]"), false, text);
      assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
    });

    test("Ctrl-C read by readline on a terminal that is the output too: the entry run directly, exit 1", async () => {
      const { w } = await world();
      const result = await drivePty({
        argv: [
          process.execPath,
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
          path.join(w.versionRoot, "scripts", "crewrig-cli.ts"),
          "extension",
          "install",
          "kit",
          "--cli",
          "gemini",
        ],
        cwd: w.org,
        env: childEnv(w),
        answers: ["INT"],
        timeoutMs: 120_000,
      });
      const text = result.transcript.toString("utf8");
      assert.equal(result.status, 1, text);
      assert.match(text, /interrupted at the consent question; nothing was installed/);
    });
  },
);

describe("the piped and --allow-code runs through the launcher (R11)", () => {
  test("a run with no terminal and no --allow-code prints the declarations, exits 2 and writes nothing", async () => {
    const { w, rig } = await world();
    const run = await w.run(["extension", "install", "kit", "--cli", "gemini"], { stdin: "" });
    assert.equal(run.code, 2, run.out);
    assert.match(run.stderr, /--allow-code/);
    assert.match(run.stdout, /kit 1\.0\.0 declares/);
    assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "kit")), false);
    assert.equal(fs.existsSync(recordFile(rig, "gemini")), false);
  });

  test("--allow-code installs with the declarations printed before the installed line, and asks nothing", async () => {
    const { w } = await world();
    const run = await w.run(["extension", "install", "kit", "--cli", "gemini", "--allow-code"], {
      stdin: "",
    });
    assert.equal(run.code, 0, run.out);
    assert.equal(run.stdout.includes("[y/N]"), false, run.stdout);
    const declared = run.stdout.indexOf("kit 1.0.0 declares");
    const installed = run.stdout.indexOf("[INSTALLED] gemini: kit");
    assert.ok(declared >= 0 && installed > declared, run.stdout);
  });
});
