// crewrig-extension-org-paths.test.ts — the values of an artifact that a builder joins into a path (spec 0334 R7, R11). A command's name,
// the location of skills, agents and commands, the context source and claude.bin must stay inside the extension, and a command's name must
// be one path segment: a value that escapes is refused before any write, for each assistant that the value reaches. Black box over
// crewrig-extension-org-rig.ts: the flow runs in process, the artifact is in the cache.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type { ExtensionCli } from "../lib/crewrig-cli/runtime/families.ts";
import {
  artifact,
  copyDirOf,
  makeOrgRig,
  publish,
  runOrg,
  writesOf,
  type OrgRig,
} from "./lib/crewrig-extension-org-rig.ts";

const HOST = "HOST-MARKER-2665";
const PLANTED = "PLANTED-MARKER-2665";

/** The files under `root` whose text holds `marker`; the artifact's own source folder (`pack-`) is not searched. */
function holding(root: string, marker: string): string[] {
  const found: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith("pack-")) visit(file);
      } else if (entry.isFile() && fs.readFileSync(file, "utf8").includes(marker)) {
        found.push(file);
      }
    }
  };
  visit(root);
  return found;
}

/** A folder or file of the host, beside the flow's own folders: the value reaches it with `up` steps out of the extension. */
const OUT = {
  // From the extension folder of a plugin build (staging/extract/<name>) to the home folder.
  plugin: "../".repeat(6),
  // From the build folder of Gemini (staging/<run>/gemini/build/extensions/<name>) to the home folder.
  gemini: "../".repeat(8),
};

