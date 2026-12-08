// doctor-shell.test.ts — `task doctor-shell` (issue #2138): the alias parser and the
// interactive-flag rule as pure functions, then the probe and the report end to end against
// a stub `$SHELL` written into a scratch directory (no real shell rc file is read).
//
// - the parser reads the zsh, bash and fish `alias` forms; a later definition wins;
// - a cp, mv or rm alias whose expansion adds -i, -I, -iv or --interactive is flagged;
//   `rm='rm -f'`, `cp='cp -r'`, `mv='mv -v'` and `ls='ls -i'` are not;
// - the report: one warning per hit, one hint, the zsh note, --strict, the unprobeable
//   shells (missing, non-zero with no output, killed by the timeout), Windows, a usage error;
// - the entry runs as a subprocess without any Node.js flag and prints nothing to stderr.
//
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/doctor-shell.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  doctorShell,
  hasInteractiveFlag,
  interactiveAliases,
  isZsh,
  parseAliases,
  probeAliases,
} from "../lib/doctor-shell.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENTRY = path.join(REPO, "scripts", "doctor-shell.ts");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "doctor-shell-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

interface StubOptions {
  /** Exit status after the listing; absent means 0. */
  exit?: number;
  /** Seconds to sleep instead of listing (drives the timeout). */
  sleep?: number;
  /** Write a line to stderr, which the probe must discard. */
  noise?: boolean;
}

/**
 * A stub shell named `name` that answers `-ic alias` with the text of `aliases` and refuses
 * any other arguments with status 3, so a wrong invocation shows up as an unprobeable shell.
 */
function makeShell(name: string, aliases: string, options: StubOptions = {}): string {
  const dir = fs.mkdtempSync(path.join(root, "shell-"));
  const listing = path.join(dir, "aliases.txt");
  fs.writeFileSync(listing, aliases);
  const lines = ["#!/bin/sh", `[ "$1" = "-ic" ] && [ "$2" = "alias" ] || exit 3`];
  if (options.noise === true) lines.push("echo 'stub stderr noise' >&2");
  if (options.sleep !== undefined) lines.push(`exec sleep ${options.sleep}`);
  lines.push(`cat '${listing}'`);
  if (options.exit !== undefined) lines.push(`exit ${options.exit}`);
  const shell = path.join(dir, name);
  fs.writeFileSync(shell, `${lines.join("\n")}\n`, { mode: 0o755 });
  fs.chmodSync(shell, 0o755);
  return shell;
}

async function run(
  argv: string[],
  env: NodeJS.ProcessEnv,
  options: { platform?: NodeJS.Platform; timeoutMs?: number } = {},
): Promise<{ status: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const status = await doctorShell({
    argv,
    env,
    platform: options.platform ?? "darwin",
    io: { out: (line) => out.push(line), err: (line) => err.push(line) },
    timeoutMs: options.timeoutMs,
  });
  return { status, out: out.join("\n"), err: err.join("\n") };
}

describe("parseAliases", () => {
  test("reads the zsh form, the bash form and the fish form", () => {
    const aliases = parseAliases(["cp='cp -i'", "alias mv='mv -I'", "alias rm 'rm -i'"].join("\n"));
    assert.equal(aliases.get("cp"), "cp -i");
    assert.equal(aliases.get("mv"), "mv -I");
    assert.equal(aliases.get("rm"), "rm -i");
  });

  test("unquotes an apostrophe that bash writes as '\\''", () => {
    const aliases = parseAliases("alias ls='ls --color='\\''auto'\\'''");
    assert.equal(aliases.get("ls"), "ls --color='auto'");
  });

  test("keeps an unquoted value as it is printed", () => {
    assert.equal(parseAliases("rmi=rm -i").get("rmi"), "rm -i");
  });

  test("a later definition of a name wins", () => {
    const aliases = parseAliases("cp='cp -i'\ncp='cp -r'");
    assert.equal(aliases.get("cp"), "cp -r");
  });

  test("ignores blank lines and lines without a definition", () => {
    assert.equal(parseAliases("\n   \n").size, 0);
  });
});

