// crewrig-setup-org-hooks.test.ts — organization hooks installed, kept and removed by the real `setup` (spec 0324 R9,
// R10, R14 to R17, R19; scenarios "an organization guard and an audit hook", "the gap is named" and "nothing without
// consent"). The launcher runs unmodified from the cached version root (org-rig.ts), on a temporary HOME. The entries of
// an operator are written here by hand, in the shape of the framework's own files under hooks/, and session recording is
// accepted in every run, since the framework then rewrites the same file before the organization hooks.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { pinOf, serveArchive, snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { HOOK_FILE, KEY, put, textOf, under } from "./lib/org-hook-record.ts";
import { digestOf, removeTmp, shellPayload, tmp } from "./lib/org-hook-smoke.ts";
import {
  answerArgs,
  archiveOfVersion,
  CLI_NAMES,
  HOOK_FILES,
  IGNORE_TEXT,
  newWorld,
  type CliName,
  type World,
} from "./lib/org-rig.ts";
import { invocation, LEGS } from "./lib/windows-invocation.ts";

const rigs = trackRigs();
const servers = trackServers();
after(() => removeTmp(tmp));

type Json = Record<string, unknown>;

/** The native event of each neutral one, by CLI (spec 0324 R4); absent for a gap. */
const EVENTS: Readonly<Record<CliName, { pre?: string; end?: string }>> = {
  claude: { pre: "PreToolUse", end: "SessionEnd" },
  gemini: { pre: "BeforeTool", end: "SessionEnd" },
  copilot: { end: "sessionEnd" },
  antigravity: { pre: "PreToolUse" },
};

const MINE = "/usr/local/bin/mine --check";

/** An operator's file: an entry on both events of the organization hooks, one on another event, and other settings. */
function operatorDoc(cli: CliName): Json {
  const handler = { type: "command", command: MINE, timeout: 7 };
  if (cli === "antigravity")
    return { mine: { PreToolUse: [{ matcher: "*", hooks: [handler] }], Stop: [handler] } };
  if (cli === "copilot")
    return {
      version: 1,
      hooks: { sessionEnd: [{ type: "command", command: MINE, timeoutSec: 7 }] },
    };
  const { pre = "", end = "" } = EVENTS[cli];
  return {
    theme: "dark",
    hooks: {
      [pre]: [{ matcher: "Edit", hooks: [handler] }],
      Notification: [{ hooks: [handler] }],
      [end]: [{ hooks: [handler] }],
    },
  };
}

/** `value` without the entries of the organization hooks, taken out by the runner's name and the reserved one, nor what they leave empty. */
function withoutOurs(value: unknown): unknown {
  const isEmpty = (left: unknown): boolean =>
    typeof left === "object" && left !== null && Object.keys(left).length === 0;
  if (Array.isArray(value))
    return value
      .filter((item) => !(isHandler(item) && item.command.includes("org-hook-runner.cjs")))
      .map(withoutOurs)
      .filter((item) => !isEmpty(item));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.startsWith("crewrig-org-"))
      .map(([key, child]) => [key, withoutOurs(child)] as const)
      .filter(([, child]) => !isEmpty(child)),
  );
}

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isHandler = (value: unknown): value is Json & { command: string } =>
  isRecord(value) && typeof value["command"] === "string";

interface Held {
  readonly event: string;
  readonly handler: Json & { command: string };
}

/** Every handler of a hook file, with the event it is on, in document order. */
function handlersOf(cli: CliName, doc: Json): Held[] {
  const events =
    cli === "antigravity"
      ? Object.values(doc).flatMap((named) => Object.entries(named as Json))
      : Object.entries((doc["hooks"] ?? {}) as Json);
  return events.flatMap(([event, list]) =>
    (Array.isArray(list) ? list : []).flatMap((item: unknown) => {
      const held = isRecord(item) && Array.isArray(item["hooks"]) ? item["hooks"] : [item];
      return held.filter(isHandler).map((handler) => ({ event, handler }));
    }),
  );
}

