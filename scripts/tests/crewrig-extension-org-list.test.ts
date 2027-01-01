// crewrig-extension-org-list.test.ts — the organization rows of `extension list` and the faults of the organization files
// (spec 0334 R3, R5), black box over crewrig-extension-org-rig.ts. The listing uses no forge tool and writes nothing.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { snapshot } from "./lib/crewrig-extension-rig.ts";
import {
  artifact,
  declare,
  lockFile,
  makeOrgRig,
  publish,
  recordFile,
  runOrg,
} from "./lib/crewrig-extension-org-rig.ts";

const CORE = ["hello-world"];

const block = (out: readonly string[], header: string): string[] => {
  const start = out.indexOf(header);
  assert.notEqual(start, -1, `${header} in ${out.join("\n")}`);
  const rows: string[] = [];
  for (const line of out.slice(start + 1)) {
    if (!line.startsWith("  ")) break;
    rows.push(line.trim());
  }
  return rows;
};

describe("list (R3)", () => {
  it("shows the locked version, the recorded version and unsupported assistants, and writes nothing", async () => {
    const rig = makeOrgRig({ clis: ["claude", "gemini", "copilot"], core: CORE });
    publish(rig, [artifact(rig, "audit", { manifest: { assistants: ["claude", "gemini"] } })]);
    assert.equal((await runOrg(rig, { names: ["audit"] }, { clis: ["claude"] })).status, 0);
    publish(
      rig,
      [
        artifact(rig, "audit", {
          version: "1.1.0",
          manifest: { assistants: ["claude", "gemini"] },
        }),
      ],
      false,
    );
    const before = snapshot(rig.home);
    const res = await runOrg(rig, "list");
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(block(res.out, "org audit 1.1.0"), [
      "gemini: not installed",
      "claude: installed (recorded 1.0.0)",
      "copilot: unsupported",
      "antigravity: unsupported",
    ]);
    assert.ok(res.out.indexOf("core hello-world 1.0.0") < res.out.indexOf("org audit 1.1.0"));
    assert.deepEqual(snapshot(rig.home), before);
  });

  it("takes the assistants from the declarations when the directory is absent", async () => {
    const rig = makeOrgRig({
      clis: ["claude", "gemini"],
      declarations: { assistants: ["claude"] },
    });
    publish(rig, [artifact(rig, "audit")], false);
    fs.rmSync(path.join(rig.org, "extensions", "org", "audit"), { recursive: true });
    const res = await runOrg(rig, "list");
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(block(res.out, "org audit 1.0.0").slice(0, 2), [
      "gemini: unsupported",
      "claude: not installed",
    ]);
  });

  it("shows a record of this place that the lock dropped, names another place, and hides the other place's unlocked one", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit"), artifact(rig, "bravo"), artifact(rig, "charlie")]);
    assert.equal((await runOrg(rig, { names: ["all"] })).status, 0);
    const record = recordFile(rig, "claude");
    const doc = JSON.parse(fs.readFileSync(record, "utf8")) as {
      extensions: Record<string, { publication: { repository: string } }>;
    };
    doc.extensions["bravo"]!.publication.repository = "other/repo";
    doc.extensions["charlie"]!.publication.repository = "other/repo";
    fs.writeFileSync(record, JSON.stringify(doc));
    publish(rig, [artifact(rig, "bravo")]);
    const res = await runOrg(rig, "list");
    assert.equal(res.status, 0, res.text);
    assert.match(block(res.out, "org audit no longer locked").join("\n"), /recorded 1\.0\.0/);
    assert.match(
      block(res.out, "org bravo 1.0.0").join("\n"),
      /claude: .*from github github\.com\/other\/repo/,
    );
    assert.equal(
      res.out.some((line) => line.includes("charlie")),
      false,
      res.text,
    );
  });

  it("gives one line for an absent lock, and today's output for an organization with nothing", async () => {
    const empty = makeOrgRig({ clis: [], core: CORE, declarations: null });
    const plain = await runOrg(empty, "list", {}, empty.root);
    assert.deepEqual((await runOrg(empty, "list")).out, plain.out);

    const rig = makeOrgRig({ clis: [], core: CORE });
    const res = await runOrg(rig, "list");
    assert.equal(res.status, 0, res.text);
    assert.equal(res.out.filter((line) => line.includes("published nothing")).length, 1);
  });
});

describe("invalid organization files (R5)", () => {
  const faults: [string, (org: string) => void, RegExp][] = [
    ["a lock that is not JSON", (org) => fs.writeFileSync(lockFile(org), "{"), /lock\.json/],
    [
      "a lock entry with a bad digest",
      (org) =>
        fs.writeFileSync(
          lockFile(org),
          fs.readFileSync(lockFile(org), "utf8").replace(/"sha256": "[0-9a-f]+"/, '"sha256": "x"'),
        ),
      /lock\.json.*sha256/,
    ],
    [
      "declarations with an unknown forge",
      (org) =>
        declare(org, { publication: { forge: "svn", host: "h.example", repository: "a/b" } }),
      /crewrig-extensions\.json/,
    ],
    [
      "declarations absent while the lock exists",
      (org) => fs.rmSync(path.join(org, "extensions", "org", "crewrig-extensions.json")),
      /crewrig-extensions\.json/,
    ],
    [
      "a configuration that does not read",
      (org) => fs.writeFileSync(path.join(org, "crewrig.config.toml"), "nonsense ["),
      /crewrig\.config\.toml/,
    ],
  ];
  for (const [label, break_, named] of faults) {
    it(`names the file for ${label}; list still shows core, and a core install succeeds`, async () => {
      const rig = makeOrgRig({ clis: ["claude"], core: CORE });
      publish(rig, [artifact(rig, "audit")]);
      break_(rig.org);
      const list = await runOrg(rig, "list");
      assert.equal(list.status, 1, list.text);
      assert.ok(list.out.includes("core hello-world 1.0.0"), list.text);
      assert.match(list.err.join("\n"), named);
      const org = await runOrg(rig, { names: ["audit"] });
      assert.equal(org.status, 1, org.text);
      assert.match(org.err.join("\n"), named);
      assert.equal((await runOrg(rig, { names: ["hello-world"] })).status, 0);
    });
  }

  it("ignores a forced name nothing holds, and a lock entry with no directory or an older one (R3, R5)", async () => {
    const rig = makeOrgRig({ clis: ["claude"], declarations: { forced: ["ghost"] } });
    publish(rig, [artifact(rig, "audit", { version: "2.0.0" }), artifact(rig, "bravo")]);
    fs.writeFileSync(
      path.join(rig.org, "extensions", "org", "audit", "extension.json"),
      '{"name":"audit","version":"1.0.0"}',
    );
    fs.rmSync(path.join(rig.org, "extensions", "org", "bravo"), { recursive: true });
    const list = await runOrg(rig, "list");
    assert.equal(list.status, 0, list.text);
    assert.ok(list.out.includes("org audit 2.0.0"));
    const res = await runOrg(rig, { names: ["audit", "bravo"] });
    assert.equal(res.status, 0, res.text);
  });
});
