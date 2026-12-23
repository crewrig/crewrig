// setup-mcp-agy-legacy-seqthink.test.ts — the Antigravity `mcp` step and the `sequentialthinking` server of
// earlier CrewRig setups (issue #2551, spec 0089 R12): the entry is removed exactly when it is a shipped shape.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { entries, go, posix, repo, seed, target } from "./lib/setup-mcp-agy-rig.ts";

// Issue #2551: an earlier CrewRig setup wrote `sequentialthinking`; a run removes exactly that entry.
const SEQ_PKG = "@modelcontextprotocol/server-sequential-thinking";
const REMOVED =
  /^ {2}sequentialthinking: removed the entry an earlier CrewRig setup wrote \(backup: (.+)\)$/gm;

describe("antigravity mcp step: an earlier sequentialthinking entry", { skip: !posix }, () => {
  const f3 = (): unknown => ({
    command: "node",
    args: [path.join(repo, "scripts/tls-exec.ts"), "npx", "-y", SEQ_PKG],
  });
  const f2 = (): unknown => ({
    command: "bash",
    args: [path.join(repo, "scripts/lib/tls-exec.sh"), "npx", "-y", SEQ_PKG],
  });
  const seedEntry = (entry: unknown): string => {
    const body = `${JSON.stringify(
      {
        mcpServers: {
          "operator-tool": { command: "op" },
          sequentialthinking: entry,
        },
      },
      null,
      2,
    )}\n`;
    seed(".gemini/config/mcp_config.json", body);
    return body;
  };
  const removedLines = (out: string): string[] => [...out.matchAll(REMOVED)].map((m) => m[1] ?? "");
  const backups = (): string[] =>
    fs.readdirSync(path.dirname(target())).filter((f) => f.includes(".bak."));

  for (const [label, entry] of [
    ["F3, the Node wrapper", f3],
    ["F2, the shell wrapper", f2],
  ] as const) {
    it(`${label}: removed, one line names the backup, a second run prints nothing`, async () => {
      const original = seedEntry(entry());

      const first = await go();

      assert.equal(first.status, 0);
      assert.deepEqual(Object.keys(entries()).sort(), ["mempalace", "operator-tool"]);
      const named = removedLines(first.out);
      assert.equal(named.length, 1);
      const [backup] = backups();
      assert.ok(backup !== undefined);
      // The run output is normalised: `<HOME>` and `<STAMP>` stand for the home and the backup's timestamp.
      assert.match(named[0] ?? "", /^<HOME>\/\.gemini\/config\/mcp_config\.json\.bak\.<STAMP>$/);
      assert.match(backup, /^mcp_config\.json\.bak\./);
      assert.equal(fs.readFileSync(path.join(path.dirname(target()), backup), "utf8"), original);
      assert.ok(!first.out.includes("framework-managed"));

      const second = await go();

      assert.deepEqual(removedLines(second.out), []);
      assert.ok(!/sequentialthinking/.test(second.out));
    });
  }

  it("a direct npx entry (F1) stays, byte for byte", async () => {
    const f1 = { command: "npx", args: ["-y", SEQ_PKG] };
    seedEntry(f1);

    const r = await go();

    assert.equal(JSON.stringify(entries()["sequentialthinking"]), JSON.stringify(f1));
    assert.deepEqual(removedLines(r.out), []);
    assert.ok(!/sequentialthinking/.test(r.out));
  });

  it("a changed F3 entry (an added env member) stays, byte for byte", async () => {
    const changed = { ...(f3() as object), env: { NODE_OPTIONS: "--x" } };
    seedEntry(changed);

    const r = await go();

    assert.equal(JSON.stringify(entries()["sequentialthinking"]), JSON.stringify(changed));
    assert.deepEqual(removedLines(r.out), []);
  });

  it("a changed F3 entry (an added flag) stays, byte for byte", async () => {
    const base = f3() as { command: string; args: string[] };
    const changed = { ...base, args: [...base.args, "--verbose"] };
    seedEntry(changed);

    const r = await go();

    assert.equal(JSON.stringify(entries()["sequentialthinking"]), JSON.stringify(changed));
    assert.deepEqual(removedLines(r.out), []);
  });

  it("--answer install-seqthink=no is reported as a question that was not asked; =maybe is a usage error", async () => {
    const asked = await go({ argv: ["--answer", "install-seqthink=no"] });

    assert.equal(asked.status, 0);
    assert.equal(
      asked.err,
      "Warning: --answer given for a question that was not asked: install-seqthink\n",
    );
    assert.deepEqual(Object.keys(entries()), ["mempalace"]);

    const maybe = await go({ argv: ["--answer", "install-seqthink=maybe"] });

    assert.equal(maybe.status, 2);
    assert.match(maybe.err, /^Error: .*'maybe' is not one of: yes, no/);
  });

  it("an organization declaration of the package is written and no removal line is printed", async () => {
    fs.writeFileSync(
      path.join(repo, "mcp-servers.org.json"),
      JSON.stringify({
        mcpServers: {
          sequentialthinking: {
            transport: "stdio",
            command: "npx",
            args: ["-y", SEQ_PKG],
          },
        },
      }),
    );

    const r = await go();

    assert.deepEqual(entries()["sequentialthinking"], {
      command: "npx",
      args: ["-y", SEQ_PKG],
    });
    assert.deepEqual(removedLines(r.out), []);
    assert.ok(!r.out.includes("framework-managed"));
  });
});
