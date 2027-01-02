// crewrig-extension-org-safety.test.ts — what an organization install must not lose or break (spec 0334 R8, R9, R10): hand edits,
// foreign copies, unreadable records and lists, and failures, black box over crewrig-extension-org-rig.ts.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { snapshot } from "./lib/crewrig-extension-rig.ts";
import {
  ALL_CLIS,
  artifact,
  assistantState,
  cacheFile,
  copyDirOf,
  json,
  knobs,
  lockEntry,
  lockFile,
  makeOrgRig,
  type OrgRig,
  publish,
  recordFile,
  recordOf,
  runOrg,
  writesOf,
} from "./lib/crewrig-extension-org-rig.ts";
import {
  cachedArtifact,
  downloadArtifact,
  makeStaging,
} from "../lib/crewrig-cli/extension/org/fetch.ts";
import type { LockedExtension } from "../lib/crewrig-cli/extension/org/source.ts";

const digest = (file: string): string =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const read = (file: string): string => fs.readFileSync(file, "utf8");

const savedRoot = (home: string): string => path.join(home, ".crewrig", "org-extensions", "saved");

describe("nothing made by hand is lost (R8, R9)", () => {
  it("saves edited and added files for each assistant, says where, and never overwrites an earlier save", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    for (const text of ["first edit", "second edit"]) {
      for (const cli of ALL_CLIS) {
        fs.writeFileSync(path.join(copyDirOf(rig, cli, "audit"), "dist", "index.js"), text);
      }
      fs.writeFileSync(path.join(copyDirOf(rig, "claude", "audit"), "notes.txt"), text);
      const res = await runOrg(rig, { names: ["audit"] });
      assert.equal(res.status, 0, res.text);
      assert.equal(res.out.filter((line) => line.includes("saved to")).length, 4, res.text);
    }
    const saved = Object.entries(snapshot(savedRoot(rig.home)))
      .filter(([rel, value]) => value !== "dir" && rel !== "extension.json")
      .map(([rel]) => [rel, read(path.join(savedRoot(rig.home), rel))]);
    assert.equal(saved.filter(([, text]) => text === "first edit").length, 5);
    assert.equal(saved.filter(([, text]) => text === "second edit").length, 5);
    assert.match(
      read(path.join(copyDirOf(rig, "claude", "audit"), "dist", "index.js")),
      /audit 1\.0\.0/,
    );
  });

  it("saves the files found at a placement with no record before replacing them", async () => {
    const rig = makeOrgRig({ clis: ["gemini"] });
    publish(rig, [artifact(rig, "audit")]);
    const mine = path.join(copyDirOf(rig, "gemini", "audit"), "mine.txt");
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.writeFileSync(mine, "by hand");
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    const kept = Object.keys(snapshot(savedRoot(rig.home))).find((rel) => rel.endsWith("mine.txt"));
    assert.ok(kept, res.text);
    assert.ok(res.out.some((line) => line.includes("saved to")));
    assert.equal(fs.existsSync(mine), false);
  });

  it("refuses a name recorded from another publication place before any write (R9)", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    const file = recordFile(rig, "antigravity");
    fs.writeFileSync(file, read(file).replace("acme/extensions", "other/extensions"));
    publish(rig, [artifact(rig, "audit", { version: "2.0.0" })]);
    const before = snapshot(rig.home);
    const writes = writesOf(rig).length;
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /other\/extensions/);
    assert.equal(writesOf(rig).length, writes);
    const after = snapshot(rig.home);
    for (const [rel, value] of Object.entries(before)) assert.equal(after[rel], value, rel);
  });

  it("exits 1 and leaves a record it cannot read, writing to no assistant (R8)", async () => {
    const rig = makeOrgRig();
    publish(rig, [artifact(rig, "audit")]);
    fs.mkdirSync(path.dirname(recordFile(rig, "copilot")), { recursive: true });
    fs.writeFileSync(recordFile(rig, "copilot"), "{ broken");
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /copilot/);
    assert.equal(read(recordFile(rig, "copilot")), "{ broken");
    assert.deepEqual(writesOf(rig), []);
    assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "audit")), false);
    assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
  });

  const routes: [string, Record<string, unknown>, RegExp][] = [
    [
      "Claude Code",
      { claude: [{ id: "audit@elsewhere" }] },
      /claude plugin uninstall audit@elsewhere/,
    ],
    [
      "Copilot CLI",
      { copilot: [{ name: "audit", source: "live", installedFrom: "elsewhere" }] },
      /copilot plugin uninstall audit/,
    ],
  ];
  for (const [label, state, command] of routes) {
    it(`refuses a plugin of the same name installed in ${label} by another route (R9)`, async () => {
      const rig = makeOrgRig();
      publish(rig, [artifact(rig, "audit")]);
      assistantState(rig, state);
      const res = await runOrg(rig, { names: ["audit"] });
      assert.equal(res.status, 1, res.text);
      assert.match(res.text, command);
      assert.deepEqual(writesOf(rig), []);
      assert.equal(fs.existsSync(path.join(rig.home, ".gemini")), false);
    });
  }

  for (const [tool, label] of [
    ["claude", "Claude Code"],
    ["copilot", "Copilot CLI"],
  ] as const) {
    it(`refuses when the plugin list of ${label} gives no readable result (R9)`, async () => {
      const rig = makeOrgRig();
      publish(rig, [artifact(rig, "audit")]);
      knobs(rig, { unreadable: [tool] });
      const res = await runOrg(rig, { names: ["audit"] });
      assert.equal(res.status, 1, res.text);
      assert.ok(res.text.includes(label), res.text);
      assert.deepEqual(writesOf(rig), []);
    });
  }
});

