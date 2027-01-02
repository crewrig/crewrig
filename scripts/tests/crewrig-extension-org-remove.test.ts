// crewrig-extension-org-remove.test.ts — the removal of one organization copy from one assistant (spec 0335 R9, scripts/lib/crewrig-cli/extension
// /org/remove.ts): each assistant, a copy edited by hand, a copy that cannot be checked, a copy already gone, a save that fails, a refused
// unregistration, a rerun after an interruption, a record that names another path, and a link at the copy. The assistants are the stand-ins of
// setup-extension-rig.ts on a PATH of their own, with no real assistant, no network and no login. Each removal is called in process with its
// own home; the record and the files are the ones the flow writes.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { ORG_MARKET, finalOf } from "../lib/crewrig-cli/extension/org/paths.ts";
import { removeCopy, type RemoveInput } from "../lib/crewrig-cli/extension/org/remove.ts";
import {
  hashTree,
  readRecord,
  writeRecord,
  type RecordedCopy,
} from "../lib/crewrig-cli/extension/org/record.ts";
import type { ExtensionCli } from "../lib/crewrig-cli/runtime/families.ts";
import { trackRigs } from "./lib/launcher-rig.ts";
import { writeAssistantStandIns } from "./lib/setup-extension-rig.ts";

const rigs = trackRigs();
const PUBLICATION = { forge: "github", host: "github.com", repository: "acme/extensions" };

/** The registration an assistant knows a copy of `name` by (spec 0334 D1). */
const registrationOf = (cli: ExtensionCli, name: string): string =>
  cli === "claude" || cli === "copilot" ? `${name}@${ORG_MARKET}` : name;

interface World {
  readonly home: string;
  readonly root: string;
  readonly bin: string;
  readonly env: NodeJS.ProcessEnv;
  readonly lines: string[];
  readonly errors: string[];
}

/** A home with the stand-ins first on PATH, and the toolchain's directories only after them. */
function worldOf(): World {
  const rig = rigs.make();
  const bin = rig.newDir("stand-ins");
  writeAssistantStandIns(bin, "/usr/bin/false");
  return {
    home: rig.home,
    root: rig.root,
    bin,
    env: {
      PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      HOME: rig.home,
      USERPROFILE: rig.home,
    },
    lines: [],
    errors: [],
  };
}

/** Put an installed copy of `name` in place for `cli`: its files, its registration where the assistant has one, and its record entry. */
function installed(
  w: World,
  cli: ExtensionCli,
  name: string,
  files: Record<string, string> = { "hooks/guard.js": "0;\n", "README.md": "guard\n" },
): { final: string; copy: RecordedCopy } {
  const final = finalOf(cli, w.home, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(final, rel)), { recursive: true });
    fs.writeFileSync(path.join(final, rel), text);
  }
  const copy: RecordedCopy = {
    version: "1.0.0",
    artifactSha256: "a".repeat(64),
    publication: PUBLICATION,
    locations: [{ path: final, registration: registrationOf(cli, name) }],
    checkable: true,
    files: hashTree(final),
    consent: { required: true, declared: { hooks: [], servers: [] } },
  };
  writeRecord(w.home, { assistant: cli, extensions: { [name]: copy } });
  if (cli === "claude" || cli === "copilot") {
    const market = path.dirname(final);
    fs.mkdirSync(path.join(market, ".claude-plugin"), { recursive: true });
    fs.writeFileSync(
      path.join(market, ".claude-plugin", "marketplace.json"),
      JSON.stringify({ name: ORG_MARKET, plugins: [{ name }, { name: "other" }] }),
    );
  }
  const state = path.join(w.bin, "plugins-state.json");
  const listing = { claude: [] as unknown[], copilot: [] as unknown[], markets: [] as string[] };
  if (fs.existsSync(state))
    Object.assign(listing, JSON.parse(fs.readFileSync(state, "utf8")) as object);
  if (cli === "claude") listing.claude.push({ id: registrationOf(cli, name), enabled: true });
  if (cli === "copilot") {
    listing.copilot.push({
      name,
      marketplace: ORG_MARKET,
      enabled: true,
      source: "live",
      installedFrom: final,
    });
  }
  fs.writeFileSync(state, JSON.stringify(listing));
  return { final, copy };
}

