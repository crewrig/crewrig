// crewrig-setup-extensions.test.ts — the organization extensions of `setup`, THROUGH THE REAL LAUNCHER (`node <org>/crewrig setup`, spec 0335
// R1 to R9). The world is setup-extension-rig.ts: the extension archive, a clone of the organization, a lock and releases served by a gh
// stand-in, and stand-ins of claude, copilot and agy whose plugin lists follow what was installed. Each scenario of the spec is one test:
// a forced and an optional extension, the answers given in advance, a refused consent, a name that is not offered, one failure among
// several, a fault of the record, a fault of the declarations with no lock and no record, Gemini CLI absent before the run, and a copy
// whose hand edits are saved when it is unticked. The interactive questions are in crewrig-setup-extensions-pty.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CONSENT_STATEMENT } from "../lib/crewrig-cli/extension/org/consent.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { extensionWorld, type ExtensionWorld } from "./lib/setup-extension-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const GUARD = { name: "guard", files: { "hooks/guard.js": "0;\n" } };
const AUDIT = { name: "audit", files: { "hooks/audit.js": "0;\n" } };

/** The claude plugins the stand-in holds, by id. */
function claudeIds(w: ExtensionWorld): string[] {
  const file = path.join(w.bin, "plugins-state.json");
  if (!fs.existsSync(file)) return [];
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { claude: { id: string }[] }).claude.map(
    (entry) => entry.id,
  );
}

/** The record of `cli`: the extension names it holds, and the entries themselves. */
function recordOf(w: ExtensionWorld, cli: string): Record<string, { version: string }> {
  const file = path.join(w.runtime.home, ".crewrig", "org-extensions", "records", `${cli}.json`);
  if (!fs.existsSync(file)) return {};
  return (
    JSON.parse(fs.readFileSync(file, "utf8")) as { extensions: Record<string, { version: string }> }
  ).extensions;
}

/** A world with `guard` forced and `audit` optional, run once so that both are installed for claude when `installed` is true. */
async function published(installed: boolean): Promise<ExtensionWorld> {
  const w = await extensionWorld(rigs, servers, [GUARD, AUDIT], { forced: ["guard"] });
  if (installed) {
    const first = await w.setup("claude", [
      "--answer",
      "extensions=audit",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(first.code, 0, first.out);
  }
  return w;
}

describe("R1, R2, R4: a forced and an optional extension, with no terminal and no answer", () => {
  test("the forced one is placed with no question, the optional one stays unticked, and the run says so", async () => {
    const w = await published(false);
    const result = await w.setup("claude");
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /Organization extensions for Claude Code:/);
    assert.match(result.out, /\) \[x\] guard 1\.0\.0 \(forced\)/);
    assert.match(result.out, /\) \[ \] audit 1\.0\.0/);
    assert.match(result.out, /no answer on a run without a terminal; the list is kept as shown/);
    assert.match(result.out, /--answer extensions=/);
    assert.deepEqual(Object.keys(recordOf(w, "claude")), ["guard"]);
    assert.deepEqual(claudeIds(w), ["guard@crewrig-launcher"]);
  });
});

describe("R3, R5: the answers given in advance", () => {
  test("ticking an optional one and answering yes places both; the record keeps both entries (spec 0335 F1)", async () => {
    const w = await published(false);
    const result = await w.setup("claude", [
      "--answer",
      "extensions=audit",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /\[INSTALLED\] claude: audit 1\.0\.0/);
    assert.match(result.out, /\[INSTALLED\] claude: guard 1\.0\.0/);
    assert.deepEqual(Object.keys(recordOf(w, "claude")).sort(), ["audit", "guard"]);
    assert.deepEqual(claudeIds(w).sort(), ["audit@crewrig-launcher", "guard@crewrig-launcher"]);
  });

  test("a refused consent leaves the optional extension out and does not fail the run", async () => {
    const w = await published(false);
    const result = await w.setup("claude", [
      "--answer",
      "extensions=audit",
      "--answer",
      "extension-consent.audit=no",
    ]);
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /audit: refused; the Claude Code copy stays as it was/);
    assert.deepEqual(Object.keys(recordOf(w, "claude")), ["guard"]);
  });

  test("a name that is not offered is a usage error that lists the offered names, before any write", async () => {
    const w = await published(false);
    const result = await w.setup("claude", ["--answer", "extensions=nosuch"]);
    assert.equal(result.code, 2, result.out);
    assert.match(result.stderr, /'nosuch' is not offered here; offered extensions: audit, guard/);
    assert.deepEqual(recordOf(w, "claude"), {});
    assert.deepEqual(claudeIds(w), []);
  });
});