describe("hasInteractiveFlag", () => {
  test("flags -i, -I, short clusters containing them and --interactive", () => {
    for (const expansion of [
      "cp -i",
      "rm -I",
      "cp -iv",
      "mv -vi",
      "rm -rfi",
      "cp --interactive",
      "rm --interactive=always",
      "mv --interactive=once",
    ]) {
      assert.equal(hasInteractiveFlag(expansion), true, expansion);
    }
  });

  test("does not flag other short options, long options or operands", () => {
    for (const expansion of [
      "rm -f",
      "cp -r",
      "mv -v",
      "rm -rf",
      "cp -a",
      "mv --verbose",
      "cp --no-clobber",
      "rm --interactive=never",
      "cp -S .bak",
      "rm",
    ]) {
      assert.equal(hasInteractiveFlag(expansion), false, expansion);
    }
  });
});

describe("interactiveAliases", () => {
  test("no false positive for rm='rm -f', cp='cp -r', mv='mv -v' or ls='ls -i'", () => {
    const hits = interactiveAliases(parseAliases("rm='rm -f'\ncp='cp -r'\nmv='mv -v'\nls='ls -i'"));
    assert.deepEqual(hits, []);
  });

  test("reports each cp, mv or rm alias with an interactive flag, in that order", () => {
    const hits = interactiveAliases(parseAliases("rm='rm -I'\ncp='cp -i'\ng='git -i'"));
    assert.deepEqual(hits, [
      { name: "cp", expansion: "cp -i" },
      { name: "rm", expansion: "rm -I" },
    ]);
  });
});

describe("isZsh", () => {
  test("recognises zsh by the basename of the shell path", () => {
    assert.equal(isZsh("/bin/zsh"), true);
    assert.equal(isZsh("zsh"), true);
    assert.equal(isZsh("/bin/bash"), false);
    assert.equal(isZsh("/usr/local/bin/fish"), false);
  });
});

describe("probeAliases", () => {
  test("answers with the listing of a shell that exits 0", async () => {
    const shell = makeShell("zsh", "cp='cp -i'\n");
    const probe = await probeAliases(shell, {});
    assert.deepEqual(probe, { ok: true, output: "cp='cp -i'\n" });
  });

  test("discards stderr of the shell", async () => {
    const shell = makeShell("zsh", "cp='cp -i'\n", { noise: true });
    const probe = await probeAliases(shell, {});
    assert.equal(probe.ok, true);
    assert.equal(probe.ok && probe.output.includes("noise"), false);
  });

  test("a missing shell is unprobeable, not a crash", async () => {
    const probe = await probeAliases(path.join(root, "no-such-shell"), {});
    assert.equal(probe.ok, false);
  });

  test("a non-zero status with no output is unprobeable", async () => {
    const shell = makeShell("zsh", "", { exit: 4 });
    const probe = await probeAliases(shell, {});
    assert.deepEqual(probe, { ok: false, reason: "exited with status 4 and printed nothing" });
  });

  test("a non-zero status that still printed aliases is an answer", async () => {
    const shell = makeShell("zsh", "rm='rm -i'\n", { exit: 1 });
    const probe = await probeAliases(shell, {});
    assert.equal(probe.ok, true);
  });

  test("a shell that outlives the budget is killed and reported", async () => {
    const shell = makeShell("zsh", "", { sleep: 5 });
    const started = Date.now();
    const probe = await probeAliases(shell, {}, 200);
    assert.equal(probe.ok, false);
    assert.equal(probe.ok === false && probe.reason.startsWith("no answer within"), true);
    assert.ok(
      Date.now() - started < 3000,
      "the probe returned after the budget, not after the sleep",
    );
  });
});

