// service-call-token.test.ts — the token of the timed palace call (spec 0252 requirement 15): the launcher's lookup
// order without creating a directory, the judgement of the token by the launcher's own rules, the not-run decision,
// and the drift and vanished-checkout texts of the launcher section.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { bakedString, judgeToken, oneLine, tokenSource } from "../lib/service/call-probe.ts";
import type { TokenSource } from "../lib/service/call-probe.ts";
import { derivedTokenPath } from "../lib/service/launcher/launcher-token.ts";
import { notRunReason } from "../lib/service/mcp-status.ts";
import { serviceNames } from "../lib/service/names.ts";
import { installedPaths, launcherSourceSha } from "../lib/service/program-install.ts";
import { launcherSection } from "../lib/service/status-report.ts";
import { makeRig, type Rig } from "./lib/mcp-daemon-rig.ts";
import { newHome, REPO } from "./lib/status-mcp-fixture.ts";

const TOKEN = "crewrig-call-probe-bearer-0123456789abcdef";

describe("call-probe: the token", () => {
  test("the lookup follows the launcher's order: the variable, the baked palace, the variable palace, the default", () => {
    const home = newHome("call-order");
    const baked = path.join(home, "baked");
    const fromEnv = path.join(home, "from-env");
    fs.mkdirSync(baked);
    fs.mkdirSync(fromEnv);
    const explicit = path.join(home, "explicit-token");
    assert.deepEqual(
      tokenSource(
        { MEMPALACE_MCP_TOKEN_FILE: explicit, MEMPALACE_PALACE_PATH: fromEnv },
        home,
        baked,
      ),
      { file: explicit, variable: "MEMPALACE_MCP_TOKEN_FILE" },
    );
    assert.deepEqual(tokenSource({ MEMPALACE_PALACE_PATH: fromEnv }, home, baked), {
      file: derivedTokenPath(baked, home),
      variable: null,
    });
    assert.deepEqual(tokenSource({ MEMPALACE_PALACE_PATH: fromEnv }, home, ""), {
      file: derivedTokenPath(fromEnv, home),
      variable: "MEMPALACE_PALACE_PATH",
    });
    fs.mkdirSync(path.join(home, ".mempalace"));
    assert.deepEqual(tokenSource({}, home, undefined), {
      file: derivedTokenPath(path.join(home, ".mempalace", "palace"), home),
      variable: null,
    });
  });

  test("a palace that does not exist yet is keyed as the launcher keys it, and no directory is created", () => {
    const home = newHome("call-missing");
    const palace = path.join(home, "missing", "palace");
    const source = tokenSource({ MEMPALACE_PALACE_PATH: palace }, home, undefined);
    const judged = judgeToken(source, home);
    assert.equal(judged.ok, false);
    assert.equal(
      fs.existsSync(path.join(home, "missing")),
      false,
      "the status created a directory",
    );
  });

  test("judgeToken names the file and refuses each malformed token as the launcher does", () => {
    const home = newHome("call-judge");
    const file = path.join(home, "token");
    const src = (variable: TokenSource["variable"]): TokenSource => ({ file, variable });
    const judgeText = (text: string): string => {
      fs.writeFileSync(file, text);
      const j = judgeToken(src(null), home);
      return j.ok ? `ok ${j.token}` : j.reason;
    };
    fs.rmSync(file, { force: true });
    const absent = judgeToken(src(null), home);
    assert.equal(absent.ok, false);
    assert.match(absent.ok ? "" : absent.reason, /bearer token file not found/);
    assert.match(judgeText(" \n\t"), /empty or whitespace-only/);
    assert.match(judgeText("short"), /shorter than 32 characters/);
    assert.match(judgeText(`${TOKEN}!`), /unexpected characters/);
    assert.equal(judgeText(`${TOKEN}\n`), `ok ${TOKEN}`);
    fs.rmSync(file);
    const selected = judgeToken(src("MEMPALACE_MCP_TOKEN_FILE"), home);
    assert.equal(selected.ok, false);
    assert.match(
      selected.ok ? "" : selected.reason,
      /MEMPALACE_MCP_TOKEN_FILE selected it: check that first/,
    );
  });

  test("bakedString reads one named constant of the installed program", () => {
    const text =
      'const CHROMA_HOST_X: string = "x";\nconst CHROMA_HOST: string = "127.0.0.1";\nconst CONFIGURED_PALACE_PATH: string = "/a \\"b\\"/c";\n';
    assert.equal(bakedString(text, "CHROMA_HOST"), "127.0.0.1");
    assert.equal(bakedString(text, "CONFIGURED_PALACE_PATH"), '/a "b"/c');
    assert.equal(bakedString(text, "CHROMA_PORT"), undefined);
  });

  test("oneLine keeps the first line, blanks control characters, cuts to 160 and redacts", () => {
    assert.equal(oneLine("a\u0001b\nsecond line"), "a b");
    assert.equal(oneLine("x".repeat(300)).length, 160);
    assert.equal(oneLine("token abc here", "abc"), "token [redacted] here");
  });
});

