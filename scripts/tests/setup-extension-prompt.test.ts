// setup-extension-prompt.test.ts — the units of the organization extension questions of `setup` (spec 0335 R2, R3, R5): the checklist's answer
// (numbers or names, commas, none, a blank line that keeps the list), the answers given in advance (checked against the names an organization run
// offers, and unknown in a checkout), and the two prompt settings the step uses (the end of the input is "no answer", and a wait that a signal
// settles). The interactive run is in crewrig-setup-extensions-pty.test.ts; these tests need no process.

import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { describe, test } from "node:test";

import { createAnswers } from "../lib/setup/answers.ts";
import type { Io } from "../lib/setup/context.ts";
import { parseSetupArgv } from "../lib/setup/argv.ts";
import { SetupExit, UsageError } from "../lib/setup/exit.ts";
import {
  createSession,
  invalidSetMessage,
  parseSetAnswer,
  type Answers,
} from "../lib/setup/prompt.ts";
import type { LineQueue } from "../lib/setup/prompt-queue.ts";
import { createLineQueue } from "../lib/setup/prompt-queue.ts";

const ITEMS = ["audit", "guard"] as const;

/** A queue that serves the given lines, then ends the input (`undefined`), as a pipe does. */
function queueOf(lines: readonly string[]): LineQueue {
  const pending = [...lines];
  return {
    next: async () => pending.shift(),
    close: () => undefined,
  };
}

/** Answers with no pre-answer: every question is asked. */
const NO_ANSWERS: Answers = { take: () => undefined };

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

describe("R2: the checklist's answer", () => {
  test("numbers and names select the listed names, in the order of the list, in any case", () => {
    assert.deepEqual(parseSetAnswer("2", ITEMS), ["guard"]);
    assert.deepEqual(parseSetAnswer("GUARD, audit", ITEMS), ["audit", "guard"]);
    assert.deepEqual(parseSetAnswer("1,1,audit", ITEMS), ["audit"]);
  });

  test("none selects nothing, and stands alone", () => {
    assert.deepEqual(parseSetAnswer("none", ITEMS), []);
    assert.equal(parseSetAnswer("none,audit", ITEMS), undefined);
    assert.equal(parseSetAnswer("audit,none", ITEMS), undefined);
  });

  test("an unknown name, an out-of-range number and an empty part are invalid", () => {
    assert.equal(parseSetAnswer("nosuch", ITEMS), undefined);
    assert.equal(parseSetAnswer("0", ITEMS), undefined);
    assert.equal(parseSetAnswer("3", ITEMS), undefined);
    assert.equal(parseSetAnswer("audit,,guard", ITEMS), undefined);
    assert.match(
      invalidSetMessage("extensions", ITEMS),
      /expected numbers or names from audit, guard/,
    );
  });

  test("a blank line keeps the list as shown, on a terminal or not", async () => {
    for (const isTty of [true, false]) {
      const session = createSession({
        queue: queueOf(["   "]),
        answers: NO_ANSWERS,
        io: ioOf().io,
        isTty,
      });
      const outcome = await session.chooseSet({
        id: "extensions",
        header: "Keep ticked:",
        items: ITEMS,
        keep: ["guard"],
      });
      assert.deepEqual(outcome, { kind: "set", names: ["guard"] });
    }
  });

  test("the end of the input is an ended answer, not an error, with or without a terminal", async () => {
    for (const isTty of [true, false]) {
      const session = createSession({
        queue: queueOf([]),
        answers: NO_ANSWERS,
        io: ioOf().io,
        isTty,
      });
      const outcome = await session.chooseSet({
        id: "extensions",
        header: "Keep ticked:",
        items: ITEMS,
        keep: [],
      });
      assert.deepEqual(outcome, { kind: "ended" });
    }
  });

  test("an invalid answer without a terminal is a usage error (exit 2) after one message (spec 0256 R15)", async () => {
    const written = ioOf();
    const session = createSession({
      queue: queueOf(["bogus"]),
      answers: NO_ANSWERS,
      io: written.io,
      isTty: false,
    });
    await assert.rejects(
      session.chooseSet({ id: "extensions", header: "Keep ticked:", items: ITEMS, keep: [] }),
      (error: unknown) => error instanceof SetupExit && error.status === 2,
    );
    assert.equal(written.err.length, 1);
  });

  test("a pre-answer is echoed and parsed, and is not asked", async () => {
    const written = ioOf();
    const answers: Answers = { take: (id) => (id === "extensions" ? "audit" : undefined) };
    const session = createSession({
      queue: queueOf(["guard"]),
      answers,
      io: written.io,
      isTty: false,
    });
    const outcome = await session.chooseSet({
      id: "extensions",
      header: "Keep ticked:",
      items: ITEMS,
      keep: [],
    });
    assert.deepEqual(outcome, { kind: "set", names: ["audit"] });
    assert.deepEqual(written.out, ["[answer] extensions=audit"]);
  });

  test("a signal that fires while the question waits settles it as interrupted", async () => {
    const controller = new AbortController();
    const never: LineQueue = {
      next: () => new Promise<string | undefined>(() => undefined),
      close: () => undefined,
    };
    const session = createSession({
      queue: never,
      answers: NO_ANSWERS,
      io: ioOf().io,
      isTty: true,
    });
    const pending = session.chooseSet({
      id: "extensions",
      header: "Keep ticked:",
      items: ITEMS,
      keep: [],
      signal: controller.signal,
    });
    controller.abort();
    assert.deepEqual(await pending, { kind: "interrupted" });
  });
});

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

describe("R5: a question that the end of the input or a signal settles as no answer", () => {
  test("an end of the input is undefined for a question that asks for it, with no error and with or without a terminal", async () => {
    for (const isTty of [true, false]) {
      const session = createSession({
        queue: queueOf([]),
        answers: NO_ANSWERS,
        io: ioOf().io,
        isTty,
      });
      const answer = await session.choose({
        id: "extension-consent.audit",
        header: "Install audit?",
        options: ["no", "yes"],
        cancel: "decline",
        endReturns: true,
      });
      assert.equal(answer, undefined);
    }
  });

  test("without the option, a non-terminal end of input still fails as before", async () => {
    const session = createSession({
      queue: queueOf([]),
      answers: NO_ANSWERS,
      io: ioOf().io,
      isTty: false,
    });
    await assert.rejects(
      session.choose({
        id: "link-confirm",
        header: "Link?",
        options: ["no", "yes"],
        cancel: "decline",
      }),
      /no answer for 'link-confirm'/,
    );
  });
});

describe("the queue a session reads from", () => {
  test("a line-queue over a pipe serves the lines, then ends", async () => {
    const stream = new PassThrough();
    const queue = createLineQueue(stream);
    stream.end("1\r\nguard\n");
    assert.equal(await queue.next(), "1");
    assert.equal(await queue.next(), "guard");
    assert.equal(await queue.next(), undefined);
  });
});
