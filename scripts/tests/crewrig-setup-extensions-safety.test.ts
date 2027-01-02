// crewrig-setup-extensions-safety.test.ts — what `setup` and `update` of spec 0335 must never do to an installed organization copy, through
// the real launcher: nothing is removed by an unattended run, a withdrawn lock, a piped blank consent or a Ctrl-C (R3, R5, R9, R10);
// a removal and a placement in one run keep each other's record entries; a name a core or library extension holds is refused (spec 0334
// R4); and `update` names the other assistants that are behind, but nothing after a Ctrl-C (R11). The world is setup-extension-rig.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { REPO } from "./lib/build-fixture-tree.ts";
import { artifact, ghServing, publish, type Artifact } from "./lib/crewrig-extension-org-rig.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { answerArgs } from "./lib/org-rig.ts";
import { drivePty } from "./lib/pty-drive.ts";
import { extensionWorld, type ExtensionWorld } from "./lib/setup-extension-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const POSIX_ONLY =
  process.platform === "win32" ? "Windows has no pseudo-terminal in these tests" : false;

const spec = (name: string) => ({ name, files: { [`hooks/${name}.js`]: "0;\n" } });
const yes = (...names: string[]): string[] =>
  names.flatMap((name) => ["--answer", `extension-consent.${name}=yes`]);

function claudeIds(w: ExtensionWorld): string[] {
  const file = path.join(w.bin, "plugins-state.json");
  if (!fs.existsSync(file)) return [];
  const state = JSON.parse(fs.readFileSync(file, "utf8")) as { claude: { id: string }[] };
  return state.claude.map((entry) => entry.id.split("@")[0] ?? "").sort();
}

function versions(w: ExtensionWorld, cli = "claude"): Record<string, string> {
  const file = path.join(w.runtime.home, ".crewrig", "org-extensions", "records", `${cli}.json`);
  if (!fs.existsSync(file)) return {};
  const doc = JSON.parse(fs.readFileSync(file, "utf8")) as {
    extensions: Record<string, { version: string }>;
  };
  return Object.fromEntries(
    Object.entries(doc.extensions).map(([name, copy]) => [name, copy.version]),
  );
}

const copyDir = (w: ExtensionWorld, name: string): string =>
  path.join(w.runtime.home, ".crewrig", "claude-marketplace", name);

/** Publish `items` instead of what the world published: new lock, new releases behind the same `gh` stand-in. */
function republish(w: ExtensionWorld, items: readonly Artifact[]): void {
  fs.rmSync(path.join(w.bin, process.platform === "win32" ? "gh.exe" : "gh"));
  ghServing(w.orgRig, items);
  publish(w.orgRig, items, false);
}

const newer = (w: ExtensionWorld, name: string): Artifact =>
  artifact(w.orgRig, name, { version: "1.1.0", files: { [`hooks/${name}.js`]: "1;\n" } });

/** A world of `names`, `guard` forced, with `installed` placed for claude. */
async function worldWith(
  names: readonly string[],
  installed: readonly string[],
): Promise<ExtensionWorld> {
  const w = await extensionWorld(rigs, servers, names.map(spec), { forced: ["guard"] });
  if (installed.length > 0) {
    const first = await w.setup("claude", [
      "--answer",
      `extensions=${installed.join(",")}`,
      ...yes(...installed),
    ]);
    assert.equal(first.code, 0, first.out);
  }
  return w;
}

function ptyEnv(w: ExtensionWorld): Record<string, string> {
  return Object.fromEntries(
    Object.entries(w.runtime.rig.env(w.env())).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  );
}

describe("unattended runs remove nothing and imply no consent", () => {
  test("no answer: a newer optional copy stays, its declarations and the answer are printed, forced goes on, exit 1", async () => {
    const w = await worldWith(["audit", "guard"], ["audit"]);
    republish(w, [newer(w, "audit"), newer(w, "guard")]);

    const result = await w.setup("claude");

    assert.equal(result.code, 1, result.out);
    assert.deepEqual(versions(w), { audit: "1.0.0", guard: "1.1.0" });
    assert.deepEqual(claudeIds(w), ["audit", "guard"]);
    assert.match(result.out, /--answer extension-consent\.audit=yes/);
    assert.match(result.out, /audit[^\n]*1\.1\.0/);
    assert.equal(result.out.includes("[REMOVED]"), false, result.out);
  });

  // Only the checklist keeps a default on a pipe (spec 0335 R2); a consent question never does (spec 0256 R15).
  test("a piped blank line at the consent question never consents: usage error, nothing is installed", async () => {
    const w = await worldWith(["audit", "guard"], []);

    const result = await w.setup("claude", [], { stdin: "audit\n\n" });

    assert.equal(result.code, 2, result.out);
    assert.match(result.stderr, /invalid answer for 'extension-consent\.audit'/);
    assert.deepEqual(claudeIds(w), []);
  });

  test("a lock that is gone removes nothing and names each copy left alone", async () => {
    const w = await worldWith(["audit", "guard"], ["audit"]);
    fs.rmSync(path.join(w.org, "extensions", "org", "crewrig-extensions.lock.json"));

    const result = await w.setup("claude", ["--answer", "extensions=none"]);

    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /audit: the claude copy is left as it is/);
    assert.match(result.out, /guard: the claude copy is left as it is/);
    assert.deepEqual(claudeIds(w), ["audit", "guard"]);
    assert.equal(fs.existsSync(copyDir(w, "audit")), true);
  });
});