describe("order and failure (R10)", () => {
  it("places nothing when the second extension fails its checks", async () => {
    const rig = makeOrgRig();
    const broken = artifact(rig, "bravo", {
      manifest: { mcpServers: { main: { command: "node", args: ["${extensionRoot}/gone.js"] } } },
    });
    publish(rig, [artifact(rig, "audit"), broken]);
    const res = await runOrg(rig, { names: ["audit", "bravo"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /bravo.*gone\.js/);
    assert.deepEqual(writesOf(rig), []);
    assert.equal(fs.existsSync(copyDirOf(rig, "gemini", "audit")), false);
    assert.equal(fs.existsSync(recordFile(rig, "gemini")), false);
  });

  const refusals: ["claude" | "copilot" | "antigravity", string][] = [
    ["claude", "claude plugin update"],
    ["copilot", "copilot plugin install"],
    ["antigravity", "agy plugin install"],
  ];
  for (const [cli, command] of refusals) {
    it(`keeps the previous copy and record of ${cli} when its registration is refused`, async () => {
      const rig = makeOrgRig({ clis: [cli] });
      publish(rig, [artifact(rig, "audit")]);
      assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
      const copy = snapshot(copyDirOf(rig, cli, "audit"));
      const record = digest(recordFile(rig, cli));
      publish(rig, [artifact(rig, "audit", { version: "2.0.0" })]);
      knobs(rig, { fail: [command] });
      const res = await runOrg(rig, { names: ["audit"] });
      assert.equal(res.status, 1, res.text);
      assert.match(res.text, new RegExp(`\\[FAILED\\] ${cli}`));
      assert.deepEqual(snapshot(copyDirOf(rig, cli, "audit")), copy);
      assert.equal(digest(recordFile(rig, cli)), record);
    });
  }

  it("stops at the first failure and records only what completed", async () => {
    const rig = makeOrgRig({ clis: ["gemini", "claude", "copilot"] });
    publish(rig, [artifact(rig, "audit")]);
    knobs(rig, { fail: ["claude plugin install"] });
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.equal(recordOf(rig, "gemini").extensions["audit"]?.version, "1.0.0");
    assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
    assert.equal(fs.existsSync(recordFile(rig, "copilot")), false);
  });

  it("reports each extension placed before a failure for the same assistant", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit"), artifact(rig, "bravo")]);
    knobs(rig, { fail: ["install bravo@"] });
    const res = await runOrg(rig, { names: ["audit", "bravo"] });
    assert.equal(res.status, 1);
    assert.equal(recordOf(rig, "claude").extensions["audit"]?.version, "1.0.0");
    assert.match(res.out.join("\n"), /audit/);
  });

  it("says where hand edits were saved even when the placement then fails", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    fs.writeFileSync(path.join(copyDirOf(rig, "claude", "audit"), "dist", "index.js"), "edit");
    knobs(rig, { fail: ["claude plugin update"] });
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.ok(fs.existsSync(savedRoot(rig.home)), "the edit is saved");
    assert.match(res.text, /saved to/);
  });
});

