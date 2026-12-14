// setup-home-link-guard.test.ts — the guard of placements under a symbolic link (scripts/lib/setup/home-link-guard.ts,
// issue #2341): the first link on the way from HOME down to a directory with its resolved target, a dangling link
// named by the path it points to, HOME itself accepted even when it is a link, and one warning per link and run.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { homeLinkOf, skipLinkedDir } from "../lib/setup/home-link-guard.ts";

let base: string;
let home: string;
let elsewhere: string;

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "setup-home-link-guard-")));
  home = path.join(base, "home");
  elsewhere = path.join(base, "elsewhere");
  fs.mkdirSync(home);
  fs.mkdirSync(elsewhere);
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

function io(): {
  out: string[];
  err: string[];
  io: { out: (l: string) => void; err: (l: string) => void; errRaw: () => void };
} {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l) => out.push(l), err: (l) => err.push(l), errRaw: () => {} } };
}

const POSIX = {
  skip: process.platform === "win32" ? "symbolic links need the privilege on Windows" : false,
};

describe("homeLinkOf", POSIX, () => {
  it("finds no link on a plain path, nor for HOME itself or a path outside HOME", () => {
    fs.mkdirSync(path.join(home, ".claude", "skills"), { recursive: true });
    assert.equal(homeLinkOf(home, path.join(home, ".claude", "skills")), undefined);
    assert.equal(homeLinkOf(home, home), undefined);
    assert.equal(homeLinkOf(home, elsewhere), undefined);
  });

  it("names a link at the end of the path and its realpath", () => {
    const target = path.join(elsewhere, "agents");
    fs.mkdirSync(target);
    fs.mkdirSync(path.join(home, ".claude"));
    fs.symlinkSync(target, path.join(home, ".claude", "agents"), "dir");
    assert.deepEqual(homeLinkOf(home, path.join(home, ".claude", "agents", "sub")), {
      link: path.join(home, ".claude", "agents"),
      target: fs.realpathSync(target),
    });
  });

  it("names a link in the middle of the path, not the directories beyond it", () => {
    const target = path.join(elsewhere, "config");
    fs.mkdirSync(target);
    fs.mkdirSync(path.join(home, ".gemini"));
    fs.symlinkSync(target, path.join(home, ".gemini", "config"), "dir");
    assert.equal(
      homeLinkOf(home, path.join(home, ".gemini", "config", "skills"))?.link,
      path.join(home, ".gemini", "config"),
    );
  });

  it("names a dangling link by the path it points to", () => {
    const missing = path.join(elsewhere, "not-there");
    fs.mkdirSync(path.join(home, ".copilot"));
    fs.symlinkSync(missing, path.join(home, ".copilot", "instructions"), "dir");
    assert.deepEqual(homeLinkOf(home, path.join(home, ".copilot", "instructions")), {
      link: path.join(home, ".copilot", "instructions"),
      target: missing,
    });
  });

  it("accepts HOME itself as a link", () => {
    const realHome = path.join(base, "real-home");
    fs.mkdirSync(path.join(realHome, ".claude", "skills"), { recursive: true });
    const linkedHome = path.join(base, "linked-home");
    fs.symlinkSync(realHome, linkedHome, "dir");
    assert.equal(homeLinkOf(linkedHome, path.join(linkedHome, ".claude", "skills")), undefined);
  });

  it("finds nothing below a missing segment, since nothing there can be a link", () => {
    assert.equal(homeLinkOf(home, path.join(home, ".claude", "rules")), undefined);
  });
});

describe("skipLinkedDir", POSIX, () => {
  it("returns false and prints nothing for a plain directory", () => {
    const run = io();
    fs.mkdirSync(path.join(home, ".claude", "agents"), { recursive: true });
    assert.equal(skipLinkedDir({ home, io: run.io }, path.join(home, ".claude", "agents")), false);
    assert.deepEqual(run.err, []);
  });

  it("returns true and warns once per link and run, naming the link and its target", () => {
    const run = io();
    const target = path.join(elsewhere, "agents");
    fs.mkdirSync(target);
    fs.mkdirSync(path.join(home, ".claude"));
    fs.symlinkSync(target, path.join(home, ".claude", "agents"), "dir");
    const dir = path.join(home, ".claude", "agents");
    assert.equal(skipLinkedDir({ home, io: run.io }, dir), true);
    assert.equal(skipLinkedDir({ home, io: run.io }, dir), true);
    assert.equal(run.err.filter((line) => line.includes("WARNING")).length, 1);
    assert.ok(run.err.join("\n").includes(dir));
    assert.ok(run.err.join("\n").includes(fs.realpathSync(target)));
  });

  it("states what it skips and what it leaves to setup, so the warning claims no more than the guard does", () => {
    const run = io();
    const target = path.join(elsewhere, "agents");
    fs.mkdirSync(target);
    fs.mkdirSync(path.join(home, ".claude"));
    fs.symlinkSync(target, path.join(home, ".claude", "agents"), "dir");
    skipLinkedDir({ home, io: run.io }, path.join(home, ".claude", "agents"));
    const text = run.err.join("\n");
    assert.ok(
      text.includes("no skill, agent, command, hook, policy, rule, instruction or context file"),
      text,
    );
    assert.ok(
      text.includes(
        "Configuration files (settings, MCP, hooks, statusline, backups) are not covered",
      ),
      text,
    );
  });

  it("warns again in another run, which has its own output channel", () => {
    const first = io();
    const second = io();
    fs.mkdirSync(path.join(elsewhere, "t"));
    fs.mkdirSync(path.join(home, ".gemini"));
    fs.symlinkSync(path.join(elsewhere, "t"), path.join(home, ".gemini", "skills"), "dir");
    const dir = path.join(home, ".gemini", "skills");
    skipLinkedDir({ home, io: first.io }, dir);
    skipLinkedDir({ home, io: second.io }, dir);
    assert.equal(first.err.length > 0, true);
    assert.equal(second.err.length > 0, true);
  });
});
