// check-references.ts — check that the code references of a pull-request body or a logbook entry
// name something the repository holds: a path, an identifier or a commit, a task, a make target or
// an npm script. Usage: node check-references.ts --body-file <file|-> [options]
// Options: --head <rev>    the revision of the change (default HEAD)
//          --base <rev>    the base revision, e.g. origin/main; a path, identifier or target that
//                          the branch added and then removed resolves through the commits base..head
//          --allow <text>  a span or fenced line accepted unchecked, matched whole (repeatable)
//          --json          one JSON object {ok, data, findings} on stdout, text on stderr
//          --help          this text on stdout, exit 0
// A path may name a suffix of a tracked path (whole components); a token ending in "/" names a
// directory only; a bare extension such as .sh is skipped; {a,b} groups are expanded; a hexadecimal
// token that git knows as a commit resolves; a console fence reads only its prompted lines.
// Exit codes: 0 no unresolved reference, 1 at least one, 2 usage error, 3 precondition failed
// (unreadable body, no git repository, git missing, a revision that does not resolve).
// Reads git only: no network call, nothing written. Contract: references/script-contract.md.
// Self-contained on purpose: no import, built-ins through process.getBuiltinModule.

process.removeAllListeners("warning");

void (async () => {
  const fs = process.getBuiltinModule("node:fs");
  const cp = process.getBuiltinModule("node:child_process");

  const NAME = "check-references.ts";
  const USAGE = `Usage: node ${NAME} --body-file <file|-> [options]

Checks the code references of a pull-request body or a logbook entry against the repository.
A reference is an inline code span outside fenced blocks, or a line of a shell fenced block
(empty, sh, bash, shell, zsh or console; in a console block only the prompted lines, those
starting with "$ "). Paths, identifiers, commits, and task, make and npm run targets are
checked; placeholders, URLs, options, versions, bare extensions such as .sh, and spans under
three characters are skipped. A path may name a suffix of a tracked path on whole components,
a path ending in "/" names a directory only, {a,b} groups are expanded, and a hexadecimal
token resolves when git knows it as a commit. Run it from the repository, with the change's
branch checked out.

Options:
  --body-file <file|->  the body; "-" reads standard input
  --head <rev>          the revision of the change (default HEAD)
  --base <rev>          the base revision, e.g. origin/main; a path, identifier or target that
                        the branch added and then removed resolves through the commits base..head
  --allow <text>        a span or fenced line accepted unchecked, matched whole (repeatable)
  --json                print one JSON object {ok, data, findings} on stdout
  --help                print this text

data: {checked, resolved, skipped, unresolved: [{text, kind, line}]}
  kind "path", "identifier" or "target"; line is the body line where the reference starts.
Exit codes: 0 no unresolved reference, 1 unresolved reference, 2 usage error,
3 precondition failed (unreadable body, no git repository, git missing, unknown revision).
`;

  interface Finding {
    rule: string;
    message: string;
  }
  interface Item {
    text: string;
    line: number;
    inline?: boolean;
  }
  interface Tree {
    rev: string;
    files: string[];
    fileSet: Set<string>;
    dirs: Set<string>;
    bases: Set<string>;
    tasks?: Set<string>;
    makefiles?: string[];
    scripts?: Set<string>;
  }
  class Failure extends Error {}
  const fail = (message: string): never => {
    throw new Failure(message);
  };

  const argv = process.argv.slice(2);
  let json = false;
  const emit = (code: number, data: unknown, findings: Finding[], summary: string): void => {
    if (json) {
      process.stdout.write(`${JSON.stringify({ ok: code === 0, data, findings })}\n`);
      process.stderr.write(`${summary}\n`);
      if (code === 1) for (const f of findings) process.stderr.write(`  ${f.rule}: ${f.message}\n`);
    } else {
      const out = code >= 2 ? process.stderr : process.stdout;
      out.write(`${summary}\n`);
      if (code === 1) for (const f of findings) out.write(`  ${f.rule}: ${f.message}\n`);
    }
    process.exitCode = code;
  };
  const usageError = (message: string): void =>
    emit(2, null, [{ rule: "usage", message }], `${NAME}: ${message}\n${USAGE.split("\n")[0]}`);
  const precondition = (message: string): void =>
    emit(3, null, [{ rule: "precondition", message }], `${NAME}: ${message}`);

  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  json = argv.includes("--json");

  // ---- arguments
  let bodyFile: string | undefined;
  let headRev = "HEAD";
  let baseRev: string | undefined;
  const allow = new Set<string>();
  const takesValue = new Set(["--body-file", "--head", "--base", "--allow"]);
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i] as string;
    if (raw === "--json") continue;
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const key = eq === -1 ? raw : raw.slice(0, eq);
    if (!takesValue.has(key))
      return usageError(
        raw.startsWith("-") && raw !== "-" ? `unknown option ${raw}` : `unexpected argument ${raw}`,
      );
    let value: string | undefined;
    if (eq !== -1) value = raw.slice(eq + 1);
    else {
      value = argv[++i];
      if (value === undefined) return usageError(`${key} needs a value`);
    }
    if (key === "--body-file") bodyFile = value;
    else if (key === "--head") headRev = value;
    else if (key === "--base") baseRev = value;
    else allow.add(value);
  }
  if (bodyFile === undefined) return usageError("a body is required: --body-file <file|->");

  try {
    // ---- input
    let body = "";
    try {
      body = fs.readFileSync(bodyFile === "-" ? 0 : bodyFile, "utf8");
    } catch (e) {
      fail(
        `cannot read the body ${bodyFile === "-" ? "(standard input)" : bodyFile}: ${(e as Error).message}`,
      );
    }

    // ---- git (read-only plumbing, run from the repository top level)
    const gitRun = (
      args: string[],
      dir: string,
    ): { status: number; stdout: string; stderr: string } => {
      const res = cp.spawnSync(
        "git",
        ["-c", "color.ui=never", "-c", "log.showSignature=false", ...args],
        { cwd: dir, encoding: "utf8", maxBuffer: 1024 * 1024 * 512 },
      );
      if (res.error !== undefined) fail(`git is not available: ${res.error.message}`);
      return { status: res.status ?? -1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
    };
    const detected = gitRun(["rev-parse", "--show-toplevel"], process.cwd());
    if (detected.status !== 0)
      fail(`no git repository was found from the working directory: ${detected.stderr.trim()}`);
    const top = detected.stdout.replace(/\n$/, "");
    const git = (args: string[]): { status: number; stdout: string; stderr: string } =>
      gitRun(args, top);
    const must = (args: string[]): string => {
      const r = git(args);
      if (r.status !== 0) fail(`git ${args[0]} failed: ${r.stderr.trim()}`);
      return r.stdout;
    };
    const nul = (text: string): string[] => text.split("\0").filter((s) => s !== "");
    const baseName = (file: string): string => file.slice(file.lastIndexOf("/") + 1);
    const addDirs = (into: Set<string>, file: string): void => {
      for (let i = file.indexOf("/"); i !== -1; i = file.indexOf("/", i + 1))
        into.add(file.slice(0, i));
    };
    const resolveCommit = (rev: string): string => {
      const r = git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
      if (r.status !== 0) fail(`revision ${rev} does not resolve to a commit`);
      return r.stdout.trim();
    };
    const headSha = resolveCommit(headRev);
    const baseSha = baseRev === undefined ? undefined : resolveCommit(baseRev);
    const range = baseSha === undefined ? undefined : `${baseSha}..${headSha}`;

    const loadTree = (rev: string): Tree => {
      const files = nul(must(["ls-tree", "-r", "-z", "--name-only", "--full-tree", rev]));
      const tree: Tree = { rev, files, fileSet: new Set(files), dirs: new Set(), bases: new Set() };
      for (const f of files) {
        tree.bases.add(baseName(f));
        addDirs(tree.dirs, f);
      }
      return tree;
    };
    const trees: Tree[] = [loadTree(headSha)];
    if (baseSha !== undefined) trees.push(loadTree(baseSha));

    // Local and remote-tracking branch names: refs/remotes/<r>/x gives "<r>/x" and "x".
    const branches = new Set<string>();
    for (const ref of must([
      "for-each-ref",
      "--format=%(refname)",
      "refs/heads",
      "refs/remotes",
    ]).split("\n")) {
      if (ref.startsWith("refs/heads/")) branches.add(ref.slice("refs/heads/".length));
      else if (ref.startsWith("refs/remotes/")) {
        const rest = ref.slice("refs/remotes/".length);
        const slash = rest.indexOf("/");
        if (slash === -1 || rest.endsWith("/HEAD")) continue;
        branches.add(rest);
        branches.add(rest.slice(slash + 1));
      }
    }

    let history: Pick<Tree, "files" | "fileSet" | "dirs"> | undefined;
    const historyOf = (): Pick<Tree, "files" | "fileSet" | "dirs"> => {
      if (history === undefined) {
        const fileSet = new Set(
          nul(must(["log", "-z", "--no-renames", "--name-only", "--format=", range ?? "", "--"])),
        );
        const dirs = new Set<string>();
        for (const f of fileSet) addDirs(dirs, f);
        history = { files: [...fileSet], fileSet, dirs };
      }
      return history;
    };

    const GLOB = /[*?]|\[.*\]/;
    const globRegExp = (glob: string): RegExp => {
      let re = "";
      for (let i = 0; i < glob.length;) {
        const c = glob[i] as string;
        const close = c === "[" ? glob.indexOf("]", i + 2) : -1;
        if (c === "*" && glob[i + 1] === "*" && glob[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 3;
        } else if (c === "*" && glob[i + 1] === "*") {
          re += ".*";
          i += 2;
        } else if (c === "*") {
          re += "[^/]*";
          i += 1;
        } else if (c === "?") {
          re += "[^/]";
          i += 1;
        } else if (close !== -1) {
          const body = glob
            .slice(i + 1, close)
            .replace(/\\/g, "\\\\")
            .replace(/^!/, "^");
          re += `[${body}]`;
          i = close + 1;
        } else {
          re += c.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
          i += 1;
        }
      }
      return new RegExp(`^${re}$`);
    };

    const pathOk = (p: string): boolean => {
      if (branches.has(p)) return true;
      // A token that ends in "/" names a directory, so only directories can match it.
      const dirOnly = p.endsWith("/");
      const q = p.replace(/^\.\//, "").replace(/\/+$/, "");
      if (q === "") return false;
      const bare = !q.includes("/");
      const glob = GLOB.test(q) ? globRegExp(q) : undefined;
      // A token with a "/", and a directory token, also match a suffix on whole path components.
      const suffixed = glob === undefined && (!bare || dirOnly);
      const tail = `/${q}`;
      const suffixIn = (src: Pick<Tree, "files" | "dirs">): boolean =>
        (!dirOnly && src.files.some((f) => f.endsWith(tail))) ||
        [...src.dirs].some((d) => d.endsWith(tail));
      for (const tree of trees) {
        if (dirOnly ? tree.dirs.has(q) : tree.fileSet.has(q) || tree.dirs.has(q)) return true;
        if (bare && !dirOnly && tree.bases.has(q)) return true;
        if (glob !== undefined) {
          const candidates = dirOnly ? [...tree.dirs] : tree.files;
          if (candidates.some((f) => glob.test(bare ? baseName(f) : f))) return true;
        }
        if (suffixed && suffixIn(tree)) return true;
      }
      if (range !== undefined) {
        const h = historyOf();
        if (dirOnly ? h.dirs.has(q) : h.fileSet.has(q) || h.dirs.has(q)) return true;
        if (suffixed && suffixIn(h)) return true;
      }
      return false;
    };

    const identCache = new Map<string, boolean>();
    const identOk = (id: string): boolean => {
      const cached = identCache.get(id);
      if (cached !== undefined) return cached;
      let found = false;
      for (const tree of trees) {
        const r = git(["grep", "-q", "-F", "-I", "-e", id, tree.rev, "--"]);
        if (r.status === 0) {
          found = true;
          break;
        }
        if (r.status !== 1) fail(`git grep failed: ${r.stderr.trim()}`);
      }
      if (!found && range !== undefined)
        found = must(["log", `-S${id}`, "--format=%H", "-n", "1", range, "--"]).trim() !== "";
      identCache.set(id, found);
      return found;
    };
    // An abbreviated or full hash names a commit object in the local repository; an ambiguous
    // prefix does not.
    const commitOk = (t: string): boolean =>
      git(["rev-parse", "--verify", "--quiet", `${t}^{commit}`]).status === 0;

    // ---- declared targets, read per tree on first use
    const taskKeys = (text: string): string[] => {
      const keys: string[] = [];
      let inTasks = false;
      let indent = -1;
      for (const raw of text.split("\n")) {
        const line = raw.replace(/\r$/, "");
        if (/^tasks:(\s|$)/.test(line)) {
          inTasks = true;
          indent = -1;
          continue;
        }
        if (/^[^\s#]/.test(line)) {
          inTasks = false;
          continue;
        }
        if (!inTasks || /^\s*(#|$)/.test(line)) continue;
        const cur = line.length - line.trimStart().length;
        if (indent === -1) indent = cur;
        if (cur !== indent) continue;
        const key = yamlKey(line.slice(cur));
        if (key !== undefined) keys.push(key);
      }
      return keys;
    };
    // The text before the YAML separator (a colon followed by whitespace or the end of the line),
    // quotes stripped, so a key such as build:base keeps its colon.
    const yamlKey = (s: string): string | undefined => {
      if (s === "-" || s.startsWith("- ")) return undefined;
      const q = s[0];
      if (q === '"' || q === "'") {
        const end = s.indexOf(q, 1);
        if (end === -1 || !/^\s*:(\s|$)/.test(s.slice(end + 1))) return undefined;
        return s.slice(1, end) || undefined;
      }
      const sep = s.search(/:(\s|$)/);
      if (sep === -1) return undefined;
      return s.slice(0, sep).trim() || undefined;
    };
    const taskNames = (tree: Tree): Set<string> => {
      if (tree.tasks === undefined) {
        const names = new Set<string>();
        const hits = git([
          "grep",
          "-l",
          "-z",
          "-I",
          "-E",
          "^tasks:",
          tree.rev,
          "--",
          "*.yml",
          "*.yaml",
        ]);
        if (hits.status !== 0 && hits.status !== 1) fail(`git grep failed: ${hits.stderr.trim()}`);
        for (const hit of nul(hits.stdout)) {
          const file = hit.startsWith(`${tree.rev}:`) ? hit.slice(tree.rev.length + 1) : hit;
          for (const key of taskKeys(must(["cat-file", "blob", `${tree.rev}:${file}`])))
            names.add(key);
        }
        tree.tasks = names;
      }
      return tree.tasks;
    };
    const MAKE_NAMES = new Set(["Makefile", "makefile", "GNUmakefile"]);
    const isMake = (f: string): boolean =>
      MAKE_NAMES.has(baseName(f)) || baseName(f).endsWith(".mk");
    const makefileTexts = (tree: Tree): string[] => {
      if (tree.makefiles === undefined)
        tree.makefiles = tree.files
          .filter(isMake)
          .map((f) => must(["cat-file", "blob", `${tree.rev}:${f}`]));
      return tree.makefiles;
    };
    // The keys of the scripts object of a package.json text; none when it is not JSON.
    const scriptKeys = (text: string): string[] => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return [];
      }
      const scripts = (parsed as { scripts?: unknown } | null)?.scripts;
      return typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)
        ? Object.keys(scripts)
        : [];
    };
    const npmScripts = (tree: Tree): Set<string> => {
      if (tree.scripts === undefined) {
        const names = new Set<string>();
        for (const f of tree.files) {
          if (baseName(f) !== "package.json") continue;
          for (const k of scriptKeys(must(["cat-file", "blob", `${tree.rev}:${f}`]))) names.add(k);
        }
        tree.scripts = names;
      }
      return tree.scripts;
    };
    const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
    // A task name resolves through the full target or any suffix after one of its colons.
    const suffixes = (name: string): string[] => {
      const out = [name];
      for (let i = name.indexOf(":"); i !== -1; i = name.indexOf(":", i + 1))
        out.push(name.slice(i + 1));
      return out.filter((s) => s !== "");
    };
    // The targets that the commits of base..head declare, read in the post-image that each commit
    // leaves in the files it changed, so a target a later commit removed still counts. Built once
    // per run, and only when --base is given and a target is not declared by the trees.
    interface Declared {
      tasks: Set<string>;
      makefiles: string[];
      scripts: Set<string>;
    }
    let declaredInRange: Declared | undefined;
    const rangeDeclared = (): Declared => {
      if (declaredInRange === undefined) {
        const tasks = new Set<string>();
        const makefiles: string[] = [];
        const scripts = new Set<string>();
        for (const sha of must(["rev-list", range ?? ""]).split("\n")) {
          if (sha === "") continue;
          const changed = nul(
            must([
              "diff-tree",
              "-r",
              "-z",
              "--no-commit-id",
              "--name-only",
              "--no-renames",
              "--diff-filter=d",
              "--root",
              sha,
            ]),
          );
          for (const f of changed) {
            const yaml = /\.ya?ml$/.test(f);
            const make = isMake(f);
            const pkg = baseName(f) === "package.json";
            if (!yaml && !make && !pkg) continue;
            const text = must(["cat-file", "blob", `${sha}:${f}`]);
            if (yaml) for (const key of taskKeys(text)) tasks.add(key);
            if (make) makefiles.push(text);
            if (pkg) for (const key of scriptKeys(text)) scripts.add(key);
          }
        }
        declaredInRange = { tasks, makefiles, scripts };
      }
      return declaredInRange;
    };

    // ---- classification
    const IDENT = /^[A-Za-z_][A-Za-z0-9_.:@-]*$/;
    const NAME_SHAPE = /^[A-Za-z0-9_][A-Za-z0-9_.:@+/-]*$/;
    const PATH_EXT = /\.[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*$/;
    // A number, a version or a figure such as 4/4 is not a reference: figures are not checked.
    const skipped = (t: string): boolean =>
      /<[^<>]+>/.test(t) ||
      t.includes("...") ||
      t.includes("://") ||
      t.startsWith("/") ||
      t.startsWith("~") ||
      t.startsWith("-") ||
      /^(?:#|v)?\d+(?:[./]\d+)*$/.test(t) ||
      [...t].length < 3;
    const location = (t: string): string => t.replace(/(?::\d+(?:-\d+)?|#L\d+.*)$/, "");
    const pathShaped = (t: string): boolean => t.includes("/") || PATH_EXT.test(t);
    // 7 to 40 lowercase hexadecimal characters with at least one from a to f: a commit hash.
    const HEX = /^(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}$/;
    // The expansions of each non-nested {a,b} group with a comma. A token with more than 64
    // expansions stays as written.
    const expand = (t: string): string[] => {
      const parts = t.split(/\{([^{}]*,[^{}]*)\}/);
      const groups = parts.filter((_, i) => i % 2 === 1);
      if (groups.reduce((n, g) => n * g.split(",").length, 1) > 64) return [t];
      let out = [""];
      parts.forEach((part, i) => {
        const options = i % 2 === 1 ? part.split(",") : [part];
        out = out.flatMap((prefix) => options.map((o) => prefix + o));
      });
      return out;
    };

    let checked = 0;
    let resolved = 0;
    let skippedCount = 0;
    const unresolved: (Finding & { kind: string; text: string; line: number })[] = [];
    const treeScope =
      baseRev === undefined ? `the tree at ${headRev}` : `the trees at ${headRev} and ${baseRev}`;
    const pathScope =
      baseRev === undefined ? treeScope : `${treeScope}, and the commits ${baseRev}..${headRev}`;
    const miss = (
      rule: string,
      kind: string,
      text: string,
      line: number,
      message: string,
    ): void => {
      unresolved.push({ rule, kind, text, line, message: `line ${line}: ${message}` });
    };

    // An environment assignment (NAME=value) is classified by its value, as a path only.
    const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
    // inline: the word is a single-token inline span, where a hexadecimal word may name a commit.
    const checkToken = (word: string, line: number, command: boolean, inline: boolean): void => {
      const assign = ASSIGN.exec(word);
      const token = assign === null ? word : word.slice(assign[0].length);
      const asCommand = command || assign !== null;
      if (token === "" || /\s/.test(token)) return;
      if (skipped(token)) {
        skippedCount++;
        return;
      }
      const loc = location(token);
      // A bare extension names no file: it is skipped unless a tracked path has it. The test runs
      // on the token as written, before brace expansion.
      if (/^\.[A-Za-z0-9]{1,4}$/.test(loc) && !pathOk(loc)) {
        skippedCount++;
        return;
      }
      const variants = expand(loc);
      if (pathShaped(loc) || variants.some(pathShaped)) {
        checked++;
        if (variants.every((v) => pathOk(v))) {
          resolved++;
          return;
        }
        if (!loc.includes("/") && IDENT.test(loc) && !asCommand && identOk(loc)) {
          resolved++;
          return;
        }
        miss(
          "unresolved-path",
          "path",
          token,
          line,
          `path "${token}" is not a tracked path, directory, glob or branch in ${pathScope}`,
        );
        return;
      }
      const hex = inline && !asCommand && HEX.test(token);
      if (hex || (!asCommand && IDENT.test(token))) {
        checked++;
        if (identOk(token) || (hex && commitOk(token))) resolved++;
        else
          miss(
            "unresolved-identifier",
            "identifier",
            token,
            line,
            `identifier "${token}" occurs in no tracked file of ${pathScope}${hex ? " and names no commit" : ""}`,
          );
      }
    };

    const checkTarget = (tool: string, name: string, line: number): void => {
      if (skipped(name) || !NAME_SHAPE.test(name)) {
        skippedCount++;
        return;
      }
      checked++;
      const names = suffixes(name);
      const rule = new RegExp(`^${escapeRe(name)}[ \\t]*:(?!=)`, "m");
      let declared = false;
      let source = "";
      if (tool === "task") {
        declared = trees.some((t) => names.some((n) => taskNames(t).has(n)));
        source = "Taskfile key under tasks:";
      } else if (tool === "make") {
        declared = trees.some((t) => makefileTexts(t).some((text) => rule.test(text)));
        source = "Makefile rule";
      } else {
        declared = trees.some((t) => npmScripts(t).has(name));
        source = "package.json scripts entry";
      }
      if (!declared && range !== undefined) {
        const d = rangeDeclared();
        if (tool === "task") declared = names.some((n) => d.tasks.has(n));
        else if (tool === "make") declared = d.makefiles.some((text) => rule.test(text));
        else declared = d.scripts.has(name);
      }
      if (declared) {
        resolved++;
        return;
      }
      miss(
        "unresolved-target",
        "target",
        name,
        line,
        `${tool} target "${name}" is declared by no tracked ${source} in ${pathScope}`,
      );
    };

    // The words of a command, one array per segment. Quotes group a word and are removed, a
    // backslash escapes the next character, and && || | ; end a segment.
    const shellSegments = (text: string): string[][] => {
      const segments: string[][] = [];
      let words: string[] = [];
      let word: string | undefined;
      const endWord = (): void => {
        if (word !== undefined && word !== "") words.push(word);
        word = undefined;
      };
      const endSegment = (): void => {
        endWord();
        if (words.length > 0) segments.push(words);
        words = [];
      };
      for (let i = 0; i < text.length; i++) {
        const c = text[i] as string;
        if (c === "'") {
          const close = text.indexOf("'", i + 1);
          const end = close === -1 ? text.length : close;
          word = (word ?? "") + text.slice(i + 1, end);
          i = end;
        } else if (c === '"') {
          let quoted = word ?? "";
          let j = i + 1;
          for (; j < text.length && text[j] !== '"'; j++) {
            if (text[j] === "\\" && j + 1 < text.length) j++;
            quoted += text[j];
          }
          word = quoted;
          i = j;
        } else if (c === "\\" && i + 1 < text.length) {
          word = (word ?? "") + (text[i + 1] as string);
          i++;
        } else if (/\s/.test(c)) endWord();
        else if (c === "&" && text[i + 1] === "&") {
          endSegment();
          i++;
        } else if (c === "|") {
          endSegment();
          if (text[i + 1] === "|") i++;
        } else if (c === ";") endSegment();
        else word = (word ?? "") + c;
      }
      endSegment();
      return segments;
    };
    // The options of task and make that take a value, so that the word after them is not the
    // target, and the options after which the command runs no target. Any other option is skipped.
    const optionSet = (s: string): Set<string> => new Set(s.split(" "));
    const VALUE_OPTS: Record<string, Set<string>> = {
      task: optionSet("-d --dir -t --taskfile -o --output -C --concurrency --interval --sort"),
      make: optionSet(
        "-C --directory -f --file --makefile -I --include-dir -o --old-file --assume-old -W --what-if --new-file --assume-new",
      ),
    };
    const NO_TARGET: Record<string, Set<string>> = {
      task: optionSet("-l --list -a --list-all --version -h --help -i --init"),
      make: optionSet("-v --version -h --help"),
    };
    const firstArg = (words: string[], from: number, tool: string): number => {
      for (let j = from; j < words.length; j++) {
        const w = words[j] as string;
        if (NO_TARGET[tool]?.has(w)) return -1;
        if (VALUE_OPTS[tool]?.has(w)) j++;
        else if (!w.startsWith("-")) return j;
      }
      return -1;
    };
    // A command segment: each path-shaped word is a path, and the target after task, make,
    // npm run, pnpm run or yarn run is a declared target. Other words are not read.
    const checkCommand = (words: string[], line: number): void => {
      let w = 0;
      while (w < words.length && ASSIGN.test(words[w] as string)) w++;
      const word = words[w] ?? "";
      let at = -1;
      let tool = "";
      if (word === "task" || word === "make") {
        tool = word;
        at = firstArg(words, w + 1, tool);
      } else if ((word === "npm" || word === "pnpm" || word === "yarn") && words[w + 1] === "run") {
        tool = `${word} run`;
        at = firstArg(words, w + 2, tool);
      }
      words.forEach((tok, j) => {
        if (j !== at) checkToken(tok, line, true, false);
      });
      if (at !== -1) checkTarget(tool, words[at] as string, line);
    };

    // ---- code references of the body: inline spans outside fences, then fenced shell lines
    const SHELL = new Set(["", "sh", "bash", "shell", "zsh", "console"]);
    const FENCE = /^ *(`{3,}|~{3,})(.*)$/;
    type FenceLine = Item & { prompt: boolean };
    type Block = {
      ch: string;
      len: number;
      read: boolean;
      consoleFence: boolean;
      lines: FenceLine[];
    };
    const fenced: Item[] = [];
    const prose: string[] = [];
    // The lines of a console fence with a prompted line are read as commands; its other lines are
    // output. Every other read fence is read line by line.
    const readBlock = (block: Block): void => {
      const prompted = block.consoleFence && block.lines.some((l) => l.prompt);
      for (const l of block.lines)
        if (!prompted || l.prompt) fenced.push({ text: l.text, line: l.line });
    };
    let open: Block | undefined;
    for (const [idx, raw] of body.split("\n").entries()) {
      const line = raw.replace(/\r$/, "");
      const m = FENCE.exec(line);
      if (open === undefined) {
        if (m !== null && !((m[1] as string).startsWith("`") && (m[2] ?? "").includes("`"))) {
          const info = ((m[2] ?? "").trim().split(/\s+/)[0] ?? "").toLowerCase();
          open = {
            ch: (m[1] as string)[0] as string,
            len: (m[1] as string).length,
            read: SHELL.has(info),
            consoleFence: info === "console",
            lines: [],
          };
          prose.push("");
        } else prose.push(line);
        continue;
      }
      prose.push("");
      if (
        m !== null &&
        (m[1] as string)[0] === open.ch &&
        (m[1] as string).length >= open.len &&
        (m[2] ?? "").trim() === ""
      ) {
        readBlock(open);
        open = undefined;
        continue;
      }
      if (!open.read) continue;
      const text = line.replace(/^\s*\$ /, "").trim();
      if (text !== "" && !text.startsWith("#"))
        open.lines.push({ text, line: idx + 1, prompt: /^\s*\$ /.test(line) });
    }
    // A fence that the body leaves open is still read.
    if (open !== undefined) readBlock(open);

    const prosed = prose.join("\n");
    const lineAt = (index: number): number => {
      let n = 1;
      for (let i = 0; i < index; i++) if (prosed[i] === "\n") n++;
      return n;
    };
    const ESCAPABLE = /[!-\/:-@\[-`{-~]/;
    const spans: Item[] = [];
    for (let i = 0; i < prosed.length;) {
      const c = prosed[i] as string;
      if (c === "\\" && ESCAPABLE.test(prosed[i + 1] ?? "")) {
        i += 2;
        continue;
      }
      if (c !== "`") {
        i++;
        continue;
      }
      let j = i;
      while (prosed[j] === "`") j++;
      const run = j - i;
      let k = j;
      let close = -1;
      while (k < prosed.length) {
        if (prosed[k] !== "`") {
          k++;
          continue;
        }
        let e = k;
        while (prosed[e] === "`") e++;
        if (e - k === run) {
          close = k;
          break;
        }
        k = e;
      }
      if (close === -1) {
        i = j;
        continue;
      }
      let content = prosed.slice(j, close).replace(/\n/g, " ");
      if (
        content.length > 2 &&
        content.startsWith(" ") &&
        content.endsWith(" ") &&
        content.trim() !== ""
      )
        content = content.slice(1, -1);
      spans.push({ text: content.trim(), line: lineAt(i), inline: true });
      i = close + run;
    }

    for (const item of [...spans, ...fenced].sort((a, b) => a.line - b.line)) {
      if (item.text === "") continue;
      if (allow.has(item.text)) {
        skippedCount++;
        continue;
      }
      const segments = shellSegments(item.text);
      const only = segments.length === 1 ? segments[0] : undefined;
      if (only !== undefined && only.length === 1)
        checkToken(only[0] as string, item.line, false, item.inline === true);
      else for (const words of segments) checkCommand(words, item.line);
    }

    // ---- result
    const findings: Finding[] = unresolved.map((u) => ({ rule: u.rule, message: u.message }));
    const data = {
      checked,
      resolved,
      skipped: skippedCount,
      unresolved: unresolved.map((u) => ({ text: u.text, kind: u.kind, line: u.line })),
    };
    const summary =
      findings.length === 0
        ? `${NAME}: no finding (${checked} checked, ${skippedCount} skipped)`
        : `${NAME}: ${findings.length} unresolved reference(s) of ${checked} checked`;
    emit(findings.length === 0 ? 0 : 1, data, findings, summary);
  } catch (e) {
    if (!(e instanceof Failure)) throw e;
    precondition(e.message);
  }
})();
