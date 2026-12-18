// doctor-shell.ts — the logic of `task doctor-shell`, or `node crewrig machine doctor-shell` in an
// organization repository (issue #2138). It reads the aliases of
// the user's shell the way an agent's tool shell inherits them and flags each cp, mv or rm
// alias whose expansion adds an interactive flag (-i, -I, --interactive): such an alias
// prompts, and an agent cannot answer the prompt. The probe runs `$SHELL -ic alias` with stdin
// closed and stderr discarded, and sends nothing anywhere. It only reads; it never unaliases.

import { spawn } from "node:child_process";
import path from "node:path";

import { commandForm, isCheckout } from "./runtime-command.ts";

export const PROBE_TIMEOUT_MS = 10_000;

const WATCHED = ["cp", "mv", "rm"] as const;

const USAGE = [
  `Usage: ${commandForm("doctor-shell")} [--strict]`,
  "  Probe the aliases of $SHELL (`$SHELL -ic alias`) and flag each cp, mv or rm alias",
  "  whose expansion adds an interactive flag.",
  "  --strict  exit 1 when a warning exists (default: exit 0)",
].join("\n");

// The archive ships no docs/agent-shell-environment.md, so an archive's hint stops at the rule (spec 0319 R11).
const HINT = [
  "doctor-shell: hint: agent tool shells inherit these aliases, so an agent's cp, mv or rm",
  "may stop to prompt. Call `command cp -f`, `command mv -f` or `command rm -f` instead, and",
  "guard the aliases in your shell rc so they apply to interactive use only" +
    (isCheckout() ? " (docs/agent-shell-environment.md)." : "."),
].join(" ");

export type ProbeResult =
  | { readonly ok: true; readonly output: string }
  | { readonly ok: false; readonly reason: string };

export interface AliasHit {
  readonly name: (typeof WATCHED)[number];
  readonly expansion: string;
}

export interface DoctorShellOptions {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  io: { out: (line: string) => void; err: (line: string) => void };
  /** Test seam: the probe's time budget in milliseconds. */
  timeoutMs?: number;
}

// Bash and zsh print `cp='cp -i'` (zsh) or `alias cp='cp -i'` (bash); fish prints
// `alias cp 'cp -i'`. The name is the first word, the value is the rest of the line.
const ALIAS_LINE = /^(?:alias\s+(?:--\s+)?)?([^\s='"]+)(?:=|\s+)(.*)$/;

/** Parse the output of `alias` into name -> expansion; a later definition of a name wins. */
export function parseAliases(text: string): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = ALIAS_LINE.exec(line.trim());
    if (match === null) continue;
    const name = match[1];
    const raw = match[2];
    if (name === undefined || raw === undefined) continue;
    aliases.set(name, unquote(raw));
  }
  return aliases;
}

function unquote(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    // bash closes and reopens the quote around an embedded apostrophe: '\''
    return value.slice(1, -1).replace(/'\\''/g, "'");
  }
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
  }
  return value;
}

/**
 * True when an expansion carries an interactive flag: `--interactive`, or a short option
 * cluster that contains `i` or `I` (`-i`, `-I`, `-iv`, `-vi`). Other short letters, long
 * options and operands such as `cp -r` or `mv -v` are not interactive.
 */
export function hasInteractiveFlag(expansion: string): boolean {
  return expansion.split(/\s+/).some((token) => {
    if (
      token === "--interactive" ||
      token === "--interactive=always" ||
      token === "--interactive=once"
    ) {
      return true;
    }
    return /^-[A-Za-z]+$/.test(token) && /[iI]/.test(token);
  });
}

/** The cp, mv and rm aliases whose expansion adds an interactive flag, in that order. */
export function interactiveAliases(aliases: ReadonlyMap<string, string>): AliasHit[] {
  const hits: AliasHit[] = [];
  for (const name of WATCHED) {
    const expansion = aliases.get(name);
    if (expansion !== undefined && hasInteractiveFlag(expansion)) hits.push({ name, expansion });
  }
  return hits;
}

/** True when the shell is zsh, which does not word-split unquoted variables. */
export function isZsh(shell: string): boolean {
  return path.basename(shell).replace(/\.exe$/i, "") === "zsh";
}

/**
 * Run `shell -ic alias` with stdin closed and stderr discarded. A probe that cannot answer
 * (spawn error, timeout, a signal, or a non-zero status with no output) is reported as such;
 * a zero status, or a non-zero status that still printed aliases, is an answer.
 */
export function probeAliases(
  shell: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    let settled = false;
    let output = "";
    const settle = (result: ProbeResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(shell, ["-ic", "alias"], { env, stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      child.stdout.destroy();
      settle({ ok: false, reason: `no answer within ${timeoutMs / 1000} s` });
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", (error: Error) => settle({ ok: false, reason: error.message }));
    child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
      if (signal !== null) return settle({ ok: false, reason: `killed by ${signal}` });
      if (code === 0 || output.trim() !== "") return settle({ ok: true, output });
      settle({ ok: false, reason: `exited with status ${code} and printed nothing` });
    });
  });
}

type Args = { readonly help: boolean; readonly strict: boolean; readonly unknown?: string };

function parseArgs(argv: readonly string[]): Args {
  let help = false;
  let strict = false;
  for (const arg of argv) {
    if (arg === "--strict") strict = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else return { help, strict, unknown: arg };
  }
  return { help, strict };
}

/** Print the report; resolves to the exit status (0, 1 under --strict with a warning, 2 usage). */
export async function doctorShell(o: DoctorShellOptions): Promise<number> {
  const args = parseArgs(o.argv);
  if (args.unknown !== undefined) {
    o.io.err(`doctor-shell: unknown argument '${args.unknown}'`);
    o.io.err(USAGE);
    return 2;
  }
  if (args.help) {
    o.io.out(USAGE);
    return 0;
  }
  if (o.platform === "win32") {
    o.io.out("doctor-shell: not applicable on Windows");
    return 0;
  }
  const shell = o.env["SHELL"] ?? "";
  if (shell === "") {
    o.io.out(
      "doctor-shell: info: SHELL is not set, so there is no shell to probe; nothing to report",
    );
    return 0;
  }
  const probe = await probeAliases(shell, o.env, o.timeoutMs);
  if (!probe.ok) {
    o.io.out(`doctor-shell: info: cannot probe ${shell} (${probe.reason}); nothing to report`);
    return 0;
  }
  if (isZsh(shell)) {
    o.io.out(
      "doctor-shell: info: the shell is zsh, which does not word-split unquoted variables; quote them, use arrays or `while read`",
    );
  }
  const hits = interactiveAliases(parseAliases(probe.output));
  for (const hit of hits) {
    o.io.out(`doctor-shell: warning: ${hit.name} is aliased to '${hit.expansion}'`);
  }
  if (hits.length === 0) {
    o.io.out(`doctor-shell: ok: no cp, mv or rm alias in ${shell} adds an interactive flag`);
    return 0;
  }
  o.io.out(HINT);
  return args.strict ? 1 : 0;
}
