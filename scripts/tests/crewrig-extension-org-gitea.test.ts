// crewrig-extension-org-gitea.test.ts — the two Gitea tools (spec 0334 R12, and the download of R6 and R7 over them). The tools
// are an in-process runner: each call is an argument vector and an environment, and no program is started.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { forgeClient, type ToolRun } from "../lib/crewrig-cli/author/extensions/forge-tools.ts";
import { loadVendoredYaml } from "../lib/crewrig-cli/compile.ts";
import { downloadArtifact } from "../lib/crewrig-cli/extension/org/fetch.ts";
import { prepareOrg } from "../lib/crewrig-cli/extension/org/prepare.ts";
import type { LockedExtension, OrgSource } from "../lib/crewrig-cli/extension/org/source.ts";
import { artifact, cacheFile, lockEntry, makeOrgRig } from "./lib/crewrig-extension-org-rig.ts";

const TARGET = { forge: "gitea" as const, host: "git.example.com", repository: "acme/extensions" };
const VERSION = "gt version 2.3.0 (built from gitea.com/gitea/cli)\n";

const ok = (stdout = "", stderr = ""): ToolRun => ({ missing: false, status: 0, stdout, stderr });
const no = (status = 1, stderr = "HTTP 404"): ToolRun => ({
  missing: false,
  status,
  stdout: "",
  stderr,
});
const missing: ToolRun = { missing: true, status: null, stdout: "", stderr: "" };

