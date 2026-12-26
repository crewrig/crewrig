// windows-task.ts — the Windows Task Scheduler primitives of the calendar job (spec 0258
// requirement 15): XML escaping, argument quoting, the UTF-16 encoding of the definition, the
// user id, the ownership marker and the reading and ownership test of an existing task.
//
// A repetition of the primitives of the CrewRig service layer that the calendar job needs; a
// conformance test runs both copies on the same inputs. Ownership is the marker and the task URI
// (the first argument of an existing task is compared by `classifyTask`, as the daemon tasks do).

import { runManager } from "./manager.ts";

/** The first words of the Description; followed by the task URI (ownership marker). */
export const TASK_MARKER = "crewrig:service-task";

export const GROUP_POLICY_SENTENCE =
  "Group Policy or the machine's administrator may prohibit per-user scheduled tasks.";

export interface OwnershipExpectation {
  /** `\CrewRig\<leaf>`. */
  readonly taskUri: string;
  /** The program path of the task's own chain. */
  readonly programPath: string;
}

export type Ownership =
  | { readonly kind: "own" }
  | { readonly kind: "foreign"; readonly reason: string };

/** What `schtasks /Query /XML` gave: absent by exit status, present, or not asked at all. */
export type TaskRead =
  | { readonly kind: "absent" }
  | { readonly kind: "present"; readonly xml: string }
  | { readonly kind: "unavailable"; readonly detail: string };

export function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function xmlUnescape(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, body: string) => {
    if (body.startsWith("#x")) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(parseInt(body.slice(1), 10));
    return ENTITY[body] ?? whole;
  });
}

/** CommandLineToArgvW-compatible quoting of one token. */
export function quoteArg(arg: string): string {
  if (arg !== "" && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      backslashes += 1;
      continue;
    }
    out += ch === '"' ? "\\".repeat(backslashes * 2 + 1) + '"' : "\\".repeat(backslashes) + ch;
    backslashes = 0;
  }
  return `${out}${"\\".repeat(backslashes * 2)}"`;
}

/** UTF-16LE with a byte-order mark: the encoding `schtasks /Create /XML` reads. */
export function encodeUtf16le(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
}

/** `DOMAIN\user` from the environment (`USERNAME` alone when there is no domain). */
export function currentUserId(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const user = env["USERNAME"];
  if (user === undefined || user === "") throw new Error("cannot determine the current user");
  const domain = env["USERDOMAIN"];
  return domain !== undefined && domain !== "" ? `${domain}\\${user}` : user;
}

/** Drop NULs and the BOM (UTF-16 read as bytes), fold non-ASCII runs, unify separators and case. */
export function normalizeForCompare(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/^\uFEFF/, "")
    .replace(/[^\u0000-\u007f]+/g, "?")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function elementText(xml: string, name: string): string | null {
  const m = new RegExp(
    `<(?:[A-Za-z0-9]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${name}>`,
  ).exec(xml.replace(/\u0000/g, ""));
  return m?.[1] === undefined ? null : xmlUnescape(m[1]);
}

/** The first command-line token of an Arguments text (quoted or bare). */
export function firstToken(args: string): string {
  const t = args.trimStart();
  if (t.startsWith('"')) {
    const end = t.indexOf('"', 1);
    return end === -1 ? t.slice(1) : t.slice(1, end);
  }
  return /^\S*/.exec(t)?.[0] ?? "";
}

/** The task URI a Description names after the marker, or `null` when it is not exactly that. */
export function descriptionUri(description: string | null): string | null {
  if (description === null) return null;
  const m = new RegExp(
    `^\\s*${TASK_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(\\S+)\\s*$`,
  ).exec(description);
  return m?.[1] ?? null;
}

/** The expectation a definition about to be installed states about itself, or `null` when malformed. */
export function expectationFromDefinition(xml: string): OwnershipExpectation | null {
  const taskUri = descriptionUri(elementText(xml, "Description"));
  const args = elementText(xml, "Arguments");
  if (taskUri === null || args === null) return null;
  const programPath = firstToken(args);
  return programPath === "" ? null : { taskUri, programPath };
}

/** Classify the definition of an existing task against what its own chain would be. */
export function classifyTask(xml: string, expect: OwnershipExpectation): Ownership {
  const uri = descriptionUri(elementText(xml, "Description"));
  if (uri === null) {
    return {
      kind: "foreign",
      reason: `its Description does not carry ${TASK_MARKER} followed by a task URI`,
    };
  }
  if (normalizeForCompare(uri) !== normalizeForCompare(expect.taskUri)) {
    return { kind: "foreign", reason: `its Description names ${uri}, not ${expect.taskUri}` };
  }
  const args = elementText(xml, "Arguments");
  const first = args === null ? "" : firstToken(args);
  if (normalizeForCompare(first) !== normalizeForCompare(expect.programPath)) {
    return {
      kind: "foreign",
      reason: `its first argument is ${JSON.stringify(first)}, not ${JSON.stringify(expect.programPath)}`,
    };
  }
  return { kind: "own" };
}

/** Read the definition of `taskPath`: exit status zero present, non-zero absent (no text parsed). */
export function readTaskXml(taskPath: string): TaskRead {
  const r = runManager("schtasks", ["/Query", "/TN", taskPath, "/XML"]);
  if (r.kind === "ok") return { kind: "present", xml: r.stdout };
  if (r.kind === "nonzero") return { kind: "absent" };
  return {
    kind: "unavailable",
    detail: `schtasks.exe absent or refused by policy (${r.kind}${r.code === undefined ? "" : ` ${r.code}`})`,
  };
}
