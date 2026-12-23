// setup-mcp-claude-legacy-seqthink.test.ts — the Claude `mcp` step and the `sequentialthinking` server of
// earlier CrewRig setups (issue #2551, spec 0089 R12): the entry is removed through `claude mcp remove`
// exactly when it is a shipped shape; a failed removal is printed and the run goes on.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import type { StepEnv } from "../lib/setup/descriptor.ts";
import { run } from "../lib/setup/mcp-claude-step.ts";
import type { Harness, HarnessOptions } from "./setup-mcp-claude-gemini-fixtures.ts";
import { harness, PYTHON } from "./setup-mcp-claude-gemini-fixtures.ts";

let h: Harness | undefined;
afterEach(() => h?.cleanup());

function start(options: Partial<HarnessOptions> = {}): Harness {
  h?.cleanup();
  h = harness({ cli: "claude", python: [PYTHON], ...options });
  return h;
}

// Issue #2551: an earlier CrewRig setup registered `sequentialthinking`; a run removes exactly that entry.
const SEQ_PKG = "@modelcontextprotocol/server-sequential-thinking";
const REMOVED = (backup: string): string =>
  `  sequentialthinking: removed the entry an earlier CrewRig setup wrote (backup: ${backup})`;

describe("Claude mcp step: an earlier sequentialthinking entry (issue #2551)", () => {
  /** Writes ~/.claude.json holding `entry` under `sequentialthinking`, as `claude mcp add` stored it. */
  function seed(t: Harness, entry: unknown): string {
    const file = path.join(t.home, ".claude.json");
    fs.writeFileSync(
      file,
      `${JSON.stringify({ mcpServers: { sequentialthinking: entry } }, null, 2)}\n`,
    );
    return file;
  }
  const f3 = (t: Harness) => ({
    type: "stdio",
    command: "node",
    args: [`${t.repo}/scripts/tls-exec.ts`, "npx", "-y", SEQ_PKG],
    env: {},
  });
  const f2 = (t: Harness) => ({
    type: "stdio",
    command: "bash",
    args: [`${t.repo}/scripts/lib/tls-exec.sh`, "npx", "-y", SEQ_PKG],
    env: {},
  });
  const backupOf = (t: Harness): string => {
    const name = fs.readdirSync(t.home).find((n) => n.startsWith(".claude.json.bak."));
    assert.ok(name !== undefined, "a backup of ~/.claude.json exists");
    return path.join(t.home, name);
  };
  /** A spawner that also edits ~/.claude.json on `claude mcp remove`, as the real CLI does. */
  function withRealRemove(t: Harness): StepEnv {
    const file = path.join(t.home, ".claude.json");
    return {
      ...t.env,
      spawn: (argv) => {
        const res = t.env.spawn(argv);
        if (argv[2] === "remove" && res.status === 0) {
          const doc = JSON.parse(fs.readFileSync(file, "utf8")) as {
            mcpServers: Record<string, unknown>;
          };
          delete doc.mcpServers[argv[5] ?? ""];
          fs.writeFileSync(file, JSON.stringify(doc, null, 2));
        }
        return res;
      },
    };
  }
  const removeCalls = (t: Harness): string[] =>
    t.calls.filter((c) => c[2] === "remove").map((c) => c.join(" "));

  for (const [label, shape] of [
    ["F3, the Node wrapper", f3],
    ["F2, the shell wrapper", f2],
  ] as const) {
    it(`${label}: the entry is removed, one line names the backup, a second run prints nothing`, async () => {
      const t = start({ preRegistered: ["sequentialthinking"] });
      seed(t, shape(t));
      const env = withRealRemove(t);

      await run(env);

      assert.deepEqual(removeCalls(t), ["claude mcp remove --scope user sequentialthinking"]);
      const lines = t.out.filter((l) => l.includes("sequentialthinking"));
      assert.deepEqual(lines, [REMOVED(backupOf(t))]);
      assert.equal(t.servers.has("sequentialthinking"), false);

      t.out.length = 0;
      t.calls.length = 0;
      await run(env);

      assert.deepEqual(removeCalls(t), []);
      assert.deepEqual(
        t.out.filter((l) => l.includes("sequentialthinking")),
        [],
      );
    });
  }

  it("a direct npx entry (F1) stays, byte for byte, and nothing is removed", async () => {
    const t = start({ preRegistered: ["sequentialthinking"] });
    const file = seed(t, {
      type: "stdio",
      command: "npx",
      args: ["-y", SEQ_PKG],
      env: {},
    });
    const before = fs.readFileSync(file);

    await run(t.env);

    assert.deepEqual(removeCalls(t), []);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.deepEqual(
      t.out.filter((l) => l.includes("sequentialthinking")),
      [],
    );
  });

  it("a changed F3 entry (an added env member) stays, byte for byte", async () => {
    const t = start({ preRegistered: ["sequentialthinking"] });
    const file = seed(t, { ...f3(t), env: { NODE_OPTIONS: "--x" } });
    const before = fs.readFileSync(file);

    await run(t.env);

    assert.deepEqual(removeCalls(t), []);
    assert.deepEqual(fs.readFileSync(file), before);
    assert.deepEqual(
      t.out.filter((l) => l.includes("sequentialthinking")),
      [],
    );
  });

  it("a changed F3 entry (an added flag) stays", async () => {
    const t = start({ preRegistered: ["sequentialthinking"] });
    const entry = f3(t);
    seed(t, { ...entry, args: [...entry.args, "--verbose"] });

    await run(t.env);

    assert.deepEqual(removeCalls(t), []);
    assert.deepEqual(
      t.out.filter((l) => l.includes("sequentialthinking")),
      [],
    );
  });

  it("claude mcp remove exits 1: the FAILED line is printed and the run completes", async () => {
    // The entry is in ~/.claude.json but not in the fake's registry: `remove` exits 1.
    const t = start();
    seed(t, f3(t));

    await run(t.env);

    assert.ok(
      t.out.includes(
        "  sequentialthinking: FAILED to remove the entry an earlier CrewRig setup wrote — run manually: claude mcp remove --scope user sequentialthinking",
      ),
      t.out.join("\n"),
    );
    assert.ok(!t.out.some((l) => l.includes("removed the entry")));
    assert.deepEqual(t.asked, ["install-settings"]);
    assert.ok(fs.existsSync(path.join(t.home, ".claude", "settings.json")), "the run went on");
  });

  it("an organization declaration of `npx -y PKG` is registered by the run and no removal line is printed", async () => {
    const t = start();
    fs.writeFileSync(
      path.join(t.repo, "mcp-servers.org.json"),
      JSON.stringify({
        mcpServers: {
          sequentialthinking: { transport: "stdio", command: "npx", args: ["-y", SEQ_PKG] },
        },
      }),
    );

    await run(t.env);

    assert.ok(t.out.includes("  sequentialthinking: org declaration registered"), t.out.join("\n"));
    assert.ok(
      t.calls.some(
        (c) =>
          c.join(" ") === `claude mcp add --scope user sequentialthinking -- npx -y ${SEQ_PKG}`,
      ),
      t.calls.map((c) => c.join(" ")).join("\n"),
    );
    assert.deepEqual(removeCalls(t), []);
    assert.ok(!t.out.some((l) => l.includes("removed the entry")));
    assert.ok(!t.out.some((l) => l.includes("framework-managed")));
  });

  it("a fresh run registers nothing and asks no install-seqthink question", async () => {
    const t = start();

    await run(t.env);

    assert.deepEqual([...t.servers.keys()], []);
    assert.ok(!t.asked.includes("install-seqthink"));
    assert.deepEqual(
      t.out.filter((l) => /sequential/i.test(l)),
      [],
    );
  });
});