const ours = (held: readonly Held[]): Held[] =>
  held.filter(({ handler }) => handler.command.includes("org-hook-runner.cjs"));

const docOf = (world: World, cli: CliName): Json =>
  JSON.parse(fs.readFileSync(under(world.rig.home, HOOK_FILE[cli]), "utf8")) as Json;

const GUARD = {
  ...HOOK_FILES("org", "guard"),
  "artifacts/org/hooks/guard/check.mjs": `process.stdout.write(JSON.stringify({ decision: "deny", reason: "not here" }));\n`,
  "artifacts/org/hooks/guard/lists/patterns.txt": "one\ntwo\n",
};
const FILES = { ...GUARD, ...HOOK_FILES("org", "audit", "session-end") };

/** The answers of a run: session recording accepted and usage capture declined, and `overlay.hooks` when given. */
function answers(hooks: "yes" | "no" | undefined, others: Record<string, string> = {}): string[] {
  const args = answerArgs({
    transcripts: "yes",
    "transcripts-confirm": "yes",
    "usage-capture": "no",
    "overlay.hooks": hooks ?? "",
    ...others,
  });
  if (hooks !== undefined) return args;
  const at = args.indexOf("overlay.hooks=");
  return [...args.slice(0, at - 1), ...args.slice(at + 1)];
}

const setup = (world: World, dir: string, cli: CliName, args: string[]) =>
  world.run(dir, "setup", ["--cli", cli, ...args]);

/** Path to bytes of everything setup keeps for the organization hooks of `cli`: copies, hook file and record. */
function stateOf(world: World, cli: CliName): Record<string, string> {
  const { home } = world.rig;
  const files = [HOOK_FILE[cli], `.crewrig/install-records/${cli}.json`];
  const copies = under(home, ".crewrig/org-hooks");
  if (fs.existsSync(copies))
    for (const entry of fs.readdirSync(copies, { recursive: true, withFileTypes: true }))
      if (entry.isFile())
        files.push(
          path.relative(home, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"),
        );
  return Object.fromEntries(
    files
      .filter((rel) => fs.existsSync(under(home, rel)))
      .map((rel) => [rel, fs.readFileSync(under(home, rel), "utf8")]),
  );
}

const copyDir = (world: World, cli: CliName, name: string): string =>
  under(world.rig.home, `.crewrig/org-hooks/${KEY}/${cli}/${name}`);

/** Run an installed command line as its CLI would: `sh -c`, or the interpreter of docs/cli-matrix.md on Windows. */
function runLine(cli: CliName, command: string, input: string) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env["NODE_OPTIONS"];
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  env[key] = `${path.dirname(process.execPath)}${path.delimiter}${env[key] ?? ""}`;
  const inv =
    process.platform === "win32"
      ? invocation(LEGS.find((leg) => leg.cli === cli)?.interpreter ?? "git-bash", command)
      : { file: "/bin/sh", args: ["-c", command], verbatim: false };
  return spawnSync(inv.file, inv.args, {
    cwd: tmp,
    env,
    input,
    encoding: "utf8",
    timeout: 60_000,
    windowsVerbatimArguments: inv.verbatim,
  });
}