/** Remove `name` from `cli`, with the copy the record holds; the run's lines are kept on `w`. */
function remove(
  w: World,
  cli: ExtensionCli,
  name: string,
  copy: RecordedCopy,
  env: NodeJS.ProcessEnv = w.env,
): ReturnType<typeof removeCopy> {
  const input: RemoveInput = {
    cli,
    home: w.home,
    env,
    platform: process.platform,
    io: {
      out: (line: string) => w.lines.push(line),
      err: (line: string) => w.errors.push(line),
      errRaw: (text: string) => w.errors.push(text),
    },
    cwd: w.root,
    name,
    copy,
    say: (line: string) => w.lines.push(line),
  };
  return removeCopy(input);
}

const listedIn = (w: World, cli: ExtensionCli, name: string): unknown => {
  const state = path.join(w.bin, "plugins-state.json");
  const listing = JSON.parse(fs.readFileSync(state, "utf8")) as Record<
    string,
    { name?: string; id?: string }[]
  >;
  const rows = listing[cli] ?? [];
  return rows.find((row) => row.id === registrationOf(cli, name) || row.name === name);
};

describe("R9: each assistant loses the registration, the folder and the record entry", () => {
  for (const cli of ["claude", "copilot", "antigravity", "gemini"] as const) {
    test(`${cli}: the copy is removed and the record drops it`, () => {
      const w = worldOf();
      const name = "guard";
      const { final, copy } = installed(w, cli, name);
      const outcome = remove(w, cli, name, copy);
      assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.message);
      assert.equal(outcome.ok && outcome.value.disabled, cli === "copilot");
      assert.equal(fs.existsSync(final), false, "the folder is gone");
      const record = readRecord(w.home, cli);
      assert.equal(
        record.ok && record.value?.extensions[name],
        undefined,
        "the record entry is dropped",
      );
      if (cli === "claude") {
        assert.equal(listedIn(w, cli, name), undefined, "Claude Code no longer lists it");
        const manifest = JSON.parse(
          fs.readFileSync(
            path.join(path.dirname(final), ".claude-plugin", "marketplace.json"),
            "utf8",
          ),
        ) as { plugins: { name: string }[] };
        assert.deepEqual(
          manifest.plugins.map((entry) => entry.name),
          ["other"],
          "the marketplace keeps the other entries",
        );
      }
      if (cli === "copilot") {
        // Copilot CLI disables a live plugin and keeps its entry (probed, spec 0335 runbook U5): that is its behaviour, not a failure.
        const row = listedIn(w, cli, name) as { enabled?: boolean } | undefined;
        assert.equal(row?.enabled, false, "Copilot CLI keeps a disabled entry");
      }
    });
  }
});