describe("R9: a removal needs no release", () => {
  test("unticking works when the forge serves nothing and no artifact is cached", async () => {
    const w = await worldWith(["audit", "guard"], ["audit"]);
    fs.rmSync(path.join(w.bin, process.platform === "win32" ? "gh.exe" : "gh"));
    ghServing(w.orgRig, []);
    fs.rmSync(path.join(w.runtime.home, ".crewrig", "org-extensions", "cache"), {
      recursive: true,
      force: true,
    });

    const result = await w.setup("claude", ["--answer", "extensions=none"]);

    assert.equal(result.code, 0, result.out);
    assert.deepEqual(versions(w), { guard: "1.0.0" });
  });
});

describe("one run that removes one copy and places others", () => {
  test("the record holds every copy that stays or arrives, and not the removed one", async () => {
    const w = await worldWith(["audit", "guard", "lint"], ["audit"]);

    const result = await w.setup("claude", ["--answer", "extensions=lint", ...yes("lint")]);

    assert.equal(result.code, 0, result.out);
    assert.deepEqual(versions(w), { guard: "1.0.0", lint: "1.0.0" });
    assert.deepEqual(claudeIds(w), ["guard", "lint"]);
  });
});

describe("spec 0334 R4: a name that core or library also holds", () => {
  test("ticking it is refused for that extension alone, and the others are placed", async () => {
    const [held] = fs
      .readdirSync(path.join(REPO, "extensions", "core"))
      .concat(fs.readdirSync(path.join(REPO, "extensions", "library")))
      .filter((name) => !name.startsWith("."));
    assert.ok(held, "this version ships a core or library extension");
    const w = await worldWith([held, "guard"], []);

    const result = await w.setup("claude", ["--answer", `extensions=${held}`, ...yes(held)]);

    assert.equal(result.code, 1, result.out);
    assert.match(result.stderr, /the clash is refused/);
    assert.deepEqual(claudeIds(w), ["guard"]);
    assert.deepEqual(versions(w), { guard: "1.0.0" });
  });
});

describe("R5: Ctrl-C at a consent question, with an untick pending", { skip: POSIX_ONLY }, () => {
  test("the unticked copy is not removed and nothing is installed", async () => {
    const w = await worldWith(["audit", "guard", "lint"], ["audit"]);

    const result = await drivePty({
      argv: [
        process.execPath,
        path.join(w.org, "crewrig"),
        "setup",
        "--cli",
        "claude",
        ...answerArgs({}),
      ],
      cwd: w.org,
      env: ptyEnv(w),
      answers: [],
      steps: [
        { after: "Keep ticked:", keys: "lint\n" },
        { after: "Install lint 1.0.0 for Claude Code?", keys: "\u0003" },
      ],
      timeoutMs: 120_000,
    });

    const text = result.transcript.toString("utf8");
    assert.ok(result.signal === "SIGINT" || result.status === 130, text);
    assert.equal(text.includes("[REMOVED]"), false, text);
    assert.deepEqual(claudeIds(w), ["audit", "guard"]);
    assert.deepEqual(versions(w), { audit: "1.0.0", guard: "1.0.0" });
    assert.equal(fs.existsSync(copyDir(w, "audit")), true);
  });
});

/** `guard` installed for claude and copilot, then published at 1.1.0. */
async function behindWorld(): Promise<ExtensionWorld> {
  const w = await worldWith(["audit", "guard"], []);
  for (const cli of ["claude", "copilot"]) {
    const run = await w.setup(cli, ["--answer", "extensions=audit", ...yes("audit")]);
    assert.equal(run.code, 0, run.out);
  }
  republish(w, [newer(w, "audit"), newer(w, "guard")]);
  return w;
}

const BEHIND =
  /audit is at 1\.0\.0 for copilot, and the lock names 1\.1\.0; update it with: node crewrig update --cli copilot/;

describe("R11: `node crewrig update` end to end", () => {
  test("passes the answers on, updates the selected assistant and names the other, exit 0", async () => {
    const w = await behindWorld();

    const result = await w.run([
      "update",
      "--cli",
      "claude",
      ...answerArgs({}),
      "--answer",
      "extensions=audit",
      ...yes("audit"),
    ]);

    assert.equal(result.code, 0, result.out);
    assert.deepEqual(versions(w), { audit: "1.1.0", guard: "1.1.0" });
    assert.deepEqual(versions(w, "copilot"), { audit: "1.0.0", guard: "1.0.0" });
    assert.match(result.out, BEHIND);
  });

  test("a setup that fails still names the assistant behind, exit 1", async () => {
    const w = await behindWorld();

    const result = await w.run(["update", "--cli", "claude", ...answerArgs({})]);

    assert.equal(result.code, 1, result.out);
    assert.match(result.out, BEHIND);
  });

  test("Ctrl-C stops update itself and no line follows it", { skip: POSIX_ONLY }, async () => {
    const w = await behindWorld();

    const result = await drivePty({
      argv: [
        process.execPath,
        path.join(w.org, "crewrig"),
        "update",
        "--cli",
        "claude",
        ...answerArgs({}),
      ],
      cwd: w.org,
      env: ptyEnv(w),
      answers: [],
      steps: [
        { after: "Keep ticked:", keys: "\n" },
        { after: "Install audit 1.1.0 for Claude Code?", keys: "\u0003" },
      ],
      timeoutMs: 120_000,
    });

    const text = result.transcript.toString("utf8");
    assert.ok(result.signal === "SIGINT" || result.status === 130, text);
    assert.equal(text.includes("update it with"), false, text);
    assert.deepEqual(versions(w), { audit: "1.0.0", guard: "1.0.0" });
  });
});
