// crewrig-extension-org-behind.test.ts — the other assistants that `update` names as behind (spec 0335 R11, scripts/lib/crewrig-cli/extension/org
// /behind.ts): a copy that an assistant holds from the declarations' publication place at a version or digest the lock no longer names for it is
// named with both versions and the command; a copy at the locked version, a copy from another place, and an extension the lock no longer holds are
// not; a record that cannot be read is named on one line, and the updated assistant itself is not. The check reads the files only.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CONFIG_TOML } from "./lib/author-rig.ts";
import { trackRigs } from "./lib/launcher-rig.ts";
import {
  artifact,
  declare,
  lockFile,
  publish,
  PLACE,
  type OrgRig,
} from "./lib/crewrig-extension-org-rig.ts";
import { behindLines } from "../lib/crewrig-cli/extension/org/behind.ts";
import {
  recordPathOf,
  writeRecord,
  type RecordedCopy,
} from "../lib/crewrig-cli/extension/org/record.ts";

const rigs = trackRigs();

/** A copy as the flow records it, from `publication`, at `version`. */
function copyAt(version: string, publication: typeof PLACE = PLACE): RecordedCopy {
  return {
    version,
    artifactSha256: "a".repeat(64),
    publication,
    locations: [],
    checkable: true,
    files: {},
    consent: { required: true, declared: { hooks: [], servers: [] } },
  };
}

/** An organization with `audit` locked at 1.1.0, and the home of the run. */
function organization(): { org: string; home: string; rig: OrgRig } {
  const rig = rigs.make();
  const org = rig.newDir("org");
  fs.writeFileSync(path.join(org, "crewrig.config.toml"), CONFIG_TOML);
  const orgRig = { ...rig, org } as unknown as OrgRig;
  declare(org);
  publish(orgRig, [artifact(orgRig, "audit", { version: "1.1.0" })], false);
  return { org, home: rig.home, rig: orgRig };
}

describe("R11: update names what is behind, for the other assistants", () => {
  test("a copy at an older version of an assistant other than the one updated is named, with both versions and the command", () => {
    const { org, home } = organization();
    writeRecord(home, { assistant: "claude", extensions: { audit: copyAt("1.0.0") } });
    const lines = behindLines({ orgDir: org, cli: "gemini", home });
    assert.deepEqual(lines, [
      "crewrig update: audit is at 1.0.0 for claude, and the lock names 1.1.0; update it with: node crewrig update --cli claude",
    ]);
  });

  test("the assistant that was updated is not named, and a copy at the locked version is not either", () => {
    const { org, home } = organization();
    writeRecord(home, { assistant: "claude", extensions: { audit: copyAt("1.0.0") } });
    assert.deepEqual(behindLines({ orgDir: org, cli: "claude", home }), []);
    // The copy is at the locked version and digest: the lock names the same for claude, so nothing is behind.
    const lock = JSON.parse(fs.readFileSync(lockFile(org), "utf8")) as {
      extensions: { audit: { sha256: string } };
    };
    writeRecord(home, {
      assistant: "claude",
      extensions: { audit: { ...copyAt("1.1.0"), artifactSha256: lock.extensions.audit.sha256 } },
    });
    assert.deepEqual(behindLines({ orgDir: org, cli: "gemini", home }), []);
  });

  test("a copy from another publication place is not named, and neither is an extension the lock no longer holds", () => {
    const { org, home } = organization();
    writeRecord(home, {
      assistant: "copilot",
      extensions: {
        audit: copyAt("1.0.0", { ...PLACE, repository: "other/extensions" }),
        retired: copyAt("0.9.0"),
      },
    });
    assert.deepEqual(behindLines({ orgDir: org, cli: "gemini", home }), []);
  });

  test("a record that cannot be read is named on one line", () => {
    const { org, home } = organization();
    const file = recordPathOf(home, "antigravity");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{ not json");
    const lines = behindLines({ orgDir: org, cli: "gemini", home });
    assert.equal(lines.length, 1);
    assert.match(
      lines[0] ?? "",
      /^crewrig update: the record of antigravity .*cannot be read; it is left as it is$/,
    );
  });

  test("an organization that cannot be read names nothing: setup names its faults", () => {
    const { home } = organization();
    writeRecord(home, { assistant: "claude", extensions: { audit: copyAt("1.0.0") } });
    assert.deepEqual(behindLines({ orgDir: path.join(home, "missing"), cli: "gemini", home }), []);
  });
});
