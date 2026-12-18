// tls-detect.ts — where the custom-CA bundle is and whether the environment needs one (spec 0256
// requirement 18). A TypeScript twin of `_tls_candidate_ca` and `detect_custom_tls_context` in
// scripts/lib/tls-delegation.sh: the same variables, the same order, the same file tests. The file
// system is reached through two small injected functions so tests pass fakes; the defaults use
// `node:fs`. Nothing here reads `process.env`: the environment is an argument.

import fs from "node:fs";
import path from "node:path";

import type { Env } from "../extension/types.ts";
import { escapeControl } from "../escape-control.ts";

/** The file system questions detection asks. */
export interface TlsFs {
  /** `[ -f path ]`: a regular file, following links. */
  isFile(path: string): boolean;
  /** `ls -A dir`: the entries of a directory (dot files included), or `undefined` when it is not a readable directory. */
  readdir(dir: string): readonly string[] | undefined;
  /**
   * Whether the user may read the file (a permission check; the content is never read). A fake that leaves it out
   * counts every regular file as readable.
   */
  isReadable?(path: string): boolean;
}

export const defaultTlsFs: TlsFs = {
  isFile(path: string): boolean {
    try {
      return fs.statSync(path).isFile();
    } catch {
      return false;
    }
  },
  readdir(dir: string): readonly string[] | undefined {
    try {
      return fs.readdirSync(dir);
    } catch {
      return undefined;
    }
  },
  isReadable(path: string): boolean {
    try {
      fs.accessSync(path, fs.constants.R_OK);
      return true;
    } catch {
      return false;
    }
  },
};

/** The variables that may already name a bundle, in the shell's order (the user's own values first, then the overrides). */
export const BUNDLE_VARIABLES: readonly string[] = [
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "NODE_EXTRA_CA_CERTS",
  "GIT_SSL_CAINFO",
  "CURL_CA_BUNDLE",
  "PIP_CERT",
  "TLS_DELEGATION_CA",
  "CREWRIG_TLS_CA",
];

/** The operating-system consolidated bundles (Debian, RHEL, macOS), in the shell's order. */
export const OS_BUNDLES: readonly string[] = [
  "/etc/ssl/certs/ca-certificates.crt",
  "/etc/pki/tls/certs/ca-bundle.crt",
  "/etc/ssl/cert.pem",
];

/** The variables whose presence marks a custom-trust context, in the shell's order. */
export const CONTEXT_VARIABLES: readonly string[] = [
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "PIP_CERT",
  "GIT_SSL_CAINFO",
  "CURL_CA_BUNDLE",
  "UV_SYSTEM_CERTS",
  "UV_NATIVE_TLS",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "CREWRIG_TLS_CA",
  "TLS_DELEGATION_CA",
];

/** The directories where an administrator adds a CA: non-default by construction. */
export const ANCHOR_DIRECTORIES: readonly string[] = [
  "/usr/local/share/ca-certificates",
  "/etc/pki/ca-trust/source/anchors",
];

/** The resolved bundle path (first hit wins: a set variable that is a file, then an OS bundle), or `undefined`. */
export function candidateCa(env: Env, isFile: (path: string) => boolean): string | undefined {
  for (const name of BUNDLE_VARIABLES) {
    const value = env[name];
    if (typeof value === "string" && value !== "" && isFile(value)) return value;
  }
  return OS_BUNDLES.find((bundle) => isFile(bundle));
}

/** True when the environment looks like it needs custom trust: a signal variable set, or a non-empty anchors directory. */
export function detectCustomTlsContext(
  env: Env,
  readdir: (dir: string) => readonly string[] | undefined,
): boolean {
  for (const name of CONTEXT_VARIABLES) {
    const value = env[name];
    if (typeof value === "string" && value !== "") return true;
  }
  return ANCHOR_DIRECTORIES.some((dir) => (readdir(dir)?.length ?? 0) > 0);
}

/** The variable that names a custom-CA bundle explicitly (runbook custom-ca-tls-trust.md). */
export const TLS_CA_VARIABLE = "CREWRIG_TLS_CA";

/** The bidirectional and line-separating controls that a terminal may reorder or split a line on (spec 0319 R8). */
function isBidiOrSeparator(code: number): boolean {
  return (
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** Whether a character may not appear in the value: C0, DEL, C1 or a bidirectional or line-separating control. */
function isForbidden(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || isBidiOrSeparator(code);
}

/** `text` on one line for a message: every control written as `\xNN`, every bidirectional control as `\uNNNN`. */
export function escapeForMessage(text: string): string {
  let out = "";
  for (const char of escapeControl(text)) {
    const code = char.codePointAt(0) ?? 0;
    out += isBidiOrSeparator(code) ? `\\u${code.toString(16).padStart(4, "0")}` : char;
  }
  return out;
}

/** Whether `value` is absolute in either path syntax, so the verdict does not depend on the host platform. */
function isAbsolutePath(value: string): boolean {
  return path.posix.isAbsolute(value) || path.win32.isAbsolute(value);
}

/** What is wrong with the value of `CREWRIG_TLS_CA`, or `undefined` when it may be used as a path. */
export type TlsCaDefect = "form" | "relative" | "unreadable";

/**
 * Validate the value of `CREWRIG_TLS_CA` (spec 0319 R10, spec 0315 R52): a non-empty string with no control or
 * bidirectional character, written as an absolute path, that names a regular file the user can read. A relative path
 * is refused because the trust file is sourced later from another working directory, where it no longer names the
 * file. The value is only ever treated as a path: the file is checked by `stat` and `access`, never opened or read.
 * An empty value counts as unset.
 */
export function tlsCaDefect(value: string, tlsFs: TlsFs): TlsCaDefect | undefined {
  if (Array.from(value).some(isForbidden)) return "form";
  if (!isAbsolutePath(value)) return "relative";
  if (!tlsFs.isFile(value)) return "unreadable";
  if (tlsFs.isReadable !== undefined && !tlsFs.isReadable(value)) return "unreadable";
  return undefined;
}

/** The one warning line for a defective `CREWRIG_TLS_CA`: names the variable and the defect, never a file's content. */
export function tlsCaWarning(value: string, defect: TlsCaDefect): string {
  const shown = escapeForMessage(value);
  const reason = {
    form: "the value holds a control or bidirectional character",
    relative:
      "the value is a relative path, which would not resolve once the trust file is read from another directory; use an absolute path",
    unreadable: "the file cannot be read, it is missing, not a regular file or not readable",
  }[defect];
  return `warning: ${TLS_CA_VARIABLE} ignored: ${reason} (value: ${shown})`;
}

/**
 * The environment the TLS step reads: `env` itself when `CREWRIG_TLS_CA` is unset, empty or usable, else a copy without
 * it, after one warning through `warn`. The variable stays in the process environment; only the step ignores it.
 */
export function withValidTlsCa(env: Env, tlsFs: TlsFs, warn: (line: string) => void): Env {
  const value = env[TLS_CA_VARIABLE];
  if (typeof value !== "string" || value === "") return env;
  const defect = tlsCaDefect(value, tlsFs);
  if (defect === undefined) return env;
  warn(tlsCaWarning(value, defect));
  const { [TLS_CA_VARIABLE]: _ignored, ...rest } = env;
  return rest;
}