describe("call-probe: the not-run decision", () => {
  const due = { listening: true, enforced: true, usurped: false, noneRunning: false };
  test("each condition of spec 0252 R15 keeps the call from being made, in its order", () => {
    assert.equal(notRunReason(due), null);
    assert.equal(notRunReason({ ...due, listening: false }), "no listener answers /healthz");
    assert.equal(notRunReason({ ...due, enforced: false }), "authentication is not enforced");
    assert.equal(
      notRunReason({ ...due, usurped: true }),
      "the listener is not the supervised daemon",
    );
    assert.equal(notRunReason({ ...due, noneRunning: true }), "no supervised process runs");
  });
});

describe("launcher drift and the vanished checkout (spec 0252 R15)", () => {
  const driftLauncher = (home: string, text: string): string => {
    const launcher = path.join(home, "launcher.sh");
    fs.writeFileSync(launcher, text);
    return launcher;
  };
  const section = (
    home: string,
    launcher: string,
    platform: NodeJS.Platform,
  ): { rc: number; text: string } => {
    const lines: string[] = [];
    const rc = launcherSection({
      env: {},
      home,
      repoRoot: REPO,
      platform,
      names: serviceNames("mcp", {}),
      launcher,
      write: (line) => void lines.push(line),
    });
    return { rc, text: lines.join("\n") };
  };

  test("DRIFTED on macOS names the switch, that setup does not refresh a serving daemon, and the restart", () => {
    const home = newHome("drift-darwin");
    const launcher = driftLauncher(
      home,
      '#!/usr/bin/env bash\nLAUNCHER_SOURCE_SHA="deadbeef"\nexit 0\n',
    );
    const { rc, text } = section(home, launcher, "darwin");
    assert.equal(rc, 1);
    assert.match(text, /\*\*\* DRIFTED \*\*\*/);
    assert.match(text, /Setup does not refresh a daemon that is serving/);
    assert.match(text, /switch-mempalace-http\.ts/);
    assert.match(text, /loads the new copy at its next restart/);
    assert.match(text, /task mempalace:stop/);
    assert.match(text, /drift alone does not explain/);
    assert.doesNotMatch(text, /Re-run setup/);
  });

  test("DRIFTED on Windows says the switch replaces the task, which restarts the daemon", () => {
    const home = newHome("drift-win");
    const launcher = driftLauncher(
      home,
      '#!/usr/bin/env bash\nLAUNCHER_SOURCE_SHA="deadbeef"\nexit 0\n',
    );
    const { text } = section(home, launcher, "win32");
    assert.match(text, /On Windows the switch replaces the task, which restarts the daemon\./);
    assert.doesNotMatch(text, /task mempalace:stop/);
  });

  test("a vanished checkout is a note that is not the cause of a drift, and a launcher in sync stays in sync", () => {
    const home = newHome("vanished");
    const current = launcherSourceSha(path.join(REPO, "scripts", "lib"));
    const launcher = driftLauncher(
      home,
      `#!/usr/bin/env bash\nconst CREWRIG_REPO_DIR: string = "/gone/crewrig-checkout";\nLAUNCHER_SOURCE_SHA="${current}"\nexit 0\n`,
    );
    const { rc, text } = section(home, launcher, "darwin");
    assert.equal(rc, 0, text);
    assert.match(text, /in sync with the repository/);
    assert.match(text, /the daemon no longer depends on it\./);
    assert.match(text, /The vanished checkout is not the\s+cause of a drift\./);
  });
});

