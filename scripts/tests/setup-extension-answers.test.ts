// setup-extension-answers.test.ts — the answers given in advance to the organization extension questions of `setup` (spec 0335 R3, R5): a name
// is checked against the names an organization run offers, is unknown in a checkout, and any name is accepted when the lock cannot be read.
// No process is started; the interactive and the launcher runs are in crewrig-setup-extensions*.test.ts.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createAnswers } from "../lib/setup/answers.ts";
import { parseSetupArgv } from "../lib/setup/argv.ts";
import type { Io } from "../lib/setup/context.ts";
import { UsageError } from "../lib/setup/exit.ts";

function ioOf(): {
  io: Io;
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    errRaw: (text) => err.push(text),
  };
  return { io, out, err };
}

describe("R3, R5: the answers given in advance", () => {
  const offer = (names: readonly string[] | "unjudged") => ({ names });

  test("an organization run accepts names it offers, canonically ordered, and none", () => {
    const parsed = parseSetupArgv(["--answer", "extensions=guard,audit,guard"], ioOf().io);
    const answers = createAnswers(parsed, "claude", ioOf().io, offer(["audit", "guard"]));
    assert.equal(answers.take("extensions"), "guard,audit");
    const none = createAnswers(
      parseSetupArgv(["--answer", "extensions=none"], ioOf().io),
      "claude",
      ioOf().io,
      offer(["audit"]),
    );
    assert.equal(none.take("extensions"), "none");
  });

  test("a name that is not offered is a usage error that lists the offered names", () => {
    const written = ioOf();
    assert.throws(
      () =>
        createAnswers(
          parseSetupArgv(["--answer", "extensions=nosuch"], written.io),
          "claude",
          written.io,
          offer(["audit"]),
        ),
      UsageError,
    );
    assert.match(written.err.join("\n"), /'nosuch' is not offered here; offered extensions: audit/);
  });

  test("with nothing offered, any name is a usage error that says so", () => {
    const written = ioOf();
    assert.throws(
      () =>
        createAnswers(
          parseSetupArgv(["--answer", "extensions=audit"], written.io),
          "claude",
          written.io,
          offer([]),
        ),
      UsageError,
    );
    assert.match(written.err.join("\n"), /offered extensions: none/);
  });

  test("a checkout refuses both ids as unknown, as it did before spec 0335", () => {
    const written = ioOf();
    assert.throws(
      () =>
        createAnswers(
          parseSetupArgv(["--answer", "extensions=audit"], written.io),
          "claude",
          written.io,
        ),
      UsageError,
    );
    assert.match(written.err.join("\n"), /unknown question id 'extensions'/);
  });

  test("an unreadable lock accepts any name, because the names cannot be judged", () => {
    const answers = createAnswers(
      parseSetupArgv(
        ["--answer", "extensions=anything", "--answer", "extension-consent.anything=yes"],
        ioOf().io,
      ),
      "claude",
      ioOf().io,
      offer("unjudged"),
    );
    assert.equal(answers.take("extensions"), "anything");
    assert.equal(answers.take("extension-consent.anything"), "yes");
  });

  test("a consent answer is yes or no, for an offered name only", () => {
    const written = ioOf();
    const answers = createAnswers(
      parseSetupArgv(["--answer", "extension-consent.audit=YES"], written.io),
      "claude",
      written.io,
      offer(["audit"]),
    );
    assert.equal(answers.take("extension-consent.audit"), "yes");
    assert.throws(
      () =>
        createAnswers(
          parseSetupArgv(["--answer", "extension-consent.audit=maybe"], written.io),
          "claude",
          written.io,
          offer(["audit"]),
        ),
      UsageError,
    );
    assert.throws(
      () =>
        createAnswers(
          parseSetupArgv(["--answer", "extension-consent.guard=yes"], written.io),
          "claude",
          written.io,
          offer(["audit"]),
        ),
      UsageError,
    );
  });
});
