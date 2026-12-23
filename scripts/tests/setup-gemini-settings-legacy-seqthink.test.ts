// setup-gemini-settings-legacy-seqthink.test.ts — the Gemini settings merge and the `sequentialthinking`
// server of earlier CrewRig setups (issue #2551, spec 0089 R12): the entry leaves the operator's document
// exactly when it is a shipped shape; any other entry stays byte for byte.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import {
  FAKE_REPO,
  MODE_SKIP,
  caseWith,
  gsWrite,
  newCase,
  readDoc,
  stdout,
  type Case,
} from "./lib/gemini-settings-rig.ts";

const PKG = "@modelcontextprotocol/server-sequential-thinking";
const f3 = { command: "node", args: [`${FAKE_REPO}/scripts/tls-exec.ts`, "npx", "-y", PKG] };
const f2 = { command: "bash", args: [`${FAKE_REPO}/scripts/lib/tls-exec.sh`, "npx", "-y", PKG] };
const doc = (entry: unknown): string =>
  `${JSON.stringify({ theme: "dark", mcpServers: { mine: { command: "m" }, sequentialthinking: entry } }, null, 2)}\n`;
const servers = (c: Case): Record<string, unknown> =>
  readDoc(c)["mcpServers"] as Record<string, unknown>;
const lines = (c: Case): string[] => c.out.filter((l) => l.includes("sequentialthinking"));
const backups = (c: Case): string[] =>
  fs.readdirSync(path.dirname(c.target)).filter((n) => n.startsWith("settings.json.bak."));

describe(
  "an earlier sequentialthinking entry in ~/.gemini/settings.json",
  { skip: MODE_SKIP },
  () => {
    for (const [label, entry] of [
      ["F3, the Node wrapper", f3],
      ["F2, the shell wrapper", f2],
    ] as const) {
      test(`${label}: removed, one line names the backup, a second run prints nothing`, () => {
        const original = doc(entry);

        const first = gsWrite(caseWith(original), "");

        assert.equal(first.rc, 0);
        assert.deepEqual(Object.keys(servers(first)), ["mine"]);
        const [backup] = backups(first);
        assert.ok(backup !== undefined);
        const bak = path.join(path.dirname(first.target), backup);
        assert.deepEqual(lines(first), [
          `  sequentialthinking: removed the entry an earlier CrewRig setup wrote (backup: ${bak})`,
        ]);
        assert.equal(fs.readFileSync(bak, "utf8"), original);

        const second = gsWrite({ ...first, out: [], err: [] }, "");

        assert.equal(second.rc, 0);
        assert.deepEqual(lines(second), []);
      });
    }

    test("a direct npx entry (F1) stays, byte for byte, with no line about it", () => {
      const f1 = { command: "npx", args: ["-y", PKG] };

      const c = gsWrite(caseWith(doc(f1)), "");

      assert.equal(JSON.stringify(servers(c)["sequentialthinking"]), JSON.stringify(f1));
      assert.deepEqual(lines(c), []);
    });

    test("a changed F3 entry (an added env member, an added flag) stays, byte for byte", () => {
      for (const changed of [
        { ...f3, env: { NODE_OPTIONS: "--x" } },
        { ...f3, args: [...f3.args, "--verbose"] },
      ]) {
        const c = gsWrite(caseWith(doc(changed)), "");

        assert.equal(JSON.stringify(servers(c)["sequentialthinking"]), JSON.stringify(changed));
        assert.deepEqual(lines(c), []);
      }
    });

    test("a fresh run writes no entry, and an organization declaration of the package is written", () => {
      const fresh = gsWrite(newCase(), "/opt/py");
      assert.equal("sequentialthinking" in servers(fresh), false);

      const org = gsWrite(
        newCase(),
        "",
        JSON.stringify({ sequentialthinking: { command: "npx", args: ["-y", PKG] } }),
      );

      assert.deepEqual(servers(org)["sequentialthinking"], { command: "npx", args: ["-y", PKG] });
      assert.deepEqual(lines(org), []);
      assert.doesNotMatch(stdout(org), /framework-managed/);
    });
  },
);