describe("R5: what a consent says", () => {
  test("the statement of what consent does not protect against is printed once, before the declarations", async () => {
    const w = await published(false);
    const result = await w.setup("claude", [
      "--answer",
      "extensions=audit",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(result.code, 0, result.out);
    const parts = result.out.split(CONSENT_STATEMENT);
    assert.equal(parts.length, 2, result.out);
    assert.ok(!parts[0]?.includes("declares"), "no declaration comes before the statement");
    assert.ok(parts[1]?.includes("declares"), "the declarations follow it");
  });
});

describe("a name that every object also has", () => {
  test("an extension named `constructor` is offered and placed beside a record that does not hold it", async () => {
    const odd = { name: "constructor", files: { "hooks/odd.js": "0;\n" } };
    const w = await extensionWorld(rigs, servers, [GUARD, odd], { forced: ["guard"] });
    const first = await w.setup("claude");
    assert.equal(first.code, 0, `${first.out}${first.stderr}`);
    const result = await w.setup("claude", [
      "--answer",
      "extensions=constructor",
      "--answer",
      "extension-consent.constructor=yes",
    ]);
    assert.equal(result.code, 0, `${result.out}${result.stderr}`);
    assert.deepEqual(Object.keys(recordOf(w, "claude")).sort(), ["constructor", "guard"]);
    assert.deepEqual(claudeIds(w).sort(), [
      "constructor@crewrig-launcher",
      "guard@crewrig-launcher",
    ]);
  });
});

describe("R8: one failure does not stop the others", () => {
  test("an optional extension whose release does not match the lock stays as it was, the others go on, and the run exits 1", async () => {
    const w = await published(true);
    const lock = path.join(w.org, "extensions", "org", "crewrig-extensions.lock.json");
    const doc = JSON.parse(fs.readFileSync(lock, "utf8")) as {
      extensions: Record<string, Record<string, string>>;
    };
    doc.extensions["audit"] = {
      ...doc.extensions["audit"],
      version: "1.1.0",
      tag: "audit-v1.1.0",
      asset: "audit-1.1.0.tgz",
    };
    fs.writeFileSync(lock, `${JSON.stringify(doc, null, 2)}\n`);
    const result = await w.setup("claude", [
      "--answer",
      "extensions=audit,guard",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(result.code, 1, result.out);
    assert.match(result.stderr, /crewrig setup: audit/);
    assert.equal(recordOf(w, "claude")["audit"]?.version, "1.0.0");
    assert.deepEqual(claudeIds(w).sort(), ["audit@crewrig-launcher", "guard@crewrig-launcher"]);
  });
});

describe("R8: a fault refuses the changes of the run and names its file", () => {
  test("an unreadable record of the selected assistant: nothing is installed for the extensions, and the run exits 1", async () => {
    const w = await published(false);
    const record = path.join(
      w.runtime.home,
      ".crewrig",
      "org-extensions",
      "records",
      "claude.json",
    );
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.writeFileSync(record, "{ not json");
    const result = await w.setup("claude");
    assert.equal(result.code, 1, result.out);
    assert.match(result.stderr, /the record of claude .*cannot be read; it is left as it is/);
    assert.deepEqual(claudeIds(w), []);
    assert.equal(fs.readFileSync(record, "utf8"), "{ not json");
  });

  test("a faulty declaration with no lock and no record gives one line and leaves the exit status unchanged (spec 0335 R8)", async () => {
    const w = await published(false);
    fs.rmSync(path.join(w.org, "extensions", "org", "crewrig-extensions.lock.json"));
    fs.writeFileSync(path.join(w.org, "extensions", "org", "crewrig-extensions.json"), "{ broken");
    const result = await w.setup("claude");
    assert.equal(result.code, 0, result.out);
    assert.match(
      result.out,
      /crewrig setup: the organization extensions are not set up: .*crewrig-extensions\.json/,
    );
    assert.deepEqual(claudeIds(w), []);
  });
});

describe("R1, spec 0335 F2: Gemini CLI absent before the run", () => {
  test("a forced extension is not placed for an assistant that was absent before the run, and the run says so", async () => {
    const w = await published(false);
    // Presence is the Gemini home or a `gemini` program on the PATH: the world's recording stub of that program is taken away, so that the
    // home is the only thing that could make Gemini CLI present, and the home does not exist before the run.
    for (const file of fs.readdirSync(w.runtime.stubs.dir)) {
      if (file === "gemini" || file.startsWith("gemini."))
        fs.rmSync(path.join(w.runtime.stubs.dir, file));
    }
    const gemini = path.join(w.runtime.home, ".gemini");
    assert.equal(fs.existsSync(gemini), false, "the world starts with no Gemini CLI home");
    const result = await w.setup("gemini");
    assert.equal(result.code, 0, result.out);
    assert.match(
      result.out,
      /Gemini CLI is not present on this machine; no organization extension is installed or removed/,
    );
    assert.equal(fs.existsSync(path.join(gemini, "extensions", "guard")), false);
  });
});

describe("R9: unticking removes a copy, saves its hand edits and says where", () => {
  test("a hand edit of the installed copy is saved, its location printed, and the copy removed from claude alone", async () => {
    const w = await published(true);
    const copy = path.join(w.runtime.home, ".crewrig", "claude-marketplace", "audit");
    // The first file of the installed copy, whatever the build names it: an edit of any file is saved the same way (spec 0334 R9).
    const rel = (fs.readdirSync(copy, { recursive: true }) as string[]).find((entry) =>
      fs.statSync(path.join(copy, entry)).isFile(),
    );
    assert.notEqual(rel, undefined, "the installed copy holds a file");
    fs.appendFileSync(path.join(copy, rel ?? ""), "edited by hand\n");
    const result = await w.setup("claude", ["--answer", "extensions=none"]);
    assert.equal(result.code, 0, result.out);
    assert.match(
      result.out,
      /audit: 1 file\(s\) changed by hand in the claude copy were saved to /,
    );
    assert.match(result.out, /\[REMOVED\] claude: audit/);
    assert.equal(fs.existsSync(copy), false);
    assert.deepEqual(Object.keys(recordOf(w, "claude")), ["guard"]);
    assert.deepEqual(claudeIds(w), ["guard@crewrig-launcher"]);
    const saved = path.join(w.runtime.home, ".crewrig", "org-extensions", "saved");
    assert.equal(
      fs.existsSync(saved),
      true,
      "the saved files are kept under the flow's own folder",
    );
  });
});

describe("R10: what setup leaves alone, and the placements refused", () => {
  test("a copy recorded from another publication place is refused when ticked, and nothing is changed for it", async () => {
    const w = await published(true);
    const record = path.join(
      w.runtime.home,
      ".crewrig",
      "org-extensions",
      "records",
      "claude.json",
    );
    const doc = JSON.parse(fs.readFileSync(record, "utf8")) as {
      extensions: Record<string, { publication: Record<string, string> }>;
    };
    doc.extensions["audit"] = {
      ...doc.extensions["audit"],
      publication: { ...doc.extensions["audit"]?.publication, repository: "other/extensions" },
    } as never;
    fs.writeFileSync(record, JSON.stringify(doc));
    const result = await w.setup("claude", [
      "--answer",
      "extensions=audit,guard",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(result.code, 1, result.out);
    assert.match(
      result.stderr,
      /audit is recorded for github github\.com\/other\/extensions, not for github github\.com\/acme\/extensions; remove that copy first/,
    );
    assert.equal(recordOf(w, "claude")["audit"]?.version, "1.0.0");
    assert.deepEqual(claudeIds(w).sort(), ["audit@crewrig-launcher", "guard@crewrig-launcher"]);
  });

  test("a copy the lock no longer holds is left as it is, with the reason on one line", async () => {
    const w = await published(true);
    const record = path.join(
      w.runtime.home,
      ".crewrig",
      "org-extensions",
      "records",
      "claude.json",
    );
    const doc = JSON.parse(fs.readFileSync(record, "utf8")) as {
      extensions: Record<string, unknown>;
    };
    doc.extensions["retired"] = doc.extensions["audit"];
    fs.writeFileSync(record, JSON.stringify(doc));
    const result = await w.setup("claude", ["--answer", "extensions=none"]);
    assert.equal(result.code, 0, result.out);
    assert.match(
      result.out,
      /retired: the claude copy is left as it is, since the lock no longer holds it; nothing is removed or changed for it\./,
    );
    assert.equal(recordOf(w, "claude")["retired"] !== undefined, true);
    assert.equal(
      recordOf(w, "claude")["audit"],
      undefined,
      "the unticked optional extension is removed",
    );
  });
});

describe("R1, R3: the other two assistants place a forced extension", () => {
  test("Copilot CLI: the copy goes through the flow's local marketplace, and is listed enabled", async () => {
    const w = await published(false);
    const result = await w.setup("copilot");
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /\[INSTALLED\] copilot: guard 1\.0\.0/);
    const state = JSON.parse(fs.readFileSync(path.join(w.bin, "plugins-state.json"), "utf8")) as {
      copilot: { name: string; enabled: boolean }[];
    };
    assert.deepEqual(
      state.copilot.map((entry) => [entry.name, entry.enabled]),
      [["guard", true]],
    );
    assert.equal(recordOf(w, "copilot")["guard"]?.version, "1.0.0");
  });

  test("Antigravity CLI: the copy is installed into its plugins folder and recorded", async () => {
    const w = await published(false);
    const result = await w.setup("antigravity");
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /\[INSTALLED\] antigravity: guard 1\.0\.0/);
    // The folder the assistant loads the plugin from: the files of the built copy, whatever their layout in the build.
    const placed = path.join(w.runtime.home, ".gemini", "config", "plugins", "guard");
    assert.equal(fs.existsSync(placed), true, result.out);
    assert.ok(fs.readdirSync(placed).length > 0, "the plugin folder holds the built copy");
    assert.equal(recordOf(w, "antigravity")["guard"]?.version, "1.0.0");
  });
});

describe("R6: a copy that is no longer the recorded one is placed again", () => {
  test("a recorded file edited by hand: the copy is not up to date, the edit is saved and the copy placed", async () => {
    const w = await published(true);
    const copy = path.join(w.runtime.home, ".crewrig", "claude-marketplace", "audit");
    const rel = (fs.readdirSync(copy, { recursive: true }) as string[]).find((entry) =>
      fs.statSync(path.join(copy, entry)).isFile(),
    );
    assert.notEqual(rel, undefined, "the installed copy holds a file");
    fs.appendFileSync(path.join(copy, rel ?? ""), "edited by hand\n");

    const result = await w.setup("claude", ["--answer", "extension-consent.audit=yes"]);

    assert.equal(result.code, 0, `${result.out}${result.stderr}`);
    assert.equal(result.out.includes("audit: up to date"), false, result.out);
    assert.match(result.out, /changed by hand in the claude copy were saved to /);
    assert.match(result.out, /\[INSTALLED\] claude: audit 1\.0\.0/);
  });

  test("a registration disabled in the assistant: the copy is not up to date and is placed again", async () => {
    const w = await published(true);
    const file = path.join(w.bin, "plugins-state.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8")) as {
      claude: { id: string; enabled: boolean }[];
    };
    for (const entry of state.claude)
      if (entry.id === "guard@crewrig-launcher") entry.enabled = false;
    fs.writeFileSync(file, JSON.stringify(state));

    const result = await w.setup("claude", ["--answer", "extension-consent.audit=yes"]);

    assert.equal(result.code, 0, `${result.out}${result.stderr}`);
    assert.equal(result.out.includes("guard: up to date"), false, result.out);
    assert.match(result.out, /\[INSTALLED\] claude: guard 1\.0\.0/);
    assert.match(result.out, /audit: up to date at 1\.0\.0/);
  });
});

describe("R9: Copilot CLI cannot unregister a copy", () => {
  test("the run says the extension is disabled and stays listed, not that it is removed", async () => {
    const w = await published(false);
    const first = await w.setup("copilot", [
      "--answer",
      "extensions=audit",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(first.code, 0, `${first.out}${first.stderr}`);

    const result = await w.setup("copilot", ["--answer", "extensions=none"]);

    assert.equal(result.code, 0, `${result.out}${result.stderr}`);
    assert.match(
      result.out,
      /\[DISABLED\] copilot: audit \(GitHub Copilot CLI keeps it listed as disabled; its files are deleted\)/,
    );
    assert.equal(result.out.includes("[REMOVED] copilot: audit"), false, result.out);
  });
});

describe("R6: a copy that is already the locked one is left alone", () => {
  test("a second run names each up-to-date copy, asks nothing for it and installs nothing", async () => {
    const w = await published(true);
    const before = fs.readFileSync(
      path.join(w.runtime.home, ".crewrig", "org-extensions", "records", "claude.json"),
      "utf8",
    );
    const result = await w.setup("claude", [
      "--answer",
      "extensions=audit,guard",
      "--answer",
      "extension-consent.audit=yes",
    ]);
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /audit: up to date at 1\.0\.0; nothing is downloaded or changed\./);
    assert.match(result.out, /guard: up to date at 1\.0\.0; nothing is downloaded or changed\./);
    assert.equal(result.out.includes("[INSTALLED]"), false, result.out);
    assert.equal(
      result.out.includes("Install audit"),
      false,
      "no consent question for a copy that is current",
    );
    assert.equal(
      fs.readFileSync(
        path.join(w.runtime.home, ".crewrig", "org-extensions", "records", "claude.json"),
        "utf8",
      ),
      before,
    );
    assert.deepEqual(claudeIds(w).sort(), ["audit@crewrig-launcher", "guard@crewrig-launcher"]);
  });
});