interface Call {
  readonly tool: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

interface Stand {
  readonly version?: ToolRun;
  readonly logins?: string[];
  readonly tea?: boolean;
  /** The answer of any other gt or tea call. */
  readonly answer?: (call: Call) => ToolRun;
}

function stand(spec: Stand = {}) {
  const calls: Call[] = [];
  const run = (tool: string, args: readonly string[], env: NodeJS.ProcessEnv): ToolRun => {
    const call = { tool, args, env };
    calls.push(call);
    if (tool === "gt") {
      if (args[0] === "--version") return spec.version ?? ok(VERSION);
      if (args[0] === "auth") {
        const hosts = spec.logins ?? ["git.example.com"];
        return ok(
          JSON.stringify(
            hosts.map((host) => ({ host: `https://${host}`, credential_available: true })),
          ),
        );
      }
    }
    if (tool === "tea") {
      if (spec.tea === false) return missing;
      if (args[0] === "logins") {
        return ok(JSON.stringify([{ name: "work", url: "https://git.example.com" }]));
      }
    }
    return spec.answer?.(call) ?? ok("[]", "HTTP/2.0 200 \n");
  };
  const of = (tool: string): string[] =>
    calls.filter((call) => call.tool === tool).map((call) => call.args.join(" "));
  return { calls, of, run };
}

const client = (run: ReturnType<typeof stand>["run"], env: NodeJS.ProcessEnv = {}) =>
  forgeClient({ target: TARGET, run, env });

describe("the choice of the Gitea tool (R12)", () => {
  it("takes gt when it is the Gitea tool with a login, once for the run, writes included", () => {
    const tools = stand();
    const forge = client(tools.run);
    assert.ok(forge.listReleases().ok);
    assert.ok(forge.createRelease("audit-v1.0.0", "audit.tgz").ok);
    assert.ok(forge.attachAsset("audit-v1.0.0", "audit.tgz").ok);
    assert.equal(tools.of("gt").filter((args) => args === "--version").length, 1);
    assert.deepEqual(tools.of("tea"), []);
  });

  const unfit: [string, Stand][] = [
    ["is another program named gt", { version: ok("gt 1.0 — graphite\n") }],
    ["is older than 2.3.0", { version: ok("gt version 2.2.9 (gitea.com/gitea/cli)\n") }],
    ["has no login for the host", { logins: ["other.example.com"] }],
    ["is absent", { version: missing }],
  ];
  for (const [label, spec] of unfit) {
    it(`uses tea when gt ${label}`, () => {
      const tools = stand(spec);
      assert.ok(client(tools.run).listReleases().ok);
      assert.ok(tools.of("tea").length > 1);
      if (spec.logins === undefined) assert.deepEqual(tools.of("gt"), ["--version"]);
      else assert.equal(tools.of("gt").length, 2);
    });
  }

  it("names both tools and what each lacks when neither serves", () => {
    const tools = stand({ version: ok("gt 1.0\n"), tea: false });
    const result = client(tools.run).listReleases();
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /gt:.*tea:/);
    assert.deepEqual(tools.of("gt"), ["--version"]);
  });

  // gt 2.3.0 refuses --latest on a Gitea older than 1.29 before it writes, so the same call runs without the flag; a server that takes the
  // flag is asked once, with it, and never without (spec 0333 R3, spec 0334 R12).
  it("runs a release call without the latest flag only after gt refuses the flag, before any write", () => {
    const refusal = no(
      2,
      "Error: --latest requires Gitea 29 or newer; git.example.com runs Gitea 1.24.0\n",
    );
    const tools = stand({
      answer: (call) => (call.args.includes("--latest=false") ? refusal : ok("[]")),
    });
    const forge = client(tools.run);
    assert.ok(forge.createRelease("audit-v1.0.0", "audit.tgz").ok);
    assert.ok(forge.completeRelease("audit-v1.0.0").ok);
    assert.deepEqual(
      tools
        .of("gt")
        .filter((args) => args.includes("--latest=false"))
        .map((args) => args.split(" ")[1]),
      ["create", "edit"],
    );
    const accepted = tools.calls
      .filter(
        (call) =>
          call.tool === "gt" && call.args[0] === "release" && !call.args.includes("--latest=false"),
      )
      .map((call) => call.args[1]);
    assert.deepEqual(accepted, ["create", "edit"]);
  });

  it("asks a server that takes the latest flag with it, once, and never without it", () => {
    const tools = stand();
    const forge = client(tools.run);
    assert.ok(forge.createRelease("audit-v1.0.0", "audit.tgz").ok);
    assert.ok(forge.completeRelease("audit-v1.0.0").ok);
    assert.deepEqual(
      tools
        .of("gt")
        .filter((args) => args.startsWith("release "))
        .map((args) => args.split(" ")[1]),
      ["create", "edit"],
    );
    assert.ok(
      tools
        .of("gt")
        .filter((args) => args.startsWith("release "))
        .every((args) => args.includes("--latest=false")),
    );
  });

  it("does not switch tools after a refused write", () => {
    const tools = stand({ answer: (call) => (call.args[1] === "create" ? no() : ok("[]")) });
    const forge = client(tools.run);
    assert.equal(forge.createRelease("audit-v1.0.0", "audit.tgz").ok, false);
    forge.listReleases();
    assert.deepEqual(tools.of("tea"), []);
  });

  it("names the publication host to gt, and passes a token only when the instance variable names that host", () => {
    const named = stand();
    client(named.run, {
      GITEA_TOKEN: "t-value",
      GITEA_INSTANCE_URL: "https://git.example.com",
    }).listReleases();
    assert.equal(named.calls.at(-1)?.env["GITEA_TOKEN"], "t-value");

    const other = stand();
    client(other.run, {
      GITEA_TOKEN: "t-value",
      GITEA_INSTANCE_URL: "https://elsewhere.example.com",
      GITEA_CLI_REPO: "a/b",
    }).listReleases();
    for (const call of other.calls) {
      assert.equal(call.env["GITEA_TOKEN"], undefined, call.args.join(" "));
      assert.equal(call.env["GITEA_CLI_HOST"], "git.example.com");
      assert.equal(call.env["GITEA_CLI_REPO"], undefined);
    }
  });

  it("refuses every operation of gt that exits non-zero, the token redacted", () => {
    const tools = stand({ answer: () => no(4, "bad token t-secret-value") });
    const forge = client(tools.run, {
      GITEA_TOKEN: "t-secret-value",
      GITEA_INSTANCE_URL: "https://git.example.com",
    });
    const results = [
      forge.listReleases(),
      forge.createRelease("t", "f"),
      forge.attachAsset("t", "f"),
      forge.completeRelease("t"),
      forge.download("t", { name: "a.tgz", complete: true, url: undefined }, "."),
      forge.countOpenRequests("b", "main"),
      forge.createRequest("b", "main", "title", "body"),
    ];
    for (const result of results) {
      assert.equal(result.ok, false);
      const message = result.ok ? "" : result.message;
      assert.match(message, /^gt /);
      assert.equal(message.includes("t-secret-value"), false, message);
    }
  });

  it("reads the releases and the requests of gt in the shapes it prints", () => {
    const releases = [[{ tag_name: "a-v1", draft: false, assets: [{ name: "a-1.tgz" }] }]];
    const tools = stand({
      answer: (call) =>
        call.args[0] === "api" ? ok(JSON.stringify(releases)) : ok('[{"number":1}]'),
    });
    const forge = client(tools.run);
    const listed = forge.listReleases();
    assert.ok(listed.ok);
    assert.equal(listed.value[0]?.tag, "a-v1");
    assert.equal(listed.value[0]?.assets[0]?.name, "a-1.tgz");
    const open = forge.countOpenRequests("b", "main");
    assert.deepEqual(open, { ok: true, value: 1 });
  });
});