describe("R9: the hand edits are saved, and the run says where", () => {
  test("an edited copy keeps its changed and added files under the flow's saved folder", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "gemini", "guard");
    fs.writeFileSync(path.join(final, "README.md"), "edited by hand\n");
    fs.writeFileSync(path.join(final, "extra.txt"), "added\n");
    const outcome = remove(w, "gemini", "guard", copy);
    assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.message);
    const said = w.lines.find((line) =>
      line.includes("2 file(s) changed by hand in the gemini copy were saved to "),
    );
    assert.ok(said, w.lines.join("\n"));
    const saved = said.slice(said.indexOf("saved to ") + "saved to ".length);
    assert.equal(fs.readFileSync(path.join(saved, "README.md"), "utf8"), "edited by hand\n");
    assert.equal(fs.readFileSync(path.join(saved, "extra.txt"), "utf8"), "added\n");
    assert.equal(saved.startsWith(path.join(w.home, ".crewrig", "org-extensions", "saved")), true);
  });

  test("a copy that cannot be checked says its hand edits cannot be saved, and the removal goes on", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "gemini", "guard");
    const uncheckable: RecordedCopy = { ...copy, checkable: false };
    fs.writeFileSync(path.join(final, "README.md"), "edited by hand\n");
    const outcome = remove(w, "gemini", "guard", uncheckable);
    assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.message);
    assert.ok(
      w.lines.some((line) => line.includes("cannot be saved, since that copy cannot be checked")),
      w.lines.join("\n"),
    );
    assert.equal(fs.existsSync(final), false);
  });

  /** The removal of an edited copy that `spoil` then makes impossible to read through: nothing may be removed. */
  function assertKept(spoil: (final: string) => void, reason: RegExp): void {
    const w = worldOf();
    const { final, copy } = installed(w, "gemini", "guard");
    fs.writeFileSync(path.join(final, "README.md"), "edited by hand\n");
    spoil(final);
    const outcome = remove(w, "gemini", "guard", copy);
    assert.equal(outcome.ok, false);
    assert.match(outcome.ok ? "" : outcome.message, reason);
    assert.equal(fs.readFileSync(path.join(final, "README.md"), "utf8"), "edited by hand\n");
    const record = readRecord(w.home, "gemini");
    assert.notEqual(record.ok ? record.value?.extensions["guard"] : undefined, undefined);
  }

  test("a copy that now holds a link cannot be read to save its edits, so nothing is removed", () => {
    assertKept(
      // A junction needs no privilege on Windows; elsewhere the type is ignored.
      (final) => fs.symlinkSync(path.dirname(final), path.join(final, "link"), "junction"),
      /could not be saved \(link is a link or a special file/,
    );
  });

  test(
    "a copy that now holds an unreadable file cannot be read to save its edits, so nothing is removed",
    {
      skip:
        (process.platform === "win32" || process.getuid?.() === 0) &&
        "a mode does not refuse a read here",
    },
    () => {
      assertKept((final) => {
        fs.writeFileSync(path.join(final, "locked"), "x\n", { mode: 0o000 });
      }, /could not be saved \(.*EACCES/);
    },
  );

  test("a save that fails removes nothing: the folder, the registration and the record stay", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "claude", "guard");
    fs.writeFileSync(path.join(final, "README.md"), "edited by hand\n");
    // The save folder is a file, so the copy of the changed file cannot be made.
    fs.mkdirSync(path.join(w.home, ".crewrig", "org-extensions"), { recursive: true });
    fs.writeFileSync(path.join(w.home, ".crewrig", "org-extensions", "saved"), "not a folder");
    const outcome = remove(w, "claude", "guard", copy);
    assert.equal(outcome.ok, false);
    assert.match(outcome.ok ? "" : outcome.message, /the copy is not removed further/);
    assert.equal(
      fs.existsSync(path.join(final, "README.md")),
      true,
      "the edited file is still there",
    );
    assert.notEqual(listedIn(w, "claude", "guard"), undefined, "the registration is still held");
    const record = readRecord(w.home, "claude");
    assert.equal(
      record.ok && record.value?.extensions["guard"] !== undefined,
      true,
      "the record entry stays",
    );
  });
});

