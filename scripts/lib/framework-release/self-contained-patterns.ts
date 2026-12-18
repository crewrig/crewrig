// self-contained-patterns.ts — the constants of the self-contained check (spec 0318 R3 and R5): the shipped set
// (the extensions, directories, skill and command shapes of the files it reads, the size cap, the excluded
// directories and the organization directory), and the patterns that match a CrewRig repository path, a run of
// string literals that builds one, a link, a task form, an ADR reference or an import specifier in a shipped file.
// The test-select declaration comment of spec 0325 R3 (its paths are no finding) is matched here too.

/** Size cap of a read file: a larger file is reported unreadable, never read whole. */
export const MAX_BYTES = 2 * 1024 * 1024;

export const TEXT_EXTENSIONS = new Set([
  ".md",
  ".json",
  ".toml",
  ".yml",
  ".yaml",
  ".txt",
  ".ts",
  ".js",
  ".py",
  ".sh",
]);
export const SCRIPT_EXTENSIONS = new Set([".ts", ".js", ".py", ".sh"]);
export const SHIPPED_DIRS = [
  "artifacts/library/",
  "dist/library/",
  "artifacts/core/rules/",
  "artifacts/core/system-context/",
  "artifacts/core/claude-profiles/",
  "artifacts/core/fragments/",
  "artifacts/core/shared/references/",
  "dist/extensions/",
];
/**
 * The tree of an extension beneath `dist/extensions/`: `dist/extensions/<tier>/<name>/` (spec 0321 R8). Group 1 is the
 * tree. A file of a tree with no component root imports within its tree (spec 0318 R3).
 */
export const EXTENSION_TREE = /^(dist\/extensions\/[^/]+\/[^/]+)\//;
export const INIT_SKILL = /^\.(?:claude|gemini|github|agents)\/skills\/init-[^/]+\//;
export const INIT_COMMAND = /^\.gemini\/commands\/init-[^/]+\.toml$/;
/** Directories of a component that hold data and tests, never read as instructions (spec 0318 R3). */
export const EXCLUDED_DIRS = new Set(["evals", "tests", "assets"]);
/** The organization directory's `artifacts/org/` is not a CrewRig repository path (spec 0318 R3). */
export const ORG_ARTIFACTS = "artifacts/org";

const SEG = String.raw`(?:[A-Za-z0-9_.+@-]|<[A-Za-z0-9_.-]*>|\{[A-Za-z0-9_.,-]*\}|\*)+`;
const PATH = String.raw`${SEG}(?:/${SEG})*`;
const FIRST_SEGMENTS = ["docs", "specs", "scripts", "taskfiles", "extensions", "ci", "artifacts"];
const FIRST = FIRST_SEGMENTS.join("|");
/**
 * A CrewRig repository path: its first segment, then an optional path with placeholders (spec 0318 R3).
 * Leading `./` and `../` segments are part of the match: a dot run starts after a non-path character, or
 * after a `/` that does not follow `.` or `~` (so `$DIR/../../scripts/x.ts` matches, and a run is not
 * re-entered at each of its own `/`).
 */
export const REPO_PATH = new RegExp(
  String.raw`(?:(?<![A-Za-z0-9_.~/+@-])(?:\.{1,2}/)*|(?<=[^~.]/)(?:\.{1,2}/)+)(?:${FIRST})/(?:${PATH})?`,
  "g",
);
/** One string literal of any of the three quotes, its body matched by `body`; a body never spans a line break. */
const QUOTED = (body: string): string =>
  String.raw`(?:"(?:${body})"|'(?:${body})'|\x60(?:${body})\x60)`;
/** A separator of a run: a comma (an argument list, an array) or a slash (a pathlib chain), line breaks included. */
const RUN_SEP = String.raw`\s*[,/]\s*`;
const DOT_LITERAL = QUOTED(String.raw`\.{1,2}`);
const FIRST_LITERAL = QUOTED(FIRST);
const PLAIN_LITERAL = QUOTED(String.raw`[A-Za-z0-9_.+@-][A-Za-z0-9_.+@/-]{0,254}`);
/**
 * A run of separated string literals that builds a CrewRig path (spec 0318 R3), whatever surrounds it: up to 8
 * leading `"."` or `".."` literals, a first-segment literal, then 1 to 16 plain-segment literals, a plain literal
 * may hold slashes (`"lib/x.ts"`). It matches `path.join(path.dirname(f), "..", "scripts", "lib")`,
 * `os.path.join(d, "..", "scripts")`, `path.join(root, "scripts", "lib/x.ts")` and
 * `Path(f).parents[3] / "scripts" / "lib"`; a single literal, or a first segment with no plain segment after
 * it, is no run. Linear on any input: every repetition is bounded, so a start reads at most 25 literals.
 */