describe("the download over a Gitea tool (R6, R7)", () => {
  const setup = () => {
    const rig = makeOrgRig({ clis: [] });
    const audit = artifact(rig, "audit");
    const staging = fs.mkdtempSync(path.join(rig.root, "staging-"));
    const locked = { name: "audit", ...lockEntry(audit) } as Parameters<
      typeof downloadArtifact
    >[0]["locked"];
    const releases = [
      [
        {
          tag_name: locked.tag,
          assets: [{ name: locked.asset, browser_download_url: "https://git.example.com/a" }],
        },
      ],
    ];
    const download = (write: Buffer | undefined) =>
      stand({
        answer: (call) => {
          if (call.args[0] === "api") return ok(JSON.stringify(releases));
          if (write !== undefined) fs.writeFileSync(path.join(staging, locked.asset), write);
          return ok();
        },
      });
    const run = (tools: ReturnType<typeof stand>) =>
      downloadArtifact({
        home: rig.home,
        env: {},
        place: TARGET,
        locked,
        staging,
        run: tools.run,
      });
    return { rig, audit, staging, download, run };
  };

  it("verifies and caches the bytes gt downloads", () => {
    const { rig, audit, download, run } = setup();
    const result = run(download(audit.bytes));
    assert.ok(result.ok, result.ok ? "" : result.message);
    assert.ok(fs.existsSync(cacheFile(rig, audit.sha256)));
  });

  for (const [label, written] of [
    ["leaves a partial file", Buffer.from("par")],
    ["leaves no file", undefined],
  ] as const) {
    it(`refuses a tool that exits 0 and ${label}, and keeps nothing`, () => {
      const { rig, audit, staging, download, run } = setup();
      assert.equal(run(download(written)).ok, false);
      assert.deepEqual(fs.readdirSync(staging), []);
      assert.equal(fs.existsSync(cacheFile(rig, audit.sha256)), false);
    });
  }
});

describe("one tool for the whole run (R12)", () => {
  it("probes the Gitea tool once for a run that downloads two artifacts from the place", async () => {
    const rig = makeOrgRig({ clis: [] });
    const items = [artifact(rig, "audit"), artifact(rig, "guard")];
    const locked = items.map((item): LockedExtension => ({
      name: item.name,
      version: item.version,
      tag: `${item.name}-v${item.version}`,
      asset: `${item.name}-${item.version}.tgz`,
      sha256: item.sha256,
    }));
    const staging = fs.mkdtempSync(path.join(rig.root, "staging-"));
    const releases = locked.map((entry) => ({
      tag_name: entry.tag,
      assets: [{ name: entry.asset, browser_download_url: "https://git.example.com/a" }],
    }));
    const tools = stand({
      answer: (call) => {
        if (call.args[0] === "api") return ok(JSON.stringify([releases]));
        // A download leaves the files of the release in the directory, as gt does.
        for (const item of items)
          fs.writeFileSync(path.join(staging, lockEntry(item).asset), item.bytes);
        return ok();
      },
    });
    const source: OrgSource = {
      dir: rig.org,
      place: TARGET,
      declared: undefined,
      forced: [],
      locked,
      local: [],
      lockPresent: true,
    };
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
      run: tools.run,
    });
    assert.ok(prepared.ok, prepared.ok ? "" : prepared.message);
    assert.equal(
      tools.of("gt").filter((args) => args === "--version").length,
      1,
      tools.of("gt").join("\n"),
    );
  });
});