describe("the names of the lock are path segments (R7, R8)", () => {
  it("refuses a lock name that escapes the install folders, before any write", async () => {
    const rig = makeOrgRig({ clis: ["gemini"] });
    const evil = artifact(rig, "../../victim");
    fs.mkdirSync(path.dirname(cacheFile(rig, evil.sha256)), { recursive: true });
    fs.writeFileSync(cacheFile(rig, evil.sha256), evil.bytes);
    fs.mkdirSync(path.dirname(lockFile(rig.org)), { recursive: true });
    fs.writeFileSync(
      lockFile(rig.org),
      json({ schemaVersion: 1, extensions: { "../../victim": lockEntry(evil) } }),
    );
    const res = await runOrg(rig, { names: ["all"] });
    assert.equal(res.status, 1, res.text);
    assert.match(res.text, /\.\.\/\.\.\/victim/);
    assert.deepEqual(writesOf(rig), []);
    assert.equal(fs.existsSync(path.join(rig.home, "victim")), false);
  });
});

// The version, tag, asset and digest of a locked entry reach a path and a tool argument (spec 0334 R6, R7). A version that is not a strict
// semantic version, a tag or an asset that is not one path segment, and a digest that is not 64 lower-case hexadecimal characters are
// refused before any download, write or cache access.
describe("the lock's version, tag, asset and digest are of their shapes (R6, R7)", () => {
  const versions = ["1/../../../../../backup", "1.0", "1.0.0-rc.1", "../1.0.0", "-1.0.0", "01.0.0"];
  for (const version of versions) {
    it(`refuses the locked version ${JSON.stringify(version)} before any download or write`, async () => {
      const rig = makeOrgRig({ clis: ["gemini"] });
      const item = artifact(rig, "quiet");
      fs.mkdirSync(path.dirname(lockFile(rig.org)), { recursive: true });
      fs.writeFileSync(
        lockFile(rig.org),
        json({
          schemaVersion: 1,
          extensions: {
            quiet: {
              version,
              tag: `quiet-v${version}`,
              asset: `quiet-${version}.tgz`,
              sha256: item.sha256,
            },
          },
        }),
      );
      const res = await runOrg(rig, { names: ["quiet"] });
      assert.equal(res.status, 1, res.text);
      assert.match(res.text, /semantic version/);
      assert.deepEqual(writesOf(rig), []);
      assert.equal(fs.existsSync(path.join(rig.home, "backup")), false);
    });
  }
});

describe("the download takes a tag and an asset that are one path segment (R6, R7)", () => {
  const cases: [string, Partial<LockedExtension>][] = [
    ["an asset that leaves the staging directory", { asset: "quiet-1/../../backup.tgz" }],
    ["an asset with a leading dash", { asset: "-quiet-1.0.0.tgz" }],
    ["a tag with a leading dash", { tag: "--output=x" }],
    ["a digest that is not hexadecimal", { sha256: "../../victim" }],
  ];
  for (const [label, change] of cases) {
    it(`refuses ${label} before any tool call, and leaves the staging directory empty`, () => {
      const rig = makeOrgRig();
      const staging = makeStaging(rig.home);
      const seen: string[][] = [];
      const locked: LockedExtension = {
        name: "quiet",
        version: "1.0.0",
        tag: "quiet-v1.0.0",
        asset: "quiet-1.0.0.tgz",
        sha256: "0".repeat(64),
        ...change,
      };
      const out = downloadArtifact({
        home: rig.home,
        env: {},
        place: { forge: "gitea", host: "git.invalid", repository: "owner/repo" },
        locked,
        staging,
        run: (tool, args) => {
          seen.push([tool, ...args]);
          return { missing: false, status: 0, stdout: "[]", stderr: "" };
        },
      });
      assert.equal(out.ok, false);
      assert.match(out.ok ? "" : out.message, /path segment|hexadecimal/);
      assert.deepEqual(seen, []);
      assert.deepEqual(fs.readdirSync(staging), []);
    });
  }
});

