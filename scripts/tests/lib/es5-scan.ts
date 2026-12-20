// es5-scan.ts — an ES5-only scanner for a JavaScript source (spec 0240 R3, ticket #2494). It keeps the floor guard
// parseable by a Node.js release that cannot strip TypeScript types: scripts/tests/node-floor-guard.test.ts runs it on
// scripts/lib/node-floor-guard.js. Built-in modules only, so the `node-floor-guard` job can import it without an install.
//
// A tokenizer, not a parser. It skips comments, quoted strings and regex literals, and flags each construct of
// FLAGGED_WORDS and the punctuators below wherever it occurs as code. A template literal is flagged at its opening
// backtick, and its body is skipped up to the next unescaped backtick (a backtick nested in `${}` is not followed).
//
// A `/` starts a regex literal unless the previous code token ends an operand: a name, a value, a closing `]`, or a
// closing `)` that does not close an `if`, `while`, `for` or `with` header. A closing `}` is taken to end a block, so
// a regex literal may follow it. The heuristic can misread an unusual division as a regex, and then it hides code only
// up to the end of that line; the fixtures in node-floor-guard.test.ts pin the cases it must get right.

export interface Es5Finding {
  line: number;
  construct: string;
}

const FLAGGED_WORDS = new Set(["const", "let", "class", "async", "await", "import", "yield"]);
const WORDS_BEFORE_EXPRESSION = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);
const HEADER_WORDS = new Set(["if", "while", "for", "with"]);

type Previous =
  | { kind: "none" }
  | { kind: "value" }
  | { kind: "word"; text: string }
  | { kind: "header" }
  | { kind: "punct"; text: string };

/** The index just past a quoted string starting at `start`; stops before a raw line feed (unterminated). */
function skipQuoted(source: string, start: number): number {
  const quote = source.charAt(start);
  let i = start + 1;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === quote) return i + 1;
    if (ch === "\n") return i;
    i += ch === "\\" ? 2 : 1;
  }
  return source.length;
}

/** The index just past the template literal whose opening backtick is at `start`. */
function skipTemplate(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === "`") return i + 1;
    i += ch === "\\" ? 2 : 1;
  }
  return source.length;
}

/** The index just past the regex literal (with its flags) whose opening slash is at `start`. */
function skipRegex(source: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === "\n") return i;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
    } else if (ch === "[") {
      inClass = true;
    } else if (ch === "/") {
      i++;
      while (i < source.length && /[A-Za-z]/.test(source.charAt(i))) i++;
      return i;
    }
    i++;
  }
  return source.length;
}

/** Whether a `/` after `previous` starts a regex literal rather than a division. */
function regexMayStart(previous: Previous): boolean {
  if (previous.kind === "none" || previous.kind === "header") return true;
  if (previous.kind === "value") return false;
  if (previous.kind === "word") return WORDS_BEFORE_EXPRESSION.has(previous.text);
  return previous.text !== ")" && previous.text !== "]";
}

export function findEs5Violations(source: string): Es5Finding[] {
  const findings: Es5Finding[] = [];
  const flag = (pos: number, construct: string): void => {
    findings.push({ line: source.slice(0, pos).split("\n").length, construct });
  };
  // One entry per open parenthesis: true when it opens an if, while, for or with header.
  const parens: boolean[] = [];
  let previous: Previous = { kind: "none" };
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (/\s/.test(c)) {
      i++;
    } else if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (c === '"' || c === "'") {
      i = skipQuoted(source, i);
      previous = { kind: "value" };
    } else if (c === "`") {
      flag(i, "`");
      i = skipTemplate(source, i);
      previous = { kind: "value" };
    } else if (c === "/" && regexMayStart(previous)) {
      i = skipRegex(source, i);
      previous = { kind: "value" };
    } else if (/[A-Za-z_$]/.test(c)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_$]/.test(source.charAt(end))) end++;
      const word = source.slice(i, end);
      if (FLAGGED_WORDS.has(word)) flag(i, word);
      previous = { kind: "word", text: word };
      i = end;
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(next))) {
      let end = i + 1;
      while (end < source.length && /[0-9A-Za-z_.]/.test(source.charAt(end))) end++;
      previous = { kind: "value" };
      i = end;
    } else if (c === "=" && next === ">") {
      flag(i, "=>");
      previous = { kind: "punct", text: "=>" };
      i += 2;
    } else if (c === "?" && next === "?") {
      flag(i, "??");
      previous = { kind: "punct", text: "??" };
      i += 2;
    } else if (c === "?" && next === "." && !/[0-9]/.test(source.charAt(i + 2))) {
      flag(i, "?.");
      previous = { kind: "punct", text: "?." };
      i += 2;
    } else if (c === "." && next === "." && source.charAt(i + 2) === ".") {
      flag(i, "...");
      previous = { kind: "punct", text: "..." };
      i += 3;
    } else if (c === "(") {
      parens.push(previous.kind === "word" && HEADER_WORDS.has(previous.text));
      previous = { kind: "punct", text: "(" };
      i++;
    } else if (c === ")") {
      previous = parens.pop() === true ? { kind: "header" } : { kind: "punct", text: ")" };
      i++;
    } else {
      previous = { kind: "punct", text: c };
      i++;
    }
  }
  return findings;
}
