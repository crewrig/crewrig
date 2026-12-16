// Tests for scripts/tests/lib/linux-only-notice.ts (issue #2139, PR 5): off Linux a golden CI task
// prints one NOTICE block naming its skipped suites, the Linux recipe and the DEVELOPMENT.md pointer;
// on Linux it prints nothing. The platform is injected, so every case runs on any OS.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LINUX_RECIPE, linuxOnlyNotice } from "./lib/linux-only-notice.ts";

describe("linuxOnlyNotice", () => {
  it("is silent on Linux", () => {
    assert.equal(linuxOnlyNotice("setup-oracle", ["setup-golden-claude"], "linux"), undefined);
  });

  it("prints one NOTICE block off Linux, naming the suites, the recipe and the pointer", () => {
    const text = linuxOnlyNotice(
      "setup-oracle",
      ["setup-golden-claude", "setup-oracle-mutation"],
      "darwin",
    );
    assert.ok(text !== undefined, "a notice is expected off Linux");
    assert.equal(text.match(/^NOTICE:/gm)?.length, 1);
    assert.match(text, /^NOTICE: task ci:setup-oracle checked no golden on darwin/);
    assert.match(text, /Skipped suites: setup-golden-claude, setup-oracle-mutation$/m);
    assert.match(text, /Nothing golden was checked/);
    assert.ok(text.includes(LINUX_RECIPE), "the Linux recipe is printed");
    assert.match(text, /DEVELOPMENT\.md, section "Golden fixtures"/);
  });

  it("treats win32 and any other non-Linux platform as off Linux", () => {
    for (const platform of ["win32", "darwin", "freebsd"]) {
      const text = linuxOnlyNotice("build-components-ts", ["extension-conformance"], platform);
      assert.ok(
        text?.startsWith(`NOTICE: task ci:build-components-ts checked no golden on ${platform}`),
      );
    }
  });

  it("says so when no suite is listed", () => {
    const text = linuxOnlyNotice("golden-regen-setup", [], "darwin");
    assert.match(text ?? "", /Skipped suites: \(none listed\)/);
  });

  it("names the selftest in the recipe, so the Docker run checks the regenerations", () => {
    assert.match(LINUX_RECIPE, /golden-regen-selftest\.ts'$/);
    assert.match(LINUX_RECIPE, /<golden-image>/);
    assert.match(LINUX_RECIPE, /<linux-task-binary>/);
  });
});
