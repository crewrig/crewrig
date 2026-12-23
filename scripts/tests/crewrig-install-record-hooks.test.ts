// crewrig-install-record-hooks.test.ts — the hook placements of the install record (spec 0324 R17): the `install-record`
// step removes the entry and the copy of an organization hook whose source is gone, whose consent is withdrawn or that
// the run replaced, only when each is still what setup wrote, and it never changes an operator or a framework entry. In
// process, against a throwaway HOME; the four CLIs, so the grouped, the flat and the named shapes of their hook files.

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";

import { recordFile } from "../lib/setup/install-record-file.ts";
import {
  HOOK_FILE,
  KEY,
  NATIVE,
  OTHER_KEY,
  commandOf,
  copyOf,
  hookDoc,
  installed,
  noteBoth,
  put,
  readHookFile,
  recordStep,
  sourceOf,
  tempDir,
  textOf,
  under,
} from "./lib/org-hook-record.ts";
import { CLI_NAMES, type CliName } from "./lib/org-rig.ts";

const NO = "overlay.hooks was answered no";

const recordText = (home: string, cli: CliName): string =>
  fs.readFileSync(recordFile(home, cli), "utf8");
const backups = (home: string, cli: CliName): string[] => {
  const file = under(home, HOOK_FILE[cli]);
  const dir = file.slice(0, file.length - (HOOK_FILE[cli].split("/").at(-1) ?? "").length);
  return fs.readdirSync(dir).filter((name) => name.includes(".bak."));
};
const entryLine = (verb: string, cli: CliName, name: string, tail: string): string =>
  `  ${verb}: ~/${HOOK_FILE[cli]}, the ${NATIVE[cli].event} entry of the organization hook ${name}${tail}`;
const copyLine = (verb: string, cli: CliName, name: string, tail: string): string =>
  `  ${verb}: ~/${copyOf(cli, name)}${tail}`;
/** What a line says of an entry that stays: a `pre-tool` one can refuse a call, a `session-end` one cannot. */
const active = (cli: CliName): string =>
  `it is still active${NATIVE[cli].neutral === "pre-tool" ? ", and with `on-error: deny` it refuses tool calls" : ""}`;
/** The lines of a run without the one that names a backup. */
const withoutBackup = (lines: readonly string[]): string[] =>
  lines.filter((line) => !line.startsWith("  Backed up: "));

