// crewrig-install-record-hook-neighbours.test.ts — what stands around the entry of an organization hook when the
// `install-record` step removes it (spec 0324 R17): an operator or framework entry in the same group, event or named hook
// stays, only what the removal empties goes, and a hook file that cannot be rewritten safely is left as it is.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { recordFile } from "../lib/setup/install-record-file.ts";
import {
  HOOK_FILE,
  commandOf,
  installed,
  put,
  readHookFile,
  recordStep,
  sourceOf,
  tempDir,
  textOf,
  under,
} from "./lib/org-hook-record.ts";

const NO = "overlay.hooks was answered no";
const recordText = (home: string): string => fs.readFileSync(recordFile(home, "claude"), "utf8");

describe("the hook file is left alone when it cannot be rewritten safely", () => {
  const cases: [string, (text: string) => string][] = [
    ["not JSON", (text) => `// mine\n${text}`],
    ["a number a rewrite would change", (text) => text.replace(/": 7\b/, '": 7.0')],
    ["a duplicate key", (text) => text.replace("{", '{\n  "model": "a",\n  "model": "b",')],
  ];
  for (const [what, edit] of cases) {
    test(what, async () => {
      const { home, org } = await installed("claude", ["guard"]);
      const text = edit(readHookFile(home, "claude"));
      put(home, HOOK_FILE.claude, text);
      const { lines } = await recordStep(home, org, "claude", (log) =>
        log.withdrawn.set(sourceOf("guard"), NO),
      );
      assert.equal(readHookFile(home, "claude"), text);
      assert.ok(
        lines.includes(
          "  Left in place: ~/.claude/settings.json, the PreToolUse entry of the organization hook guard — it could not be removed; it is still active, and with `on-error: deny` it refuses tool calls, until you delete it by hand",
        ),
        lines.join("\n"),
      );
      assert.match(recordText(home), /"kind": "hook"/, "the entry stays recorded");
      assert.deepEqual(
        fs.readdirSync(path.join(home, ".claude")).filter((name) => name.includes(".bak.")),
        [],
      );
    });
  }

  test("a file reached through a link", { skip: process.platform === "win32" }, async () => {
    const { home, org } = await installed("claude", ["guard"]);
    const elsewhere = tempDir();
    fs.renameSync(under(home, ".claude"), under(elsewhere, "dot-claude"));
    fs.symlinkSync(under(elsewhere, "dot-claude"), under(home, ".claude"));
    const text = readHookFile(home, "claude");
    const { lines } = await recordStep(home, org, "claude", (log) =>
      log.withdrawn.set(sourceOf("guard"), NO),
    );
    assert.equal(readHookFile(home, "claude"), text);
    assert.match(lines.join("\n"), /Left in place: ~\/\.claude\/settings\.json, .*symlinked/);
  });
});

describe("the entries around ours", () => {
  test("claude: a framework handler that joined our group stays, and the group with it", async () => {
    const { home, org } = await installed("claude", ["guard"]);
    const guard = { type: "command", command: 'node "/opt/crewrig/hooks/worktree-git-guard.ts"' };
    const doc = JSON.parse(readHookFile(home, "claude")) as {
      hooks: { PreToolUse: { hooks: unknown[] }[] };
    };
    doc.hooks.PreToolUse.at(-1)?.hooks.push(guard);
    put(home, HOOK_FILE.claude, textOf(doc));
    await recordStep(home, org, "claude", (log) => log.withdrawn.set(sourceOf("guard"), NO));
    const after = JSON.parse(readHookFile(home, "claude")) as typeof doc;
    assert.deepEqual(after.hooks.PreToolUse.at(-1), { hooks: [guard] });
  });

  test("claude: `hooks` goes when ours was its only entry; the other settings stay", async () => {
    const { home, org } = await installed("claude", ["guard"]);
    const command = commandOf(home, "claude", "guard");
    const ours = { hooks: [{ type: "command", command, timeout: 25 }] };
    put(home, HOOK_FILE.claude, textOf({ model: "x", hooks: { PreToolUse: [ours] } }));
    await recordStep(home, org, "claude", (log) => log.withdrawn.set(sourceOf("guard"), NO));
    assert.equal(readHookFile(home, "claude"), textOf({ model: "x" }));
  });

  test("copilot: the file setup made goes with its last entry; one with anything else stays", async () => {
    for (const extra of [{}, { disableAllHooks: true }]) {
      const { home, org } = await installed("copilot", ["audit"]);
      const command = commandOf(home, "copilot", "audit");
      const entry = { type: "command", command, timeoutSec: 25 };
      put(
        home,
        HOOK_FILE.copilot,
        textOf({ version: 1, ...extra, hooks: { sessionEnd: [entry] } }),
      );
      await recordStep(home, org, "copilot", (log) => log.withdrawn.set(sourceOf("audit"), NO));
      const kept = Object.keys(extra).length > 0;
      assert.equal(fs.existsSync(under(home, HOOK_FILE.copilot)), kept);
      if (kept)
        assert.equal(readHookFile(home, "copilot"), textOf({ version: 1, ...extra, hooks: {} }));
    }
  });

  test("antigravity: another event of our named hook stays; only the recorded event goes", async () => {
    const { home, org } = await installed("antigravity", ["guard"]);
    const doc = JSON.parse(readHookFile(home, "antigravity")) as Record<string, object>;
    const stop = [{ type: "command", command: "/usr/local/bin/mine" }];
    doc["crewrig-org-guard"] = { ...doc["crewrig-org-guard"], Stop: stop };
    put(home, HOOK_FILE.antigravity, textOf(doc));
    await recordStep(home, org, "antigravity", (log) => log.withdrawn.set(sourceOf("guard"), NO));
    const after = JSON.parse(readHookFile(home, "antigravity")) as Record<string, object>;
    assert.deepEqual(after["crewrig-org-guard"], { Stop: stop });
  });

  test("antigravity: an operator's named hook that is a copy of ours is named and never removed", async () => {
    const { home, org } = await installed("antigravity", ["guard"]);
    const doc = JSON.parse(readHookFile(home, "antigravity")) as Record<string, object>;
    const mine = doc["crewrig-org-guard"] ?? {};
    put(home, HOOK_FILE.antigravity, textOf({ "my-guard": mine, ...doc }));
    const { lines } = await recordStep(home, org, "antigravity", (log) =>
      log.withdrawn.set(sourceOf("guard"), NO),
    );
    const after = JSON.parse(readHookFile(home, "antigravity")) as Record<string, object>;
    assert.deepEqual(after["my-guard"], mine);
    assert.equal(after["crewrig-org-guard"], undefined);
    assert.match(lines.join("\n"), /Left in place: .*a PreToolUse entry that runs org-hook-runner/);
  });

  test("two entries of one hook: the recorded one goes, the other is named and stays recorded", async () => {
    const { home, org } = await installed("claude", ["guard"]);
    const doc = JSON.parse(readHookFile(home, "claude")) as {
      hooks: { PreToolUse: unknown[] };
    };
    const command = commandOf(home, "claude", "guard").replace("/opt/crewrig", "/opt/older");
    const older = { hooks: [{ type: "command", command, timeout: 25 }] };
    doc.hooks.PreToolUse.push(older);
    put(home, HOOK_FILE.claude, textOf(doc));
    const { lines } = await recordStep(home, org, "claude", (log) =>
      log.withdrawn.set(sourceOf("guard"), NO),
    );
    const after = JSON.parse(readHookFile(home, "claude")) as typeof doc;
    assert.deepEqual(after.hooks.PreToolUse.at(-1), older);
    assert.equal(after.hooks.PreToolUse.length, 3);
    assert.ok(
      lines.some((l) => l.includes("Left in place: ~/.claude/settings.json")),
      lines.join("\n"),
    );
    assert.match(recordText(home), /"kind": "hook"/);
  });
});
