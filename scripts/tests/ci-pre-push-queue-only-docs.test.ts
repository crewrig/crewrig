// Tests that the documents point at `ci:queue-only` (spec 0279 R24(h), acceptance 15): `docs/merge-queue.md` and
// `docs/pre-push-guard.md` carry the pointer, and `AGENTS.md` holds none (the rule text there is unchanged).
// Reads tracked repository files only; nothing is written.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { REPO } from "./lib/governance-sandbox.ts";

const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), "utf8");

describe("the ci:queue-only pointers (R24h, acceptance 15)", () => {
  it("docs/merge-queue.md points at task ci:queue-only, with the --linux form off Linux", () => {
    const text = read("docs/merge-queue.md");
    assert.match(text, /task ci:queue-only/);
    assert.match(text, /ci:queue-only -- --linux/);
  });

  it("docs/pre-push-guard.md has the section Before an enqueue and the Interface row", () => {
    const text = read("docs/pre-push-guard.md");
    assert.match(text, /^## Before an enqueue$/m);
    assert.match(text, /^\|[^|]*\|\s*`task ci:queue-only -- /m);
  });

  it("AGENTS.md carries no reference to ci:queue-only", () => {
    assert.doesNotMatch(read("AGENTS.md"), /queue-only/);
  });
});