describe("R9, R14 to R17: yes installs, a second run changes no byte, no removes", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: the copies, one entry for each event the CLI has, and nothing else changed`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });
      put(world.rig.home, HOOK_FILE[cli], textOf(operatorDoc(cli)));
      const none = await setup(world, dir, cli, answers("no"));
      assert.equal(none.code, 0, none.out);
      const before = docOf(world, cli);
      const organization = snapshot(dir);

      const first = await setup(world, dir, cli, answers("yes"));

      assert.equal(first.code, 0, first.out);
      assert.deepEqual(snapshot(dir), organization, "nothing is written in the organization");
      const wired = [
        ["guard", EVENTS[cli].pre],
        ["audit", EVENTS[cli].end],
      ].filter((pair): pair is [string, string] => pair[1] !== undefined);
      const doc = docOf(world, cli);
      const held = handlersOf(cli, doc);
      assert.equal(ours(held).length, wired.length, JSON.stringify(doc));
      for (const [name, event] of wired) {
        const digest = digestOf(path.join(dir, "artifacts", "org", "hooks", name));
        assert.equal(digestOf(copyDir(world, cli, name)), digest, `the copy of ${name}`);
        const [entry] = ours(held).filter(({ handler }) => handler.command.includes(`/${name}`));
        assert.equal(entry?.event, event);
        const { command } = entry?.handler ?? { command: "" };
        const runner = path.join(world.versionRoot(), "hooks", "org-hook-runner.cjs");
        assert.ok(command.includes(runner.replaceAll("\\", "/")), command);
        assert.ok(command.includes(digest), command);
        const last = held.filter((other) => other.event === event).at(-1);
        assert.equal(last?.handler.command, command, `${name} is the last entry of ${event}`);
      }
      assert.deepEqual(withoutOurs(doc), withoutOurs(before), "every other entry is unchanged");
      assert.ok(JSON.stringify(doc).includes(MINE), "the operator's entries are there");
      if (EVENTS[cli].pre !== undefined) {
        const command =
          ours(held).find((entry) => entry.event === EVENTS[cli].pre)?.handler.command ?? "";
        const run = runLine(cli, command, shellPayload(cli, tmp, "ls"));
        assert.match(run.stdout, /not here/, `the installed line refuses the call: ${run.stderr}`);
      }
      const gaps = first.out.split("\n").filter((line) => line.includes("is a gap, not wired"));
      assert.equal(gaps.length, 2 - wired.length, first.out);
      for (const gap of gaps) assert.match(gap, /^crewrig setup: organization hook (guard|audit) /);

      const installed = stateOf(world, cli);
      const second = await setup(world, dir, cli, answers("yes"));
      assert.equal(second.code, 0, second.out);
      assert.deepEqual(stateOf(world, cli), installed, "a second run changes no byte");

      const removal = await setup(world, dir, cli, answers("no"));
      assert.equal(removal.code, 0, removal.out);
      const removed = removal.out.split("\n").filter((line) => /^ {2}Removed: /.test(line));
      assert.equal(removed.length, 2 * wired.length, removal.out);
      assert.deepEqual(ours(handlersOf(cli, docOf(world, cli))), []);
      for (const [name] of wired) assert.equal(fs.existsSync(copyDir(world, cli, name)), false);
      const cleared = stateOf(world, cli);
      assert.deepEqual(docOf(world, cli), before, "the file holds what it held before");
      const again = await setup(world, dir, cli, answers("no"));
      assert.equal(again.code, 0, again.out);
      assert.deepEqual(stateOf(world, cli), cleared, "a second no changes no byte");
    });
  }
});

describe("R16: nothing without consent", () => {
  test("with no answer the run ends with code 2, and copies, wires and removes nothing", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });

    const fresh = await setup(world, dir, "claude", answers(undefined));
    assert.equal(fresh.code, 2, fresh.out);
    assert.match(fresh.out, /overlay\.hooks/);
    assert.match(fresh.out, /--answer/);
    assert.equal(fs.existsSync(under(world.rig.home, ".crewrig/org-hooks")), false);
    assert.deepEqual(ours(handlersOf("claude", docOf(world, "claude"))), []);

    const install = await setup(world, dir, "claude", answers("yes"));
    assert.equal(install.code, 0, install.out);
    const entries = ours(handlersOf("claude", docOf(world, "claude")));
    const { [HOOK_FILE.claude]: _file, ...kept } = stateOf(world, "claude");
    const silent = await setup(world, dir, "claude", answers(undefined));
    assert.equal(silent.code, 2, silent.out);
    const { [HOOK_FILE.claude]: _again, ...after } = stateOf(world, "claude");
    assert.deepEqual(after, kept, "the copies and the record are as they were");
    assert.deepEqual(ours(handlersOf("claude", docOf(world, "claude"))), entries);
  });

  test("a deselected tier removes its hooks and leaves those of the other, with no question asked for it", async () => {
    const world = await newWorld(rigs, servers);
    const files = { ...GUARD, ...HOOK_FILES("community", "shared") };
    const dir = world.makeOrg({ files, gitignore: IGNORE_TEXT });
    const both = { "overlay.community": "yes" };
    const install = await setup(world, dir, "claude", answers("yes", both));
    assert.equal(install.code, 0, install.out);
    assert.equal(ours(handlersOf("claude", docOf(world, "claude"))).length, 2);

    const one = await setup(world, dir, "claude", answers("yes", { "overlay.community": "no" }));
    assert.equal(one.code, 0, one.out);
    const left = ours(handlersOf("claude", docOf(world, "claude")));
    assert.equal(left.length, 1);
    assert.ok(left[0]?.handler.command.includes("/guard"));
    assert.equal(fs.existsSync(copyDir(world, "claude", "shared")), false);

    // No selected tier holds a hook now, so the missing answer is no reason to end with code 2.
    const none = await setup(world, dir, "claude", answers(undefined, { "overlay.org": "no" }));
    assert.equal(none.code, 0, none.out);
    assert.deepEqual(ours(handlersOf("claude", docOf(world, "claude"))), []);
    assert.equal(fs.existsSync(copyDir(world, "claude", "guard")), false);
  });
});

describe("R17: a changed source, a changed pin", () => {
  test("one entry with the current digest and runner after an edit and a pin bump; a deleted hook goes", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });
    assert.equal((await setup(world, dir, "claude", answers("yes"))).code, 0);

    const next = archiveOfVersion("1.0.0-test.2");
    serveArchive(world.server, next);
    put(dir, "crewrig.pin.json", JSON.stringify(pinOf(next)));
    put(dir, "artifacts/org/hooks/guard/lists/patterns.txt", "three\n");
    fs.rmSync(path.join(dir, "artifacts", "org", "hooks", "audit"), { recursive: true });
    const run = await setup(world, dir, "claude", answers("yes"));

    assert.equal(run.code, 0, run.out);
    const held = ours(handlersOf("claude", docOf(world, "claude")));
    assert.equal(held.length, 1, JSON.stringify(held));
    const command = held[0]?.handler.command ?? "";
    assert.ok(command.includes(digestOf(path.join(dir, "artifacts", "org", "hooks", "guard"))));
    assert.ok(command.includes("1.0.0-test.2/hooks/org-hook-runner.cjs"), command);
    assert.equal(fs.existsSync(copyDir(world, "claude", "audit")), false);
    assert.equal((run.out.match(/^ {2}Removed: .*audit/gm) ?? []).length, 2, run.out);
    const state = stateOf(world, "claude");
    assert.equal((await setup(world, dir, "claude", answers("yes"))).code, 0);
    assert.deepEqual(stateOf(world, "claude"), state, "a second run changes no byte");
  });
});

describe("R14: an organization with no usable feedback_repo", () => {
  test("yes ends with code 1 naming the key, before any hook is copied or wired; no does not need it", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });
    const config = path.join(dir, "crewrig.config.toml");
    fs.writeFileSync(
      config,
      fs.readFileSync(config, "utf8").replace(/^feedback_repo.*$/m, 'feedback_repo = "https://"'),
    );

    const run = await setup(world, dir, "claude", answers("yes"));
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /feedback_repo/);
    assert.equal(fs.existsSync(under(world.rig.home, ".crewrig/org-hooks")), false);
    assert.deepEqual(ours(handlersOf("claude", docOf(world, "claude"))), []);
    const no = await setup(world, dir, "claude", answers("no"));
    assert.equal(no.code, 0, no.out);
  });
});