describe("launcher repair texts: PROGRAM MISSING and BUNDLE INCOMPLETE (spec 0252 R15)", () => {
  const PLATFORMS: readonly NodeJS.Platform[] = ["darwin", "linux", "win32"];

  /** The launcher section of an installed rig, as the report prints it on `platform`. */
  function sectionOf(rig: Rig, platform: NodeJS.Platform): { rc: 0 | 1; text: string } {
    const lines: string[] = [];
    const rc = launcherSection({
      env: rig.env,
      home: rig.home,
      repoRoot: REPO,
      platform,
      names: serviceNames("mcp", rig.env),
      launcher: rig.launcherPath,
      write: (line) => void lines.push(line),
    });
    return { rc, text: lines.join("\n") };
  }

  /** The repair of spec 0252 R15: the switch by name, not setup, and the restart the platform needs. */
  function assertRepair(text: string, platform: NodeJS.Platform): void {
    assert.match(text, /Setup does not refresh a daemon that is serving/);
    assert.match(text, /node scripts\/switch-mempalace-http\.ts/);
    assert.doesNotMatch(text, /Re-run setup/);
    if (platform === "win32") {
      assert.match(text, /On Windows the switch replaces the task, which restarts the daemon\./);
      assert.doesNotMatch(text, /task mempalace:stop/);
    } else {
      assert.match(text, /loads the new copy at its next restart/);
      assert.match(text, /task mempalace:stop/);
    }
  }

  test("PROGRAM MISSING names the switch, not setup, and exits 1 on every platform", async () => {
    const rig = await makeRig();
    rig.assertIsolated();
    try {
      rig.installLauncher();
      const premise = sectionOf(rig, "darwin");
      assert.equal(premise.rc, 0, premise.text);
      fs.rmSync(installedPaths(rig.home, rig.env).launcher);
      for (const platform of PLATFORMS) {
        const { rc, text } = sectionOf(rig, platform);
        assert.equal(rc, 1, text);
        assert.match(text, /\*\*\* PROGRAM MISSING \*\*\*/);
        assertRepair(text, platform);
      }
    } finally {
      rig.cleanup();
    }
  });

  test("BUNDLE INCOMPLETE names the missing file, the switch and not setup, and exits 1 on every platform", async () => {
    const rig = await makeRig();
    rig.assertIsolated();
    try {
      rig.installLauncher();
      const premise = sectionOf(rig, "darwin");
      assert.equal(premise.rc, 0, premise.text);
      const serviceLib = path.join(
        path.dirname(installedPaths(rig.home, rig.env).launcher),
        "service-lib",
      );
      fs.rmSync(path.join(serviceLib, "mempalace_pin.py"));
      for (const platform of PLATFORMS) {
        const { rc, text } = sectionOf(rig, platform);
        assert.equal(rc, 1, text);
        assert.match(text, /\*\*\* BUNDLE INCOMPLETE \*\*\*/);
        assert.match(text, /lacks: mempalace_pin\.py/);
        assertRepair(text, platform);
      }
    } finally {
      rig.cleanup();
    }
  });
});

// makeRig redraws a port that assertIsolated refuses: a production port, or the real daemon's (#2501).
describe("makeRig: the port draw", () => {
  const realPort = process.env["MEMPALACE_MCP_PORT"];
  afterEach(() => {
    if (realPort === undefined) delete process.env["MEMPALACE_MCP_PORT"];
    else process.env["MEMPALACE_MCP_PORT"] = realPort;
  });

  test("redraws past the production ports, so assertIsolated accepts the rig", async () => {
    delete process.env["MEMPALACE_MCP_PORT"];
    const drawn = [41893, 8021, 52000];
    let calls = 0;
    const rig = await makeRig(async () => drawn[calls++] as number);
    try {
      assert.equal(rig.port, 52000);
      assert.equal(calls, 3, "each refused port is redrawn, none is kept");
      rig.assertIsolated();
    } finally {
      rig.cleanup();
    }
  });

  test("redraws past the real daemon's port when MEMPALACE_MCP_PORT names one", async () => {
    process.env["MEMPALACE_MCP_PORT"] = "52020";
    const drawn = [52020, 52021];
    let calls = 0;
    const rig = await makeRig(async () => drawn[calls++] as number);
    try {
      assert.equal(rig.port, 52021);
      assert.equal(calls, 2, "the real daemon's port is redrawn");
      rig.assertIsolated();
    } finally {
      rig.cleanup();
    }
  });
});