export const SEGMENT_RUN = new RegExp(
  String.raw`(?:${DOT_LITERAL}${RUN_SEP}){0,8}${FIRST_LITERAL}(?:${RUN_SEP}${PLAIN_LITERAL}){1,16}`,
  "g",
);
/**
 * A template literal whose path follows an interpolation, `` `${root}/docs/x.md` ``: group 1 is the path after
 * the `}` (`docs/x.md`). A segment holding an interpolation is no segment, so `` `${root}/scripts/${n}.ts` `` is
 * no run. Bounded like SEGMENT_RUN: the interpolation is at most 64 characters, and the path at most 16 segments.
 */
export const TEMPLATE_RUN = new RegExp(
  String.raw`\x60\$\{[^}\n\x60]{0,64}\}/((?:${FIRST})(?:/[A-Za-z0-9_.+@-]{1,255}){1,16})\x60`,
  "g",
);
/** One literal of a run, its value in the group of its quote. */
export const RUN_LITERAL = /"([^"\n]*)"|'([^'\n]*)'|\x60([^\x60\n]*)\x60/g;
/** The phrase that makes an `AGENTS.md` token the vault's own file, not a CrewRig path (spec 0318 R3). */
export const VAULT_ROOT_AGENTS =
  /`AGENTS\.md`(?= file exists at the root of the Obsidian vault\b)/g;
/** A path of the version cache: `~/.crewrig/versions/<version>/<path>`. */
export const VERSION_CACHE = new RegExp(
  String.raw`~/\.crewrig/versions/(?:<[^<>/\s]*>|[^\s/\x60'"()<>]+)/(${PATH})`,
  "g",
);
export const REPO_FILE =
  /(?<![A-Za-z0-9_.-])(AGENTS\.md|AGENTS\.org\.md|Taskfile\.yml)(?![A-Za-z0-9_-]|\.[A-Za-z0-9])/g;
export const ADR = /(?<![A-Za-z0-9_])ADR-\d{4}(?!\d)/g;
export const TASK =
  /(?<![A-Za-z0-9_./-])(?<!\busage[ \t]+)task[ \t]+([a-z][a-z0-9]*(?:[:-][a-z0-9]+)*)(?![A-Za-z0-9_])/g;
export const CODE_SPAN = /`([^`]+)`/g;
export const FENCE = /^\s*(?:```|~~~)/;
export const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
export const TABLE_ROW = /^\s*\|/;
export const HEADING = /^\s*#/;
/**
 * The declaration comment of spec 0325 R3 and R4, at the start of a line after its indentation: `// test-select: loads
 * <glob>` or `// test-select: reads <glob>`. Its repository paths name the files of an opaque site or of a data read,
 * so they are no finding (text.ts isDeclaration). A declaration after code on its line, and a repository path in any
 * other comment, string or prose, is still a finding.
 */
export const TEST_SELECT_DECLARATION = /^\s*\/\/ test-select: (?:loads|reads) /;
/** The files whose `//` line comment is a comment at all, so the only files a declaration is read in (spec 0325 R3). */
export const JS_TS_FILE = /\.(?:ts|js)$/i;
/**
 * The import and require specifiers of a TypeScript or JavaScript file (spec 0318 R3). The gap between
 * `import` and `from` is bounded at 512 characters: an unbounded lazy gap is quadratic on a file of
 * repeated `import` words. A specifier may be a string, a double-quoted or a template literal.
 */
export const JS_SPECIFIERS = [
  /\b(?:import|export)\b[^'"\x60;]{0,512}?\bfrom\s*(['"\x60])([^'"\x60\n]+)\1/g,
  /\bimport\s*\(\s*(['"\x60])([^'"\x60\n]+)\1/g,
  /\brequire\s*\(\s*(['"\x60])([^'"\x60\n]+)\1/g,
  /\bimport\s*(['"\x60])([^'"\x60\n]+)\1/g,
];
export const PY_SPECIFIER = /^[ \t]*from[ \t]+(\.+)([A-Za-z0-9_.]*)[ \t]+import\b/gm;
export const SH_SPECIFIER = /(?:^|[\s;&|(])(?:source|\.)[ \t]+(\.{1,2}\/[^\s;&|"'`)]+)/gm;
/** Bidirectional controls and other format characters, which reorder or hide a printed line. */
export const INVISIBLE = /[\p{Cf}\u2028\u2029]/gu;
