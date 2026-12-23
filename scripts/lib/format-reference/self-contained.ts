// self-contained.ts — the paths and commands that the organization format reference must not name
// (spec 0320 R4, R5). The build calls it on the generated text before it writes anything
// (build-components/format-reference.ts), and the tests call the same function, so the rule lives once.
//
// Two rules apply to the reference, and they stay two. The archive build also runs spec 0318 R5's
// findSelfContainedViolations on it (framework-release/build-main.ts, with the reference as its extra
// path). The two accept different texts, so one cannot replace the other without changing what one of
// them accepts. Measured on single-line texts (2026-12-23):
//   - refused here, accepted by 0318: a `..` segment (`../x/y`); an absolute POSIX or drive path
//     (`/docs/x`, `C:\x`); a lower- or mixed-case `agents.md`, `taskfile.yml` or `adr-0022`; a
//     `templates/` first segment; a first segment in another case (`Docs/x`).
//   - refused by 0318, accepted here: a `~/.crewrig/versions/<v>/<path>` whose path is not in the
//     archive; a `task <target>` on a fenced line that does not start with `task`.
//   - refused by both: `docs/`, `specs/`, `scripts/`, `taskfiles/`, `extensions/`, `ci/`, `artifacts/`
//     other than `artifacts/org/`, an upper-case `ADR-NNNN`, and a `task <target>` in a code span.
// Converging would change acceptance on both sides, so each rule keeps its behaviour. The owner decides
// whether spec 0318 R3 takes the first list or this rule takes the second (spec 0320 R5 says "one rule").
//
// Pure: the text in, the findings out; line numbers are 1-based. Allowed without a finding: an https
// URL (removed before the scan), the organization directory (`artifacts/org/...`, `dist/...`,
// `config/...`, `model-mappings/...`, `crewrig.pin.json`, `crewrig.config.toml`, `model-prices.org.json`),
// `~/.crewrig/...`, and `node crewrig ...`. The organization exception is the only allowlist entry that
// a forbidden class would otherwise catch; a relative path outside every class is not flagged here, since
// the archive it would have to exist in is not known to this function.

/** The rule a finding breaks. */
export type ReferenceRule =
  | "parent-segment"
  | "absolute-path"
  | "forbidden-name"
  | "forbidden-directory"
  | "task-command";

/** One finding: the 1-based `line` of the text, the `token` as written, and the `rule` it breaks. */
export interface ReferencePathViolation {
  readonly line: number;
  readonly token: string;
  readonly rule: ReferenceRule;
}

const FORBIDDEN_DIRECTORIES: ReadonlySet<string> = new Set([
  "docs",
  "specs",
  "scripts",
  "taskfiles",
  "extensions",
  "ci",
  "templates",
  "artifacts",
]);
const FORBIDDEN_NAMES: ReadonlySet<string> = new Set([
  "agents.md",
  "agents.org.md",
  "taskfile.yml",
]);
const ADR_FILE = /^adr-\d{4}/i;
const URL = /\bhttps?:\/\/[^\s<>()[\]`'"|]*/gi;
const DRIVE = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][A-Za-z0-9._~@+%<>\\/-]*/g;
const PATH_TOKEN = /[A-Za-z0-9._~@+%<>\\/-]+/g;
const CODE_SPAN = /`([^`]*)`/g;
const TASK_IN_SPAN = /(?:^|[\s;&|(])(task\s+[A-Za-z][\w:.-]*)/g;
const TASK_IN_FENCE = /^\s*(?:\$\s*)?(task\s+[A-Za-z][\w:.-]*)/;
const FENCE = /^\s*(```|~~~)/;

/** The token as a reader sees it: a sentence's full stop is not part of it, a trailing `..` is. */
function shownOf(token: string): string {
  return /(^|[/\\])\.\.$/.test(token) ? token : token.replace(/\.+$/, "");
}

/** The path with Windows separators read as `/` and a leading `./` removed. */
function normalize(token: string): string {
  let path = token.replace(/\\/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path;
}

/** The rule a path token breaks, or `null` when it names nothing the reference must not name. */
function ruleOf(token: string): ReferenceRule | null {
  const path = normalize(token);
  const segments = path.split("/");
  const basename = segments[segments.length - 1].toLowerCase();
  if (segments.includes("..") && segments.length > 1) return "parent-segment";
  // A single-segment `/name` is a slash command (`/init-team`), not a path: only `/a/...` and
  // `//host` are absolute.
  if (/^\/\/[^/]/.test(path) || /^\/[^/]+\//.test(path)) return "absolute-path";
  if (FORBIDDEN_NAMES.has(basename) || ADR_FILE.test(basename)) return "forbidden-name";
  const [first = "", second = ""] = segments;
  const organization = first === "artifacts" && second === "org";
  if (segments.length > 1 && FORBIDDEN_DIRECTORIES.has(first.toLowerCase()) && !organization) {
    return "forbidden-directory";
  }
  return null;
}

/**
 * Every path, name and `task <target>` command of `text` that the organization format reference must
 * not carry (spec 0320 R5). An empty array means the text is self-contained under this rule.
 */
export function findReferencePathViolations(text: string): ReferencePathViolation[] {
  const found: ReferencePathViolation[] = [];
  let inFence = false;
  text.split("\n").forEach((raw, index) => {
    const line = index + 1;
    const report = (token: string, rule: ReferenceRule): void => {
      found.push({ line, token, rule });
    };
    const fenceLine = FENCE.test(raw);
    let rest = raw.replace(URL, " ");
    for (const drive of rest.matchAll(DRIVE)) report(shownOf(drive[0]), "absolute-path");
    rest = rest.replace(DRIVE, " ");
    for (const match of rest.matchAll(PATH_TOKEN)) {
      const token = shownOf(match[0]);
      const rule = ruleOf(token);
      if (rule !== null) report(token, rule);
    }
    if (!fenceLine) {
      if (inFence) {
        const command = TASK_IN_FENCE.exec(raw);
        if (command !== null) report(command[1], "task-command");
      }
      for (const span of raw.matchAll(CODE_SPAN)) {
        for (const command of span[1].matchAll(TASK_IN_SPAN)) report(command[1], "task-command");
      }
    } else {
      inFence = !inFence;
    }
  });
  return found;
}
