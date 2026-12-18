// lex.ts — the lexical pass of the test-selection graph (spec 0325 R2, R3). No parser, no dependency.
//
// lex(text) returns the source with its comments and the contents of its string, template and regex
// literals blanked, so that a later regex over `code` can only match executable text: an
// `import(name)` in a comment or a string is not code. Offsets are preserved (code.length === text.length).
// Every string literal is also returned in `strings`, keyed by the offset of its opening quote, with its
// unescaped value; a template literal's `${...}` substitution counts as `*` in its value (R2(b)). The line
// comments in code position are returned in `lineComments`: the only text a declaration marker is read from.
// The block comments are returned in `blockComments`; scan.ts reads the specifiers in both (R2, over-approximate).
//
// Division against a regex literal is decided by the previous significant token, the usual heuristic. A
// misread can only blank too little or too much of one line for a regex (a regex cannot span lines); a
// template literal, which can span lines, is the case that matters, and it needs a backtick in a regex.

export interface StrLit {
  /** Offset of the opening quote in the source. */
  at: number;
  /** Offset just past the closing quote (or the line end when unterminated). */
  end: number;
  /** The unescaped value; a template substitution is `*`. */
  value: string;
  /** A backtick literal. */
  template: boolean;
  /** A template literal with a `${...}` substitution. */
  subst: boolean;
}

export interface Lexed {
  /** The source with comments and literal contents blanked; same length as the source. */
  code: string;
  /** Every string, template and quoted literal, keyed by the offset of its opening quote. */
  strings: Map<number, StrLit>;
  /** Every line comment in code position (not in a string, template, regex or block comment): offset and text. */
  lineComments: { at: number; text: string }[];
  /** Every block comment in code position, the delimiters included: offset and text. */
  blockComments: { at: number; text: string }[];
}

/** Keywords after which a `/` starts a regex literal rather than a division. */
const REGEX_AFTER_WORD = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
  "instanceof",
]);
/** Punctuation after which a `/` starts a regex literal. */
const REGEX_AFTER_PUNCT = "([{,;:=!&|?+-*%<>~^}";

/** An identifier character: a letter, a digit, `_` or `$` (checked by code, not by a regex, in the hot loop). */
const isWord = (c: string): boolean => {
  const k = c.charCodeAt(0);
  return (
    (k >= 97 && k <= 122) || (k >= 65 && k <= 90) || (k >= 48 && k <= 57) || k === 95 || k === 36
  );
};

export function lex(text: string): Lexed {
  const n = text.length;
  const code: string[] = text.split("");
  const strings = new Map<number, StrLit>();
  const lineComments: { at: number; text: string }[] = [];
  const blockComments: { at: number; text: string }[] = [];
  let i = 0;
  /** The previous significant token: a word, one punctuation character, or "" at the start. */
  let last = "";

  const blank = (from: number, to: number, fill: string): void => {
    for (let k = from; k < to; k++) if (code[k] !== "\n") code[k] = fill;
  };

  const readString = (q: string): void => {
    const at = i;
    let j = i + 1;
    let value = "";
    while (j < n && text[j] !== q && text[j] !== "\n") {
      if (text[j] === "\\") {
        value += text[j + 1] ?? "";
        j += 2;
        continue;
      }
      value += text[j];
      j++;
    }
    const closed = j < n && text[j] === q;
    const end = closed ? j + 1 : j;
    blank(at + 1, j, "S");
    strings.set(at, { at, end, value, template: false, subst: false });
    i = end;
    last = q;
  };

  const readTemplate = (): void => {
    const at = i;
    let j = i + 1;
    let value = "";
    let subst = false;
    while (j < n && text[j] !== "`") {
      if (text[j] === "\\") {
        value += text[j + 1] ?? "";
        blank(j, j + 2, "S");
        j += 2;
        continue;
      }
      if (text[j] === "$" && text[j + 1] === "{") {
        subst = true;
        value += "*";
        i = j + 2;
        scanCode(true);
        j = i;
        continue;
      }
      value += text[j];
      blank(j, j + 1, "S");
      j++;
    }
    const end = Math.min(j + 1, n);
    strings.set(at, { at, end, value, template: true, subst });
    i = end;
    last = "`";
  };

  /** A regex literal starting at `i`, or false when no closing slash ends on this line. */
  const readRegex = (): boolean => {
    let j = i + 1;
    let inClass = false;
    while (j < n && text[j] !== "\n") {
      const c = text[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
      j++;
    }
    if (j >= n || text[j] !== "/") return false;
    blank(i + 1, j, "R");
    i = j + 1;
    last = "R";
    return true;
  };

  const regexAllowed = (): boolean =>
    last === "" ||
    REGEX_AFTER_WORD.has(last) ||
    (last.length === 1 && REGEX_AFTER_PUNCT.includes(last));

  /** Scans code from `i`. With `untilBrace`, stops after the `}` that closes a template substitution. */
  const scanCode = (untilBrace: boolean): void => {
    let depth = 0;
    while (i < n) {
      const c = text[i] as string;
      const d = text[i + 1];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") {
        i++;
      } else if (c === "/" && d === "/") {
        const e = text.indexOf("\n", i);
        const end = e < 0 ? n : e;
        lineComments.push({ at: i, text: text.slice(i, end).replace(/\r$/, "") });
        blank(i, end, " ");
        i = end;
      } else if (c === "/" && d === "*") {
        const e = text.indexOf("*/", i + 2);
        const end = e < 0 ? n : e + 2;
        blockComments.push({ at: i, text: text.slice(i, end) });
        blank(i, end, " ");
        i = end;
      } else if (c === "'" || c === '"') {
        readString(c);
      } else if (c === "`") {
        readTemplate();
      } else if (c === "/" && regexAllowed() && readRegex()) {
        // the regex literal is consumed
      } else if (isWord(c)) {
        let j = i;
        while (j < n && isWord(text[j] as string)) j++;
        last = text.slice(i, j);
        i = j;
      } else {
        if (c === "{") depth++;
        else if (c === "}") {
          if (untilBrace && depth === 0) {
            i++;
            return;
          }
          depth--;
        }
        last = c;
        i++;
      }
    }
  };

  scanCode(false);
  return { code: code.join(""), strings, lineComments, blockComments };
}