describe("doctorShell", () => {
  test("zsh with cp and mv interactive: one warning each, the zsh note, the hint, exit 0", async () => {
    const shell = makeShell("zsh", "cp='cp -i'\nmv='mv -v'\nrm='rm -f'\nls='ls -i'\n");
    const result = await run([], { SHELL: shell });
    assert.equal(result.status, 0);
    assert.match(result.out, /doctor-shell: info: the shell is zsh, which does not word-split/);
    assert.match(result.out, /doctor-shell: warning: cp is aliased to 'cp -i'/);
    assert.doesNotMatch(result.out, /warning: mv/);
    assert.doesNotMatch(result.out, /warning: rm/);
    assert.doesNotMatch(result.out, /warning: ls/);
    assert.match(result.out, /command cp -f/);
    assert.match(result.out, /agent tool shells/);
    assert.equal(result.err, "");
  });

  test("--strict exits 1 when a warning exists", async () => {
    const shell = makeShell("zsh", "rm='rm -i'\n");
    const result = await run(["--strict"], { SHELL: shell });
    assert.equal(result.status, 1);
    assert.match(result.out, /doctor-shell: warning: rm is aliased to 'rm -i'/);
  });

  test("--strict exits 0 when no warning exists", async () => {
    const shell = makeShell("zsh", "rm='rm -f'\n");
    const result = await run(["--strict"], { SHELL: shell });
    assert.equal(result.status, 0);
    assert.match(result.out, /doctor-shell: ok: no cp, mv or rm alias/);
  });

  test("a bash shell gets no zsh note", async () => {
    const shell = makeShell("bash", "alias cp='cp -i'\n");
    const result = await run([], { SHELL: shell });
    assert.equal(result.status, 0);
    assert.doesNotMatch(result.out, /zsh/);
    assert.match(result.out, /warning: cp is aliased to 'cp -i'/);
  });

  test("a fish-style listing is read the same way", async () => {
    const shell = makeShell("fish", "alias mv 'mv -iv'\n");
    const result = await run(["--strict"], { SHELL: shell });
    assert.equal(result.status, 1);
    assert.match(result.out, /doctor-shell: warning: mv is aliased to 'mv -iv'/);
  });

  test("the probe passes exactly `-ic alias`: the stub answers no other invocation", async () => {
    const shell = makeShell("zsh", "cp='cp -i'\n");
    const probe = await probeAliases(shell, {});
    assert.deepEqual(probe, { ok: true, output: "cp='cp -i'\n" });
    const wrong = spawnSync(shell, ["-c", "alias"], { encoding: "utf8" });
    assert.equal(wrong.status, 3);
  });

  test("an unset SHELL is reported and exits 0", async () => {
    const result = await run(["--strict"], {});
    assert.equal(result.status, 0);
    assert.match(result.out, /doctor-shell: info: SHELL is not set/);
  });

  test("a shell that cannot be spawned is reported and exits 0", async () => {
    const result = await run(["--strict"], { SHELL: path.join(root, "no-such-shell") });
    assert.equal(result.status, 0);
    assert.match(result.out, /doctor-shell: info: cannot probe .* nothing to report/);
  });

  test("a shell that times out is reported and exits 0", async () => {
    const shell = makeShell("zsh", "", { sleep: 5 });
    const result = await run(["--strict"], { SHELL: shell }, { timeoutMs: 200 });
    assert.equal(result.status, 0);
    assert.match(result.out, /doctor-shell: info: cannot probe .*no answer within 0\.2 s/);
  });

  test("Windows is not applicable, whatever SHELL holds", async () => {
    const result = await run(
      ["--strict"],
      { SHELL: path.join(root, "never-probed") },
      {
        platform: "win32",
      },
    );
    assert.equal(result.status, 0);
    assert.equal(result.out, "doctor-shell: not applicable on Windows");
  });

  test("an unknown argument is a usage error with exit 2", async () => {
    const result = await run(["--fix"], { SHELL: "/bin/zsh" });
    assert.equal(result.status, 2);
    assert.match(result.err, /unknown argument '--fix'/);
  });
});

describe("the entry point", () => {
  test("runs end to end against a stub shell, silent on stderr, and honours --strict", () => {
    const shell = makeShell("zsh", "cp='cp -i'\n");
    const env = { SHELL: shell, PATH: process.env["PATH"] ?? "" };
    const plain = spawnSync(process.execPath, [ENTRY], { env, encoding: "utf8", timeout: 30_000 });
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout, /doctor-shell: warning: cp is aliased to 'cp -i'/);
    assert.equal(plain.stderr, "");

    const strict = spawnSync(process.execPath, [ENTRY, "--strict"], {
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(strict.status, 1, strict.stderr);
  });
});