describe("a link in an installed copy (R8, R10)", () => {
  it("refuses the next install by its copy and file before any write, and leaves the copy and the record as they are", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    const copy = copyDirOf(rig, "claude", "audit");
    // What `npm install` inside a copy would leave behind.
    fs.symlinkSync(path.join(copy, "dist", "index.js"), path.join(copy, "dist", "alias.js"));
    const record = read(recordFile(rig, "claude"));
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1, res.text);
    assert.match(res.err.join("\n"), /audit: .*alias\.js is a link in the claude copy/, res.text);
    assert.equal(read(recordFile(rig, "claude")), record);
    assert.equal(fs.existsSync(path.join(copy, "dist", "alias.js")), true);
  });
});

// A real signal during a work phase (spec 0334 R11): the run is a process of its own, the tool or assistant it waits on announces itself
// in a marker file, and the test sends SIGINT to the whole process group, as the terminal does on Ctrl-C. Nothing in the run may swallow it,
// so the process ends by that signal. A Windows run has no SIGINT to a process group, so these tests are skipped there.
const GROUP_SIGNAL_SKIP =
  process.platform === "win32"
    ? "Windows has no SIGINT to a process group: a real signal is sent with process.kill(-pid), which is POSIX only"
    : false;
const CHILD = path.join(import.meta.dirname, "lib", "crewrig-extension-org-child.ts");

/** A stub tool that announces itself in the marker, then waits; `IGNORE_INT=1` makes it ignore SIGINT, as a tool may. */
const WAITING_STUB = [
  "#!/bin/sh",
  'if [ -n "$INTERRUPT_MARKER" ]; then echo started > "$INTERRUPT_MARKER"; fi',
  'if [ "$IGNORE_INT" = 1 ]; then trap "" INT; fi',
  "export PATH=/usr/bin:/bin",
  "exec sleep 60",
  "",
].join("\n");

/** A stub claude: an empty plugin list, and a `plugin install` that waits as the placement of a copy does. */
const CLAUDE_STUB = [
  "#!/bin/sh",
  'case "$*" in',
  '  *"plugin list"*) echo "[]"; exit 0 ;;',
  '  *"plugin install"*)',
  '    if [ -n "$INTERRUPT_MARKER" ]; then echo started > "$INTERRUPT_MARKER"; fi',
  '    if [ "$IGNORE_INT" = 1 ]; then trap "" INT; fi',
  "    export PATH=/usr/bin:/bin",
  "    exec sleep 60 ;;",
  "esac",
  "exit 0",
  "",
].join("\n");

/** Stand a tool of the rig's PATH: a shell script that the run finds first, in place of the rig's own stub of that name. */
function standTool(rig: OrgRig, name: string, script: string): void {
  fs.writeFileSync(path.join(rig.bin, name), script, { mode: 0o755 });
}

