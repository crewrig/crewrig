// status-chroma-definition.test.ts — scripts/lib/service/status-report.ts `chromaDefinitionSection` and its
// wiring in mcp-status.ts (issue #2382): a ChromaDB supervisor definition that runs an interpreter which no
// longer exists is DRIFTED, names the repair command and makes the status exit 1.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { serviceNames } from "../lib/service/names.ts";
import { plistPathFor } from "../lib/service/launchd.ts";
import { unitPathFor } from "../lib/service/systemd.ts";
import { chromaDefinitionSection } from "../lib/service/status-report.ts";
import { plantToken } from "./lib/mcp-daemon-rig.ts";
import { newHome, runEntry, standIn, ENTRIES } from "./lib/status-mcp-fixture.ts";

const TOKEN = "crewrig-chroma-status-bearer-0123456789abcdef";

const names = serviceNames("chroma", {});

/** Write the ChromaDB definition of `platform` under `home`, running `program`. */
function plant(home: string, platform: "darwin" | "linux", program: string): void {
  const file = platform === "darwin" ? plistPathFor(names, home) : unitPathFor(names, home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    platform === "darwin"
      ? `<dict><key>ProgramArguments</key><array><string>${program}</string></array></dict>`
      : `[Service]\nExecStart=${program} /x/tls-exec.ts run\n`,
  );
}

function section(home: string, platform: "darwin" | "linux"): { rc: number; lines: string[] } {
  const lines: string[] = [];
  const rc = chromaDefinitionSection({ env: {}, home, platform, write: (l) => void lines.push(l) });
  return { rc, lines };
}

for (const platform of ["darwin", "linux"] as const) {
  describe(`chromaDefinitionSection, ${platform} definition`, () => {
    test("regression #2382: a removed interpreter is DRIFTED, names the repair command, contributes 1", () => {
      const home = newHome(`chroma-def-${platform}`);
      plant(home, platform, "/removed/nvm/node");

      const { rc, lines } = section(home, platform);

      assert.equal(rc, 1);
      const text = lines.join("\n");
      assert.match(text, new RegExp(`chroma-server: ${names.label} \\*\\*\\* DRIFTED \\*\\*\\*`));
      assert.match(text, /runs \/removed\/nvm\/node, which no longer exists/);
      assert.match(text, /node .*scripts\/switch-mempalace-http\.ts/);
    });

    test("an interpreter that exists prints nothing and contributes 0", () => {
      const home = newHome(`chroma-ok-${platform}`);
      plant(home, platform, process.execPath);

      assert.deepEqual(section(home, platform), { rc: 0, lines: [] });
    });

    test("no definition on disk prints nothing and contributes 0", () => {
      assert.deepEqual(section(newHome(`chroma-none-${platform}`), platform), { rc: 0, lines: [] });
    });
  });
}

describe(
  "status-mcp-server with a stale ChromaDB definition",
  { skip: process.platform === "win32" },
  () => {
    const [, entry] = ENTRIES[0] ?? [];
    const platform: "darwin" | "linux" = process.platform === "darwin" ? "darwin" : "linux";

    test("a healthy daemon still exits 1 and prints the chroma DRIFTED block; a present interpreter does not", async () => {
      const home = newHome("chroma-status");
      const s = await standIn(401, undefined, { token: TOKEN });
      plantToken(home, TOKEN);
      const launcher = path.join(home, "launcher.sh");
      fs.writeFileSync(launcher, "#!/usr/bin/env bash\nexit 0\n");
      const env = {
        MEMPALACE_MCP_HOST: "127.0.0.1",
        MEMPALACE_MCP_PORT: String(s.port),
        MEMPALACE_MCP_LAUNCHER_PATH: launcher,
        MEMPALACE_MCP_LISTENER_PID: "7",
        MEMPALACE_MCP_EXPECTED_PID: "7",
      };
      try {
        assert.ok(entry);
        plant(home, platform, process.execPath);
        const clean = await runEntry(entry, "status-mcp-server", home, env);
        assert.doesNotMatch(clean.out, /chroma-server:/);
        assert.equal(clean.status, 0, clean.out);

        plant(home, platform, "/removed/nvm/node");
        const stale = await runEntry(entry, "status-mcp-server", home, env);
        assert.equal(stale.status, 1, stale.out);
        assert.match(stale.out, /chroma-server: .*\*\*\* DRIFTED \*\*\*/);
        assert.match(stale.out, /scripts\/switch-mempalace-http\.ts/);
      } finally {
        await s.close();
      }
    });
  },
);