describe("R9: a copy already gone, a refusal and a rerun", () => {
  test("a copy whose folder is already gone is dropped from the record, with the outcome saying so", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "gemini", "guard");
    fs.rmSync(final, { recursive: true, force: true });
    const outcome = remove(w, "gemini", "guard", copy);
    assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.message);
    assert.equal(outcome.ok && outcome.value.gone, true);
    const record = readRecord(w.home, "gemini");
    assert.equal(
      record.ok && record.value !== undefined && Object.keys(record.value.extensions).length === 0,
      true,
    );
  });

  test("a refused unregistration deletes nothing, and a rerun after the refusal finishes the removal", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "claude", "guard");
    const refusing = { ...w.env, STAND_IN_REFUSE: "uninstall" };
    const refused = remove(w, "claude", "guard", copy, refusing);
    assert.equal(refused.ok, false);
    assert.equal(
      fs.existsSync(final),
      true,
      "the folder is kept when the registration cannot be removed",
    );
    assert.notEqual(listedIn(w, "claude", "guard"), undefined);
    const rerun = remove(w, "claude", "guard", copy);
    assert.equal(rerun.ok, true, rerun.ok ? "" : rerun.message);
    assert.equal(fs.existsSync(final), false);
    assert.equal(listedIn(w, "claude", "guard"), undefined);
  });
});

describe("R8: a removal that stops after the copy is gone says that it no longer works", () => {
  const spoils: readonly (readonly [string, (w: World, final: string) => void])[] = [
    [
      "the marketplace entry cannot be dropped",
      (_w, final) =>
        fs.writeFileSync(
          path.join(path.dirname(final), ".claude-plugin", "marketplace.json"),
          "not json",
        ),
    ],
    [
      "the folder cannot be moved aside",
      // The folder the copy is moved to is a file.
      (w) =>
        fs.writeFileSync(path.join(w.home, ".crewrig", "org-extensions", "removing"), "a file"),
    ],
  ];
  for (const [what, spoil] of spoils) {
    test(`after the unregistration, when ${what}`, () => {
      const w = worldOf();
      const { final, copy } = installed(w, "claude", "guard");
      spoil(w, final);
      const outcome = remove(w, "claude", "guard", copy);
      assert.equal(outcome.ok, false);
      assert.match(outcome.ok ? "" : outcome.message, /the copy no longer works/);
      assert.equal(listedIn(w, "claude", "guard"), undefined);
    });
  }
});

describe("R9: nothing is deleted at a path this flow did not derive", () => {
  test("a record that names another path is refused, and that path is not touched", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "gemini", "guard");
    const elsewhere = path.join(w.home, "elsewhere");
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, "keep.txt"), "keep\n");
    const tampered: RecordedCopy = {
      ...copy,
      locations: [{ path: elsewhere, registration: "guard" }],
    };
    const outcome = remove(w, "gemini", "guard", tampered);
    assert.equal(outcome.ok, false);
    assert.equal(fs.existsSync(path.join(elsewhere, "keep.txt")), true);
    assert.equal(fs.existsSync(final), true, "the copy this flow placed is kept");
  });

  test("a link at the copy is refused and the folder behind it is kept", () => {
    const w = worldOf();
    const { final, copy } = installed(w, "gemini", "guard");
    const target = path.join(w.home, "link-target");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, "keep.txt"), "keep\n");
    fs.rmSync(final, { recursive: true, force: true });
    fs.symlinkSync(target, final);
    const outcome = remove(w, "gemini", "guard", copy);
    assert.equal(outcome.ok, false);
    assert.equal(fs.existsSync(path.join(target, "keep.txt")), true);
  });

  test("a name that is not one path segment is refused before anything is read or deleted", () => {
    const w = worldOf();
    const { copy } = installed(w, "gemini", "guard");
    const outcome = remove(w, "gemini", "../guard", copy);
    assert.equal(outcome.ok, false);
  });

  test("the record is read again before its entry is dropped, so another entry is kept", () => {
    const w = worldOf();
    const first = installed(w, "gemini", "guard");
    const other = installed(w, "gemini", "audit");
    const outcome = remove(w, "gemini", "guard", first.copy);
    assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.message);
    const record = readRecord(w.home, "gemini");
    assert.deepEqual(record.ok ? Object.keys(record.value?.extensions ?? {}) : [], ["audit"]);
    assert.equal(fs.existsSync(other.final), true);
  });
});
