// windows-setup-delta01.ts — the Windows cases of spec 0256, as amended (deviations (m), (n), (q)): with no
// `bash` on PATH the Claude, Gemini, Copilot and Antigravity entries name `node <home>/.crewrig/tls-exec.ts`
// and an earlier Sequential Thinking entry of that form is removed (issue #2551); `tls-exec.ts` exists before
// the first `claude mcp` call (by call order, not by file time); no written entry names `bash`; the Chroma refusal text of
// the shell is gone (the scheduled task itself is a declared gap, see `chromaAndMessages`); the pipx
// guidance is the Windows form. The sandbox PATH holds the `.cmd` stubs, node and System32 only, so a
// `bash` on it would be a harness defect, asserted first.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { answerArgs, CLAUDE_ANSWERS } from "./windows-setup-cases.ts";
import type { Harness, Sandbox } from "./windows-setup-proof.ts";
import { expectStatus, sandboxPath, why } from "./windows-proof-support.ts";

const text = (bytes: Buffer): string => bytes.toString("utf8");
const swap = (...pairs: string[]): string[] =>
  CLAUDE_ANSWERS.filter((a) => !pairs.some((p) => a.startsWith(`${p.split("=")[0]}=`))).concat(
    pairs,
  );

/** A bundle file and the environment that makes the setup offer (and, with the answer, write) the TLS trust file. */
function tlsEnv(sb: Sandbox): Record<string, string> {
  const bundle = path.join(sb.root, "ca-bundle.pem");
  fs.writeFileSync(bundle, "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n");
  return { SSL_CERT_FILE: bundle };
}

function noBashOnPath(h: Harness, sb: Sandbox): void {
  // System32 holds `bash.exe` on a runner (the WSL launcher) and cannot be taken off PATH: what the entries
  // write must not name it, which the cases assert below; only the directories we control are checked here.
  const dirs = sandboxPath(sb.bin)
    .split(path.delimiter)
    .filter((dir) => !/[\\/]system32$/i.test(dir));
  for (const dir of dirs)
    for (const name of ["bash.exe", "bash.cmd", "bash"])
      assert.ok(!fs.existsSync(path.join(dir, name)), `${name} found in ${dir}`);
  void h;
}

/** Every written file that names the wrapper, with its text (not the wrapper's own source). */
function wrapperFiles(h: Harness, sb: Sandbox): Array<[string, string]> {
  return [...h.landed(sb)]
    .map(([rel, bytes]): [string, string] => [rel, text(bytes)])
    .filter(
      ([rel, t]) =>
        t.includes("tls-exec") && !/(^|\/)tls-exec\.ts$/.test(rel.replaceAll("\\", "/")),
    );
}

/** The package of the `sequentialthinking` server that CrewRig no longer registers (issue #2551). */
const SEQ_PKG = "@modelcontextprotocol/server-sequential-thinking";

/** What an earlier CrewRig setup wrote on Windows for `sequentialthinking`: `node <home>\\.crewrig\\tls-exec.ts npx.cmd -y <package>`. */
function earlierEntry(sb: Sandbox, cli: "claude" | "gemini" | "copilot" | "antigravity"): object {
  const args = [path.join(sb.home, ".crewrig", "tls-exec.ts"), "npx.cmd", "-y", SEQ_PKG];
  if (cli === "claude") return { type: "stdio", command: "node", args, env: {} };
  if (cli === "copilot") return { type: "stdio", command: "node", args };
  return { command: "node", args };
}

function seedServers(sb: Sandbox, rel: string, entry: object): void {
  const file = path.join(sb.home, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { sequentialthinking: entry } }, null, 2));
}