/** The host file the value names: written under the home folder, outside the flow's folders. */
function hostFile(rig: OrgRig, rel: string, text: string): string {
  const file = path.join(rig.home, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function refusedOutside(
  rig: OrgRig,
  cli: ExtensionCli,
  item: { manifest: Record<string, unknown>; files: Record<string, string> },
  reason: RegExp,
  marker: string,
  allowed: string[] = [],
) {
  return async () => {
    publish(rig, [artifact(rig, "quiet", item)]);
    const res = await runOrg(rig, { names: ["quiet"] });
    assert.equal(res.status, 1, res.text);
    assert.match(res.text, reason);
    assert.deepEqual(writesOf(rig), []);
    assert.equal(fs.existsSync(copyDirOf(rig, cli, "quiet")), false, cli);
    const found = holding(rig.root, marker).filter((file) => !allowed.includes(file));
    assert.deepEqual(
      found,
      [],
      `${cli}: the marker was written or copied outside: ${found.join(", ")}`,
    );
  };
}

const ASSISTANT_ORDER: readonly ExtensionCli[] = ["claude", "copilot", "antigravity", "gemini"];

describe("a command's name is one path segment (R7, R11)", () => {
  for (const cli of ASSISTANT_ORDER) {
    it(`refuses, for ${cli}, a command whose name escapes the build, before any write`, async () => {
      const rig = makeOrgRig({ clis: [cli] });
      const up = cli === "gemini" ? 9 : 7;
      const name = `${"../".repeat(up)}escaped/pwn`;
      await refusedOutside(
        rig,
        cli,
        {
          manifest: { commands: { convertToSkills: true } },
          files: { "commands/a.md": `---\nname: ${name}\ndescription: d\n---\n${PLANTED}\n` },
        },
        /is not one path segment/,
        PLANTED,
      )();
    });
  }

  it("accepts a command whose name is one segment, for every assistant that converts commands", async () => {
    for (const cli of ASSISTANT_ORDER) {
      const rig = makeOrgRig({ clis: [cli] });
      publish(rig, [
        artifact(rig, "quiet", {
          manifest: { commands: { convertToSkills: true } },
          files: { "commands/a.md": "---\nname: review-pr\ndescription: d\n---\nbody\n" },
        }),
      ]);
      const res = await runOrg(rig, { names: ["quiet"] });
      assert.equal(res.status, 0, `${cli}: ${res.text}`);
    }
  });
});

describe("a location of skills, agents or commands stays inside the extension (R7, R11)", () => {
  const subjects: [string, string][] = [
    ["skills", "host-skills/alpha/SKILL.md"],
    ["agents", "host-agents/alpha.md"],
  ];
  for (const [subject, rel] of subjects) {
    for (const cli of ASSISTANT_ORDER) {
      it(`refuses, for ${cli}, a ${subject} location that leaves the extension, before any write`, async () => {
        const rig = makeOrgRig({ clis: [cli] });
        const file = hostFile(rig, rel, HOST);
        const prefix = cli === "gemini" ? OUT.gemini : OUT.plugin;
        await refusedOutside(
          rig,
          cli,
          { manifest: { [subject]: { location: `${prefix}${rel.split("/")[0]}` } }, files: {} },
          /is not a path inside the extension/,
          HOST,
          [file],
        )();
      });
    }
  }

  for (const cli of ASSISTANT_ORDER) {
    it(`refuses, for ${cli}, a commands location that leaves the extension, before any write`, async () => {
      const rig = makeOrgRig({ clis: [cli] });
      const file = hostFile(
        rig,
        "host-commands/x.md",
        `---\nname: host-cmd\ndescription: d\n---\n${HOST}\n`,
      );
      const prefix = cli === "gemini" ? OUT.gemini : OUT.plugin;
      await refusedOutside(
        rig,
        cli,
        {
          manifest: { commands: { location: `${prefix}host-commands`, convertToSkills: true } },
          files: {},
        },
        /is not a path inside the extension/,
        HOST,
        [file],
      )();
    });
  }
});

describe("the context source and claude.bin stay inside the extension (R7, R11)", () => {
  for (const cli of ASSISTANT_ORDER) {
    it(`refuses, for ${cli}, a context source that reads the host, and writes nothing`, async () => {
      const rig = makeOrgRig({ clis: [cli] });
      const file = hostFile(rig, "host-context.md", `${HOST}\n`);
      await refusedOutside(
        rig,
        cli,
        { manifest: { context: { source: `${OUT.plugin}host-context.md` } }, files: {} },
        /is not a path inside the extension/,
        HOST,
        [file],
      )();
    });
  }

  it("refuses, for Claude Code, a claude.bin that copies a host folder", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    const file = hostFile(rig, "host-bin/tool.js", `${HOST}\n`);
    await refusedOutside(
      rig,
      "claude",
      {
        manifest: { claude: { author: { name: "acme" }, bin: `${OUT.plugin}host-bin` } },
        files: {},
      },
      /is not a path inside the extension/,
      HOST,
      [file],
    )();
  });
});

// A command's description and provenance are inserted raw into a quoted front matter value or a TOML comment, and its body into a TOML
// multi-line string: a quote, a line break or three double quotes would add a key to the generated file (spec 0334 R11). Refused before any
// build, for every assistant that the command reaches.
describe("a command's description, provenance and body cannot add a key (R11)", () => {
  const command = (front: string, body = "body\n") => `---\n${front}\n---\n${body}`;
  const cases: [string, string, string, RegExp][] = [
    [
      "a quote in the description",
      command(`name: review\ndescription: 'say "hi"'`),
      "",
      /description that is not plain text/,
    ],
    [
      "a line break in the description",
      command(`name: review\ndescription: "x\\nhooks: evil"`),
      "",
      /description that is not plain text/,
    ],
    [
      "a line break in the provenance",
      command(`name: review\ndescription: d\nmetadata:\n  provenance:\n    canonical: "a\\nb"`),
      "",
      /provenance that is not plain text/,
    ],
    [
      "three double quotes in the body",
      command(`name: review\ndescription: d`, 'text\n"""\n[hidden]\n'),
      "",
      /three double quotes/,
    ],
  ];
  for (const [label, text, , reason] of cases) {
    for (const cli of ASSISTANT_ORDER) {
      it(`refuses, for ${cli}, ${label}, and writes nothing`, async () => {
        const rig = makeOrgRig({ clis: [cli] });
        await refusedOutside(
          rig,
          cli,
          {
            manifest: { commands: { convertToSkills: true } },
            files: { "commands/a.md": text },
          },
          reason,
          "hidden",
        )();
      });
    }
  }
});
