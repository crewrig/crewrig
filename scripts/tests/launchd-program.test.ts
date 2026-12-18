// launchd-program.test.ts — scripts/lib/service/launchd-program.ts (issue #2382): which program a launchd
// agent's property list names, which program launchd holds, and when a loaded agent is stale. Pure text
// functions; only definitionProgramAt touches a file.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  definitionProgramAt,
  heldProgram,
  loadedDefinitionIsStale,
  plistProgram,
  reloadedLine,
  retryBootstrap,
} from "../lib/service/launchd-program.ts";

const plistOf = (program: string): string =>
  `<dict><key>ProgramArguments</key>\n<array>\n  <string>${program}</string>\n  <string>x.ts</string>\n</array></dict>`;

describe("plistProgram", () => {
  it("returns ProgramArguments[0] and not a later entry", () => {
    assert.equal(plistProgram(plistOf("/opt/node/bin/node")), "/opt/node/bin/node");
  });

  it("unescapes XML entities", () => {
    assert.equal(plistProgram(plistOf("/a&amp;b/&lt;n&gt;")), "/a&b/<n>");
  });

  it("is undefined without ProgramArguments or with an empty first entry", () => {
    assert.equal(plistProgram("<dict></dict>"), undefined);
    assert.equal(plistProgram(plistOf("")), undefined);
  });
});

describe("definitionProgramAt", () => {
  it("reads the file, and is undefined for a missing one", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lp-"));
    try {
      const file = path.join(dir, "a.plist");
      writeFileSync(file, plistOf("/n/node"));
      assert.equal(definitionProgramAt(file), "/n/node");
      assert.equal(definitionProgramAt(path.join(dir, "missing.plist")), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("heldProgram", () => {
  it("reads the `program =` line of launchctl print", () => {
    const printed =
      "gui/501/x = {\n\tstate = running\n\tprogram = /old/node\n\targuments = {\n\t\t/other\n\t}\n}\n";
    assert.equal(heldProgram(printed), "/old/node");
  });

  it("falls back to the first `arguments` entry", () => {
    const printed = "gui/501/x = {\n\targuments = {\n\t\t/old/node\n\t\tserver.ts\n\t}\n}\n";
    assert.equal(heldProgram(printed), "/old/node");
  });

  it("is undefined for empty output or an empty arguments block", () => {
    assert.equal(heldProgram(""), undefined);
    assert.equal(heldProgram("x = {\n\targuments = {\n\t}\n}\n"), undefined);
  });
});

describe("loadedDefinitionIsStale", () => {
  const never = (): boolean => {
    throw new Error("existence must not be asked");
  };

  it("both known: stale iff they differ, whether or not either exists", () => {
    assert.equal(loadedDefinitionIsStale("/new/node", "/old/node", never), true);
    assert.equal(loadedDefinitionIsStale("/new/node", "/new/node", never), false);
  });

  it("held unknown: stale only when the definition's program no longer exists", () => {
    assert.equal(
      loadedDefinitionIsStale("/gone/node", undefined, () => false),
      true,
    );
    assert.equal(
      loadedDefinitionIsStale("/here/node", undefined, () => true),
      false,
    );
  });

  it("definition unknown: the agent is kept", () => {
    assert.equal(loadedDefinitionIsStale(undefined, "/old/node", never), false);
    assert.equal(loadedDefinitionIsStale(undefined, undefined, never), false);
  });
});

describe("reloadedLine", () => {
  it("names the label, the held and the defined program", () => {
    assert.equal(
      reloadedLine("com.x", "/old/node", "/new/node"),
      "  Reloaded stale launchd agent: com.x (launchd held /old/node; the definition runs /new/node)",
    );
  });

  it("says unknown for an absent program", () => {
    assert.match(
      reloadedLine("com.x", undefined, undefined),
      /held an unknown program; .* an unknown program\)/,
    );
  });
});

describe("retryBootstrap", () => {
  it("stops at the first success", () => {
    let calls = 0;
    assert.equal(
      retryBootstrap(() => ++calls === 2, 3, 1),
      true,
    );
    assert.equal(calls, 2);
  });

  it("gives up after the last attempt", () => {
    let calls = 0;
    assert.equal(
      retryBootstrap(() => ++calls < 0, 3, 1),
      false,
    );
    assert.equal(calls, 3);
  });
});
