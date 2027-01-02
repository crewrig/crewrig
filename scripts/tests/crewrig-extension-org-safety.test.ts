// crewrig-extension-org-safety.test.ts — what an organization install must not lose or break (spec 0334 R8, R9, R10): hand edits,
// foreign copies, unreadable records and lists, and failures, black box over crewrig-extension-org-rig.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
  publish,
  recordFile,
  recordOf,
  runOrg,
  writesOf,
} from "./lib/crewrig-extension-org-rig.ts";
import { loadVendoredYaml } from "../lib/crewrig-cli/compile.ts";
import type { ToolRun, ToolRunner } from "../lib/crewrig-cli/author/extensions/forge-tools.ts";
import {
  cachedArtifact,
  downloadArtifact,
  makeStaging,
} from "../lib/crewrig-cli/extension/org/fetch.ts";
import { startInterrupt } from "../lib/crewrig-cli/extension/org/interrupt.ts";
import { prepareOrg } from "../lib/crewrig-cli/extension/org/prepare.ts";
import type { LockedExtension, OrgSource } from "../lib/crewrig-cli/extension/org/source.ts";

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

describe("an interrupt during a download stops the run before the next fetch (R10)", () => {
  it("fetches no further artifact once the interrupt is raised, and writes nothing", async () => {
    const rig = makeOrgRig({ clis: [] });
    const items = [artifact(rig, "audit"), artifact(rig, "guard")];
    const locked: LockedExtension[] = items.map((item) => ({
      name: item.name,
      version: item.version,
      tag: `${item.name}-v${item.version}`,
      asset: `${item.name}-${item.version}.tgz`,
      sha256: item.sha256,
    }));
    const staging = fs.mkdtempSync(path.join(rig.root, "staging-"));
    const target = {
      forge: "gitea" as const,
      host: "git.example.com",
      repository: "acme/extensions",
    };
    const releases = locked.map((entry) => ({
      tag_name: entry.tag,
      assets: [{ name: entry.asset, browser_download_url: "https://git.example.com/a" }],
    }));
    const downloads: string[] = [];
    const run: ToolRunner = (tool, args): ToolRun => {
      const ok = (stdout = ""): ToolRun => ({ missing: false, status: 0, stdout, stderr: "" });
      if (tool === "gt" && args[0] === "--version")
        return ok("gt version 2.3.0 (gitea.com/gitea/cli)\n");
      if (tool === "gt" && args[0] === "auth") {
        return ok(
          JSON.stringify([{ host: "https://git.example.com", credential_available: true }]),
        );
      }
      if (tool === "gt" && args[0] === "api") return ok(JSON.stringify([releases]));
      if (tool === "gt" && args[0] === "release") {
        downloads.push(args[3] ?? "");
        // Ctrl-C while the first asset is fetched; the fetch itself still completes.
        process.emit("SIGINT");
        for (const item of items) {
          fs.writeFileSync(path.join(staging, `${item.name}-${item.version}.tgz`), item.bytes);
        }
        return ok();
      }
      return ok("[]");
    };
    const source: OrgSource = {
      dir: rig.org,
      place: target,
      declared: undefined,
      locked,
      local: [],
      lockPresent: true,
    };
    const interrupt = startInterrupt();
    try {
      const prepared = await prepareOrg({
        source,
        selected: locked,
        clis: [],
        home: rig.home,
        env: {},
        platform: process.platform,
        io: { out: () => undefined, err: () => undefined, errRaw: () => undefined },
        yaml: await loadVendoredYaml(rig.archive),
        versionRoot: rig.archive,
        staging,
        run,
        stopped: () => interrupt.raised(),
      });
      assert.equal(prepared.ok, false);
      assert.match(prepared.ok ? "" : prepared.message, /interrupted/);
      assert.deepEqual(downloads, [`${locked[0]?.asset ?? ""}`]);
    } finally {
      interrupt.stop();
    }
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
