// base.ts — the base commit of a pull request, read through git, and the definition attribution of R6
// (spec 0325 R5, R6). The base is HEAD^1 of the merge ref, the same diff the gate reads.
//
// baseText(repo, file) is `git show HEAD^1:<file>`, or null when the base commit does not hold the file;
// it throws when git cannot read it. withBaseTaskfiles(repo, fn) extracts `git archive HEAD^1 Taskfile.yml
// taskfiles` into a mkdtemp directory, loads it, and removes the directory whatever fn does. A failure in
// any of these reads throws; the caller turns it into `all` (R6: an unreadable base selects all).
//
// definitionChanged(...) is R6: a capability whose reference entry differs between base and head, and, when
// a Taskfile changed, every capability whose closure text differs (its reached tasks and the structure of
// the tree: the variables and includes of every file).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { load } from "js-yaml";

import { closure } from "../ci-push/closure.ts";
import { loadTaskfileTree, type TaskfileTree } from "../taskfile-tree.ts";

export const BASE_REV = "HEAD^1";

const CAP_FILE = /^ci\/capabilities\/[^/]+\.ya?ml$/;

/** The text of `file` at the base commit `rev`, or null when that commit does not hold it. Throws when unreadable. */
export function baseText(repo: string, file: string, rev: string = BASE_REV): string | null {
  const listed = execFileSync("git", ["ls-tree", "--name-only", rev, "--", file], {
    cwd: repo,
    encoding: "utf8",
  });
  if (listed.trim() === "") return null;
  return execFileSync("git", ["show", `${rev}:${file}`], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Runs `fn` on the Taskfile tree of the base commit `rev`, extracted to a temporary directory that is removed after. */
export function withBaseTaskfiles<T>(
  repo: string,
  fn: (tree: TaskfileTree) => T,
  rev: string = BASE_REV,
): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-select-base-"));
  try {
    const tar = path.join(dir, "base.tar");
    const tree = path.join(dir, "tree");
    fs.mkdirSync(tree);
    execFileSync("git", ["archive", `--output=${tar}`, rev, "Taskfile.yml", "taskfiles"], {
      cwd: repo,
    });
    execFileSync("tar", ["-xf", tar, "-C", tree]);
    return fn(loadTaskfileTree(tree));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The capability entries of one reference file, by id, each as JSON. */
function entriesById(text: string | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (text === undefined || text === null) return out;
  const doc = load(text) as { capabilities?: unknown } | undefined;
  const caps = Array.isArray(doc?.capabilities) ? (doc?.capabilities as unknown[]) : [];
  for (const cap of caps) {
    const id = (cap as { id?: unknown } | null)?.id;
    if (typeof id === "string") out.set(id, JSON.stringify(cap));
  }
  return out;
}

/** The text a capability's Taskfile closure is made of: the reached tasks and the structure of the tree. */
export function closureText(tree: TaskfileTree, id: string): string {
  const reached = closure(tree, [`task ci:${id}`]).tasks;
  const defs = reached.map((name) => [name, tree.byName.get(name)?.definition ?? null]);
  // Every node's vars are in the structure, the root's included: a root var change marks every capability (accepted, fail-safe).
  const structure = tree.nodes.map((n) => [n.file, n.namespace, n.doc["vars"] ?? null, n.includes]);
  return JSON.stringify({ defs, structure });
}

/**
 * R6: the ids whose own definition changed. `readHead` returns a head file's text or undefined; `caps` are
 * the capabilities with their ids; `head` is the head Taskfile tree. Throws when the base cannot be read.
 */
export function definitionChanged(input: {
  repo: string;
  changed: readonly string[];
  caps: readonly { id: string }[];
  head: TaskfileTree;
  readHead: (file: string) => string | undefined;
  /** The base commit; HEAD^1 of the merge ref when omitted (the replay passes the merge base). */
  base?: string;
}): Set<string> {
  const { repo, changed, caps, head, readHead } = input;
  const rev = input.base ?? BASE_REV;
  const out = new Set<string>();
  for (const f of changed.filter((x) => CAP_FILE.test(x))) {
    const before = entriesById(baseText(repo, f, rev));
    const after = entriesById(readHead(f));
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(id) !== after.get(id)) out.add(id);
    }
  }
  const taskfileMoved = changed.some((f) => f === "Taskfile.yml" || f.startsWith("taskfiles/"));
  if (taskfileMoved) {
    const headText = new Map(caps.map((c) => [c.id, closureText(head, c.id)]));
    withBaseTaskfiles(
      repo,
      (base) => {
        for (const c of caps) if (closureText(base, c.id) !== headText.get(c.id)) out.add(c.id);
      },
      rev,
    );
  }
  return out;
}
