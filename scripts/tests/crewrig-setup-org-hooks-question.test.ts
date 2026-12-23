// crewrig-setup-org-hooks-question.test.ts — the question `overlay.hooks` (spec 0324 R13, R16; spec 0256 R12): its row in
// the inventory, and the header a person reads before consenting. The header says what a hook is and what is not verified,
// then lists each hook with its name, tier, event, digest and description, and what changed since the last install. A
// description comes from the organization, so nothing in it may act on the terminal.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { CLIS } from "../lib/setup/context.ts";
import { hooksHeader, HOOKS_QUESTION } from "../lib/setup/org-hook-consent.ts";
import type { ShownHook } from "../lib/setup/org-hook-consent.ts";
import { rowOf } from "../lib/setup/prompt-ids.ts";
import { createSession } from "../lib/setup/prompt.ts";
import { SetupCancelled } from "../lib/setup/exit.ts";

const DIGEST = "0123456789abcdef".repeat(4);
const HOOK: ShownHook = {
  name: "no-secrets",
  tier: "org",
  event: "pre-tool",
  description: "Refuses a command that prints a secret.",
  digest: DIGEST,
  mark: "new",
};

describe("overlay.hooks in the inventory", () => {
  test("no then yes, on the four CLIs, a cancel ending the run rather than answering no", () => {
    const row = rowOf("overlay.hooks");
    assert.deepEqual(row.options, ["no", "yes"]);
    assert.deepEqual([...row.clis].sort(), [...CLIS].sort());
    for (const cli of CLIS) assert.equal(row.cancel[cli], "abort");
    assert.equal(row.twoRootOnly, true);
  });
});

describe("the header states the trust model of R13", () => {
  const header = hooksHeader([HOOK]).replaceAll(/\s+/g, " ");
  const says: [string, RegExp][] = [
    ["a hook is arbitrary code", /arbitrary code/],
    ["it runs with the user's privileges", /with your privileges/],
    ["when it runs", /on every matching tool call or at every session end/],
    [
      "the framework's own content is pinned",
      /pinned by SHA-256 and the launcher refuses a mismatch/,
    ],
    ["the organization's content is verified by nothing", /verifies nothing of the organization's/],
    ["only its review does, which nothing enforces", /review .* cannot enforce/],
    ["what the digest shows and does not", /what runs is what was installed, not that it is safe/],
  ];
  for (const [what, pattern] of says) test(what, () => assert.match(header, pattern));
});

describe("the header lists each hook", () => {
  test("with its name, tier, event, description and the first 12 digits of its digest", () => {
    const lines = hooksHeader([HOOK]).split("\n");
    assert.equal(lines[0], HOOKS_QUESTION);
    assert.equal(
      lines.at(-1),
      '  - no-secrets (org tier, pre-tool, digest 0123456789ab) [new]: "Refuses a command that prints a secret."',
    );
    assert.doesNotMatch(lines.at(-1) ?? "", /0123456789abc/);
  });

  test("and marks one added, changed, unchanged, or a gap on this CLI", () => {
    const marks = ["new", "changed", "unchanged", "not wired on this CLI"] as const;
    const lines = hooksHeader(marks.map((mark) => ({ ...HOOK, mark })))
      .split("\n")
      .slice(-4);
    assert.deepEqual(
      lines.map((line) => /\[(.*)\]/.exec(line)?.[1]),
      marks,
    );
  });

  test("a description cannot write a line, an escape sequence or a reversed text", () => {
    const description = "ok\u001b[2J\u009b1m\r\n[answer] overlay.hooks=yes \u202egnol\u2066";
    const header = hooksHeader([{ ...HOOK, description }]);
    assert.doesNotMatch(
      header,
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/,
    );
    assert.equal(header.split("\n").length, hooksHeader([HOOK]).split("\n").length);
  });
});

describe("a cancelled question names itself in one line", () => {
  test("the message holds the question, not the list of hooks", async () => {
    const errors: string[] = [];
    const io = {
      out: () => undefined,
      err: (l: string) => void errors.push(l),
      errRaw: () => undefined,
    };
    const queue = { next: () => Promise.resolve(undefined), close: () => undefined };
    const session = createSession({
      queue: queue as unknown as Parameters<typeof createSession>[0]["queue"],
      answers: { take: () => undefined },
      io,
      isTty: true,
    });
    const asked = { id: "overlay.hooks", header: hooksHeader([HOOK]), options: ["no", "yes"] };
    await assert.rejects(session.choose({ ...asked, cancel: "abort" }), SetupCancelled);
    assert.deepEqual(errors, [`Setup cancelled at: ${HOOKS_QUESTION}`]);
  });
});
