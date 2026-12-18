// service-launchd-reload.test.ts — scripts/lib/service/launchd.ts install() on a LOADED agent (issue #2382):
// a stale program is booted out and booted in again, the exact launchctl call sequence is asserted so the
// former "already loaded — skipping load." behaviour fails visibly. A recording fake launchctl; POSIX only.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setExecutableOverride } from "../lib/service/exec.ts";
import { createBackend } from "../lib/service/launchd.ts";
import { serviceNames } from "../lib/service/names.ts";

const names = serviceNames("mcp", {});
const label = names.label;
const FAKE = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/calls.log"
verb="$1"
[ -f "$FAKE_DIR/out.$verb" ] && cat "$FAKE_DIR/out.$verb"
[ -f "$FAKE_DIR/fail.$verb" ] && exit 1
exit 0
`;

let dir = "";
let saved: string | undefined;
const uid = process.getuid?.() ?? 0;
const target = (): string => `gui/${uid}/${label}`;
const set = (name: string, body = ""): void => writeFileSync(path.join(dir, name), body);
const plistPath = (): string => path.join(dir, "a.plist");
const calls = (): string[] =>
  existsSync(path.join(dir, "calls.log"))
    ? readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n")
    : [];
const writePlist = (program: string): void =>
  set(
    "a.plist",
    `<dict><key>ProgramArguments</key><array><string>${program}</string></array></dict>`,
  );
const printing = (program: string): void =>
  set("out.print", `${target()} = {\n\tprogram = ${program}\n}\n`);
const install = () => createBackend(dir).install(names, { definitionPath: plistPath() });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "launchd-reload-"));
  saved = process.env["FAKE_DIR"];
  process.env["FAKE_DIR"] = dir;
  const file = path.join(dir, "launchctl");
  writeFileSync(file, FAKE);
  chmodSync(file, 0o755);
  setExecutableOverride("launchctl", file);
  set("out.list", `123\t0\t${label}\n`);
});
afterEach(() => {
  setExecutableOverride("launchctl", null);
  if (saved === undefined) delete process.env["FAKE_DIR"];
  else process.env["FAKE_DIR"] = saved;
  rmSync(dir, { recursive: true, force: true });
});

describe("launchd install of a loaded agent", { skip: process.platform === "win32" }, () => {
  it("regression #2382: a held program that differs from the definition is booted out then booted in", () => {
    writePlist(process.execPath);
    printing("/removed/old/node");

    const out = install();

    assert.deepEqual(calls(), [
      "list",
      `print ${target()}`,
      `bootout ${target()}`,
      `bootstrap gui/${uid} ${plistPath()}`,
    ]);
    assert.deepEqual(out, {
      ok: true,
      detail: `  Reloaded stale launchd agent: ${label} (launchd held /removed/old/node; the definition runs ${process.execPath})`,
    });
  });

  it("an identical held program is kept: no bootout, no bootstrap", () => {
    writePlist(process.execPath);
    printing(process.execPath);

    assert.deepEqual(install(), {
      ok: true,
      detail: "  launchd agent already loaded — skipping load.",
    });
    assert.deepEqual(calls(), ["list", `print ${target()}`]);
  });

  it("a held program that differs is reloaded even though both programs exist", () => {
    writePlist(process.execPath);
    printing(process.argv[1] ?? "/bin/sh");

    install();

    assert.ok(calls().some((c) => c.startsWith("bootout ")));
  });

  it("print yields nothing: reloaded when the definition's program is gone, kept when it exists", () => {
    writePlist("/gone/node");
    install();
    assert.deepEqual(calls().slice(1), [
      `print ${target()}`,
      `bootout ${target()}`,
      `bootstrap gui/${uid} ${plistPath()}`,
    ]);
    rmSync(path.join(dir, "calls.log"));

    writePlist(process.execPath);
    assert.equal(install().ok, true);
    assert.deepEqual(calls(), ["list", `print ${target()}`]);
  });

  it("an unreadable definition keeps the loaded agent", () => {
    printing("/old/node");
    const out = createBackend(dir).install(names, { definitionPath: path.join(dir, "none.plist") });
    assert.equal(out.ok, true);
    assert.deepEqual(calls(), ["list", `print ${target()}`]);
  });

  it("a failing bootstrap is retried, then reported; a failing bootout does not stop it", () => {
    writePlist(process.execPath);
    printing("/old/node");
    set("fail.bootstrap");
    set("fail.bootout");

    assert.deepEqual(install(), { ok: false, reason: "  ERROR: launchctl bootstrap failed." });
    const boot = `bootstrap gui/${uid} ${plistPath()}`;
    assert.deepEqual(calls().slice(-4), [`bootout ${target()}`, boot, boot, boot]);
  });
});