for (const cli of CLI_NAMES) {
  describe(`${cli}: the entry and the copy of a hook are recorded placements`, () => {
    test("a run that notes nothing new keeps the hook, the hook file and the record byte-identical", async () => {
      const { home, org } = await installed(cli, ["audit", "guard"]);
      const before = [readHookFile(home, cli), recordText(home, cli)];
      const { lines } = await recordStep(home, org, cli);
      assert.deepEqual(lines, []);
      assert.deepEqual([readHookFile(home, cli), recordText(home, cli)], before);
      assert.deepEqual(backups(home, cli), []);
      const kinds = (JSON.parse(before[1] ?? "") as { placements: { kind: string }[] }).placements;
      assert.deepEqual(
        kinds.map((p) => p.kind),
        ["hook", "hook", "path", "path"],
      );
    });

    test("a deleted source removes its entry then its copy, one line each, and nothing else", async () => {
      const { home, org } = await installed(cli, ["audit", "guard"]);
      fs.rmSync(under(org, sourceOf("audit")), { recursive: true });
      const { lines } = await recordStep(home, org, cli);
      const gone = ` (its source ${sourceOf("audit")} is no longer in the organization directory)`;
      assert.deepEqual(withoutBackup(lines), [
        entryLine("Removed", cli, "audit", gone),
        copyLine("Removed", cli, "audit", gone),
      ]);
      const left = hookDoc(cli, [{ name: "guard", command: commandOf(home, cli, "guard") }]);
      assert.equal(readHookFile(home, cli), textOf(left));
      assert.equal(fs.existsSync(under(home, copyOf(cli, "audit"))), false);
      assert.equal(fs.existsSync(under(home, `${copyOf(cli, "guard")}/check.mjs`)), true);
      assert.equal(backups(home, cli).length, 1, "the hook file is backed up once");
      const again = recordText(home, cli);
      assert.doesNotMatch(again, /audit/);
      assert.deepEqual((await recordStep(home, org, cli)).lines, [], "nothing is left to do");
      assert.equal(recordText(home, cli), again);
    });

    test("a withdrawn consent removes hooks whose source is held, with one write and the reason", async () => {
      const { home, org } = await installed(cli, ["audit", "guard"]);
      const { lines } = await recordStep(home, org, cli, (log) => {
        for (const name of ["audit", "guard"]) log.withdrawn.set(sourceOf(name), NO);
      });
      assert.deepEqual(withoutBackup(lines), [
        entryLine("Removed", cli, "audit", ` (${NO})`),
        entryLine("Removed", cli, "guard", ` (${NO})`),
        copyLine("Removed", cli, "audit", ` (${NO})`),
        copyLine("Removed", cli, "guard", ` (${NO})`),
      ]);
      assert.equal(backups(home, cli).length, 1, "one write for the two entries");
      assert.equal(readHookFile(home, cli), textOf(hookDoc(cli, [])));
      assert.deepEqual(
        (JSON.parse(recordText(home, cli)) as { placements: unknown[] }).placements,
        [],
      );
    });

    test("an entry changed by hand is named, left and still recorded; its intact copy is removed", async () => {
      const { home, org } = await installed(cli, ["guard"]);
      const text = readHookFile(home, cli).replace(/": 25$/m, '": 99');
      assert.notEqual(text, readHookFile(home, cli));
      put(home, HOOK_FILE[cli], text);
      const { lines } = await recordStep(home, org, cli, (log) =>
        log.withdrawn.set(sourceOf("guard"), NO),
      );
      assert.deepEqual(lines, [
        entryLine(
          "Left in place",
          cli,
          "guard",
          ` — it changed since setup wrote it, so setup does not remove it; ${active(cli)}, until you delete it by hand`,
        ),
        copyLine("Removed", cli, "guard", ` (${NO})`),
      ]);
      assert.equal(readHookFile(home, cli), text);
      assert.match(recordText(home, cli), /"kind": "hook"/);
    });

    test("a command changed by hand is named by the report and left, never taken for an operator's in silence", async () => {
      const { home, org } = await installed(cli, ["guard"]);
      const text = readHookFile(home, cli).replace(/ allow"/, ' allow --mine"');
      assert.notEqual(text, readHookFile(home, cli));
      put(home, HOOK_FILE[cli], text);
      const { lines } = await recordStep(home, org, cli, (log) =>
        log.withdrawn.set(sourceOf("guard"), NO),
      );
      assert.equal(readHookFile(home, cli), text, "the hook file is untouched");
      const named = lines.filter((line) => line.startsWith("  Left in place: "));
      assert.equal(named.length, 1, lines.join("\n"));
      assert.match(named[0] ?? "", new RegExp(`~/${HOOK_FILE[cli]}, .*${NATIVE[cli].event} entry`));
      assert.doesNotMatch(lines.join("\n"), /--mine/, "no command text is printed");
    });

    test("a copy changed by hand is named and left; its intact entry is removed", async () => {
      const { home, org } = await installed(cli, ["guard"]);
      put(home, `${copyOf(cli, "guard")}/check.mjs`, "// edited\n");
      const { lines } = await recordStep(home, org, cli, (log) =>
        log.withdrawn.set(sourceOf("guard"), NO),
      );
      assert.deepEqual(withoutBackup(lines), [
        entryLine("Removed", cli, "guard", ` (${NO})`),
        copyLine(
          "Left in place",
          cli,
          "guard",
          " — it changed since setup wrote it, so setup does not remove it",
        ),
      ]);
      assert.equal(readHookFile(home, cli), textOf(hookDoc(cli, [])));
    });

    test("a settled hook under a new key drops the placements of the old key and keeps its own", async () => {
      const { home, org } = await installed(cli, ["guard"], OTHER_KEY);
      put(home, `${copyOf(cli, "guard")}/check.mjs`, "// guard\n");
      // The hook step has already taken the old entry out and written the current one.
      const doc = hookDoc(cli, [{ name: "guard", command: commandOf(home, cli, "guard") }]);
      put(home, HOOK_FILE[cli], textOf(doc));
      const why = "replaced in this run";
      const { lines } = await recordStep(home, org, cli, (log) => {
        noteBoth(log, home, cli, "guard");
        log.settled.set(sourceOf("guard"), why);
      });
      // The old entry was replaced, so no line; the old copy is removed.
      assert.deepEqual(lines, [`  Removed: ~/${copyOf(cli, "guard", OTHER_KEY)} (${why})`]);
      assert.equal(readHookFile(home, cli), textOf(doc));
      assert.doesNotMatch(recordText(home, cli), new RegExp(OTHER_KEY));
      assert.match(recordText(home, cli), new RegExp(KEY));
    });

    test("an entry no placement covers is named on every run, with how to clear it, and left", async () => {
      const { home, org } = await installed(cli, ["guard"]);
      fs.rmSync(recordFile(home, cli));
      const text = readHookFile(home, cli);
      for (const hold of [true, false]) {
        if (!hold) fs.rmSync(under(org, sourceOf("guard")), { recursive: true });
        const { lines } = await recordStep(home, org, cli, (log) =>
          log.withdrawn.set(sourceOf("guard"), NO),
        );
        const how = hold
          ? "; to clear it, delete it by hand, or run setup with overlay.hooks=yes and then with overlay.hooks=no"
          : "; to clear it, delete it by hand";
        assert.deepEqual(lines, [
          entryLine(
            "Left in place",
            cli,
            "guard",
            ` — the install record does not list it, so setup does not remove it; ${active(cli)}${how}`,
          ),
        ]);
        assert.equal(readHookFile(home, cli), text);
      }
    });
  });
}