function claudeEntries(h: Harness): void {
  h.check(
    "Claude: no Sequential Thinking registration; an earlier node tls-exec.ts entry is removed",
    () => {
      const sb = h.sandbox();
      noBashOnPath(h, sb);
      seedServers(sb, ".claude.json", earlierEntry(sb, "claude"));
      const marker = path.join(sb.calls, "claude.wrapper");
      const wrapperAt = path.join("%USERPROFILE%", ".crewrig", "tls-exec.ts");
      h.stub(
        sb,
        "claude",
        [
          `if exist "${wrapperAt}" >>"${marker}" echo present`,
          `if not exist "${wrapperAt}" >>"${marker}" echo absent`,
        ].join("\n"),
      );
      const res = h.run(sb, "claude", answerArgs(swap("tls-delegation=yes")), {
        env: tlsEnv(sb),
      });
      expectStatus(res, 0);
      const wrapper = path.join(sb.home, ".crewrig", "tls-exec.ts");
      assert.ok(fs.existsSync(wrapper), "tls-exec.ts is not installed");
      const calls = h.calls(sb, "claude");
      assert.ok(
        calls.includes("mcp remove --scope user sequentialthinking"),
        why(res, `the earlier entry was not removed: ${calls.join(" | ")}`),
      );
      assert.match(
        res.out,
        /sequentialthinking: removed the entry an earlier CrewRig setup wrote \(backup: /,
        why(res, "the removal line is missing"),
      );
      const add = calls.filter((l) => /^mcp add\b/.test(l));
      for (const line of add) {
        assert.ok(!/sequential/i.test(line), `Sequential Thinking was registered: ${line}`);
        assert.ok(!/\bbash\b|tls-exec\.sh/.test(line), `an entry names bash: ${line}`);
      }
      // Order by call order, never by mtime: the stub noted, at each call, whether the wrapper existed.
      const seen = h.calls(sb, "claude.wrapper");
      assert.equal(
        seen.length,
        calls.length,
        `call log and wrapper log differ: ${calls.length} vs ${seen.length}`,
      );
      const first = calls.findIndex((l) => /^mcp (add|remove)\b/.test(l));
      assert.ok(first >= 0, "no `claude mcp` call to order against");
      assert.equal(
        seen[first],
        "present",
        `tls-exec.ts was not installed at the first \`claude mcp\` call: ${calls[first]}`,
      );
    },
  );
}

function fileEntries(
  h: Harness,
  cli: "gemini" | "copilot" | "antigravity",
  answers: string[],
): void {
  h.check(
    `${cli}: no Sequential Thinking entry is written; an earlier node tls-exec.ts entry is removed`,
    () => {
      const sb = h.sandbox();
      noBashOnPath(h, sb);
      const config = {
        gemini: ".gemini/settings.json",
        copilot: ".copilot/mcp-config.json",
        antigravity: ".gemini/config/mcp_config.json",
      }[cli];
      seedServers(sb, config, earlierEntry(sb, cli));
      const res = h.run(sb, cli, answerArgs(answers), { env: tlsEnv(sb) });
      expectStatus(res, 0);
      assert.ok(
        fs.existsSync(path.join(sb.home, ".crewrig", "tls-exec.ts")),
        why(res, "tls-exec.ts is not installed"),
      );
      assert.match(
        res.out,
        /sequentialthinking: removed the entry an earlier CrewRig setup wrote \(backup: /,
        why(res, "the removal line is missing"),
      );
      const written = fs.readFileSync(path.join(sb.home, config), "utf8");
      assert.ok(!written.includes("sequential-thinking"), `${config} still names the server`);
      for (const [rel, body] of h.landed(sb)) {
        if (/(^|[\\/])tls-exec\.ts$/.test(rel)) continue; // the wrapper's own source, not an entry
        assert.ok(!/"bash(\.exe)?"|tls-exec\.sh/.test(text(body)), `${rel} names bash`);
      }
    },
  );
}

/**
 * (q) is exercised: the sandbox has no pipx, so the offer prints the guidance. (n) is NOT exercisable
 * from this job and says so: the Chroma step runs only when a MemPalace interpreter is detected, and
 * (1) the detector spawns the interpreter with no shell, which Node refuses for a `.cmd` stub
 * (`EINVAL`), so only a real `.exe` would do; (2) on win32 `executableFor` runs
 * `%SystemRoot%\\System32\\schtasks.exe` whatever PATH says (the PATH and bin-dir seams are POSIX
 * only), so a recording `schtasks.cmd` is never called and the real Task Scheduler would be driven
 * under the fixed leaf `mempalace-chroma-server`. The scheduled-task install and its rollback are
 * proved by setup-chroma-install-win.test.ts (injected backend) and by the service-windows suites
 * (real schtasks, throwaway leaf). What this job still asserts is the shell's refusal text is gone.
 */
function chromaAndMessages(h: Harness): void {
  h.check("pipx guidance is the Windows form (q)", () => {
    const sb = h.sandbox();
    const res = h.run(sb, "claude", answerArgs(swap("mempalace-install=yes")));
    expectStatus(res, 0);
    if (!/pipx not found/.test(res.out))
      return h.notExercised("(q) pipx guidance", "the run did not reach the MemPalace offer", {
        required: true,
      });
    assert.match(res.out, /scoop install pipx/, why(res, "expected the Windows pipx line"));
    assert.doesNotMatch(res.out, /brew install|python3 -m pip/, why(res, "a POSIX guidance line"));
  });
  h.check("Chroma daemon is not refused as an unsupported OS (n)", () => {
    const sb = h.sandbox();
    const res = h.run(sb, "claude", answerArgs(CLAUDE_ANSWERS));
    expectStatus(res, 0);
    // The refusal text can only be absent from a run that REACHED the Chroma step: its header is the
    // first line the installer prints. A run that never got there proves nothing about the text, so
    // it asserts nothing and reports the step as not exercised (i1-F23).
    if (/Installing shared ChromaDB HTTP daemon supervisor/.test(res.out))
      assert.doesNotMatch(
        res.out + res.err,
        /unsupported OS/,
        why(res, "the shell's Windows message survived"),
      );
    else
      h.notExercised(
        "(n) no unsupported-OS refusal",
        "the run did not reach the Chroma step (no MemPalace interpreter detected)",
      );
    h.notExercised(
      "(n) scheduled task and rollback",
      "not reachable here: no `.cmd` interpreter stub can be detected (Node refuses to spawn it) and " +
        "schtasks resolves to System32 whatever PATH holds; covered by setup-chroma-install-win.test.ts",
    );
  });
}

export function runDelta01(h: Harness): void {
  claudeEntries(h);
  fileEntries(
    h,
    "gemini",
    CLAUDE_ANSWERS.filter((a) => !/^install-settings=/.test(a)).concat("tls-delegation=yes"),
  );
  fileEntries(
    h,
    "copilot",
    CLAUDE_ANSWERS.filter((a) => !/^(legacy-mcp-removal|install-settings|profile-method)=/.test(a))
      .concat("tls-delegation=yes")
      .filter((a, i, all) => all.lastIndexOf(a) === i && !(a === "tls-delegation=no")),
  );
  fileEntries(
    h,
    "antigravity",
    CLAUDE_ANSWERS.filter((a) => !/^(legacy-mcp-removal|install-settings)=/.test(a))
      .concat("tls-delegation=yes")
      .filter((a) => a !== "tls-delegation=no"),
  );
  chromaAndMessages(h);
}