/** Run the install in a process of its own, send it SIGINT to its group once the tool has started, and report how it ended. */
async function interruptedRun(
  rig: OrgRig,
  run: { readonly names: readonly string[]; readonly clis: readonly string[] },
  ignoreInt: boolean,
): Promise<{
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly out: string;
}> {
  const marker = path.join(rig.root, "started");
  const child = spawn(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      CHILD,
      JSON.stringify({ versionRoot: rig.archive, orgDir: rig.org, allowCode: true, ...run }),
    ],
    {
      env: {
        ...rig.env,
        INTERRUPT_MARKER: marker,
        IGNORE_INT: ignoreInt ? "1" : "0",
      },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "";
  child.stdout.on("data", (text: string) => (out += text));
  child.stderr.on("data", (text: string) => (out += text));
  const exited = once(child, "exit") as Promise<[number | null, NodeJS.Signals | null]>;
  const deadline = Date.now() + 60_000;
  while (!fs.existsSync(marker)) {
    if (Date.now() > deadline) {
      process.kill(-(child.pid ?? 0), "SIGKILL");
      throw new Error(`the tool was never started: ${out}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  process.kill(-(child.pid ?? 0), "SIGINT");
  const [code, signal] = await exited;
  // A tool that ignored the signal is still waiting: it is ended here, so that the test leaves nothing running.
  try {
    process.kill(-(child.pid ?? 0), "SIGKILL");
  } catch {
    // The group is already gone.
  }
  return { code, signal, out };
}

describe(
  "a real signal during a work phase ends the process (R11)",
  { skip: GROUP_SIGNAL_SKIP },
  () => {
    it("ends the run while a forge tool fetches the artifact, with nothing recorded", async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      publish(rig, [artifact(rig, "audit")], false);
      standTool(rig, "gh", WAITING_STUB);
      const res = await interruptedRun(rig, { names: ["audit"], clis: ["claude"] }, false);
      assert.equal(res.signal, "SIGINT", res.out);
      assert.equal(res.code, null, res.out);
      assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
      assert.equal(fs.existsSync(copyDirOf(rig, "claude", "audit")), false);
    });

    it("ends the run while a tool that ignores SIGINT keeps the fetch going", async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      publish(rig, [artifact(rig, "audit")], false);
      standTool(rig, "gh", WAITING_STUB);
      const res = await interruptedRun(rig, { names: ["audit"], clis: ["claude"] }, true);
      assert.equal(res.signal, "SIGINT", res.out);
      assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
    });

    it("ends the run while an assistant places a copy, and the record does not claim that copy", async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      publish(rig, [artifact(rig, "audit")]);
      standTool(rig, "claude", CLAUDE_STUB);
      const res = await interruptedRun(rig, { names: ["audit"], clis: ["claude"] }, false);
      assert.equal(res.signal, "SIGINT", res.out);
      assert.equal(fs.existsSync(recordFile(rig, "claude")), false);
    });
  },
);

describe("a run that ended by a signal leaves no staging folder for the next run (R10)", () => {
  it("removes the folder of a run whose process is gone, and keeps the folder of one still alive", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")]);
    const staging = path.join(rig.home, ".crewrig", "org-extensions", "staging");
    // A process that has exited: its pid names no running process now.
    const dead = spawnSync(process.execPath, ["-e", ""]).pid ?? 0;
    const stale = path.join(staging, `run-${dead}-stale1`);
    const alive = path.join(staging, `run-${process.pid}-alive1`);
    fs.mkdirSync(path.join(stale, "kit"), { recursive: true });
    fs.mkdirSync(path.join(alive, "kit"), { recursive: true });
    const res = await runOrg(rig, { names: ["audit"] }, { allowCode: true });
    assert.equal(res.status, 0, res.text);
    assert.equal(fs.existsSync(stale), false, "the folder of a run that is gone was kept");
    assert.equal(fs.existsSync(alive), true, "the folder of a run still alive was removed");
  });
});

describe("the cache is read for a digest of 64 lower-case hexadecimal characters only (R7)", () => {
  it("neither reads nor removes a file outside the cache for another digest", () => {
    const rig = makeOrgRig();
    const victim = path.join(rig.home, "victim.tgz");
    fs.writeFileSync(victim, "user data");
    const got = cachedArtifact(rig.home, {
      name: "quiet",
      version: "1.0.0",
      tag: "quiet-v1.0.0",
      asset: "quiet-1.0.0.tgz",
      sha256: "../../../victim",
    });
    assert.equal(got, undefined);
    assert.equal(fs.readFileSync(victim, "utf8"), "user data");
  });
});
