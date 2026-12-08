// setup-golden-reconcile.ts — the regen of the setup golden fixtures (spec 0256 requirement 7; issue
// #2139, PR 3). The shell that recorded the fixtures is retired, so a regen RECONCILES the stored
// files with the TypeScript run instead of re-recording them: it computes the failures compare mode
// reports (failuresOf), writes nothing when there are none, and otherwise rewrites only the failing
// files, in the stored format. What only the shell could produce is never invented: a case whose
// fzf records would have to change is refused, naming the case, and nothing is written for it.
//
//   no compare-mode failure            nothing is written for the case
//   status, stderr differ              rewritten as the run
//   stdout differs                     rewritten as the run minus the `[answer]` echo lines (tag f),
//                                      the launcher line as `.sh` for a tag-(s) cell
//   tree.json differs                  rewritten in the serialize layout: `tree` from the run (for a
//                                      tag-(s) cell the stored launcher and service rows, TAG_S_PATHS,
//                                      replace the run's), `bakCount` and `curl` from the run, `fzf`
//                                      kept from the stored file
//   a stored file is missing           rewritten like a differing one (status, stdout, stderr)
//   tree.json missing or unparsable    refused: its fzf records have no TypeScript form
//   question sequence differs          refused: a new or changed question has no shell form
//
// API: failuresOf, renderTree, reconcileFiles.

import { comparable, ignoredBySTag, questionTexts } from "./setup-golden-deviations.ts";
import { fzfOfTree } from "./setup-golden-questions.ts";
import type { CaseResult } from "./setup-golden-run.ts";
import { GOLDEN_FILES } from "./setup-golden-types.ts";
import type { GoldenCase, GoldenName, GoldenText } from "./setup-golden-types.ts";

/** The rows of a JSON array, one per line (a diff reads line by line). */
function rows(items: readonly unknown[]): string {
  return items.length === 0
    ? "[]"
    : `[\n${items.map((i) => `    ${JSON.stringify(i)}`).join(",\n")}\n  ]`;
}

/** The text of `tree.json` in the layout every stored file has (the key order and one row per line). */
export function renderTree(parts: {
  readonly tree: readonly unknown[];
  readonly bakCount: unknown;
  readonly fzf: readonly unknown[];
  readonly curl: readonly unknown[];
}): string {
  return [
    "{",
    `  "tree": ${rows(parts.tree)},`,
    `  "bakCount": ${JSON.stringify(parts.bakCount)},`,
    `  "fzf": ${rows(parts.fzf)},`,
    `  "curl": ${rows(parts.curl)}`,
    "}",
    "",
  ].join("\n");
}

/**
 * The failures compare mode reports: the files whose comparable text differs (a stored file that is
 * absent counts as differing), and the two question lists when they differ. The questions are
 * compared only when `expected` holds a tree.json; compare mode always has one (it throws on a
 * missing file), and reconcile refuses a case without one before it calls this.
 */
export function failuresOf(
  c: GoldenCase,
  expected: Partial<GoldenText>,
  actual: GoldenText,
): { readonly files: readonly GoldenName[]; readonly questions?: readonly [string, string] } {
  const files = GOLDEN_FILES.filter((name) => {
    const stored = expected[name];
    return (
      stored === undefined ||
      comparable(name, stored, c.deviations) !== comparable(name, actual[name], c.deviations)
    );
  });
  const tree = expected["tree.json"];
  if (tree === undefined) return { files };
  const pair = questionTexts(c.cli, fzfOfTree(tree), actual.stdout);
  return pair[0] === pair[1] ? { files } : { files, questions: pair };
}

const refusal = (c: GoldenCase, leg: string, why: string): Error =>
  new Error(`golden refused for ${c.cli}/${c.id} [${leg}]: ${why}`);

/** The raw `tree` and `fzf` arrays of a stored tree.json (the fzf rows keep every stored field). */
function rawArrays(text: string): {
  readonly tree: readonly unknown[];
  readonly fzf: readonly unknown[];
} {
  const parsed: unknown = JSON.parse(text);
  const tree: unknown =
    typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "tree") : undefined;
  const fzf: unknown =
    typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "fzf") : undefined;
  if (!Array.isArray(tree) || !Array.isArray(fzf)) throw new Error("no tree or fzf array");
  return { tree, fzf };
}

const pathOf = (row: unknown): string => {
  const at: unknown =
    typeof row === "object" && row !== null ? Reflect.get(row, "path") : undefined;
  return typeof at === "string" ? at : "";
};

/** The tree rows of a tag-(s) cell: the run's rows, with the stored launcher and service rows in their place. */
function mergeTagS(run: readonly unknown[], stored: readonly unknown[]): unknown[] {
  const kept = [...run.filter((row) => !ignoredBySTag(row)), ...stored.filter(ignoredBySTag)];
  return kept.sort((a, b) => (pathOf(a) < pathOf(b) ? -1 : pathOf(a) > pathOf(b) ? 1 : 0));
}

/**
 * The texts to rewrite for one case, by file name; an empty object when the run passes compare mode.
 * Throws, naming the case, when the case must be refused (nothing is returned for it). `actual` is
 * `serialize(result)`; `stored` holds the stored files that exist.
 */
export function reconcileFiles(
  c: GoldenCase,
  leg: string,
  result: CaseResult,
  actual: GoldenText,
  stored: Partial<GoldenText>,
): Partial<GoldenText> {
  const text = stored["tree.json"];
  if (text === undefined) {
    throw refusal(
      c,
      leg,
      "tree.json.golden is missing, and its fzf records have no TypeScript form; restore the file",
    );
  }
  let kept: ReturnType<typeof rawArrays>;
  try {
    kept = rawArrays(text);
    fzfOfTree(text);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw refusal(
      c,
      leg,
      `tree.json.golden does not parse (${why}); its fzf records have no TypeScript form`,
    );
  }
  const { files, questions } = failuresOf(c, stored, actual);
  if (questions !== undefined) {
    const list = (lines: string): string => lines.trimEnd().replaceAll("\n", "; ");
    throw refusal(
      c,
      leg,
      `the question sequence differs from the stored fzf records: stored [${list(questions[0])}], run [${list(questions[1])}]; a new or changed question has no shell form, so the case is hand-edited`,
    );
  }
  const rewritten: Partial<Record<GoldenName, string>> = {};
  const tagS = c.deviations?.includes("s") === true;
  for (const name of files) {
    if (name === "tree.json") {
      rewritten["tree.json"] = renderTree({
        tree: tagS ? mergeTagS(result.tree, kept.tree) : result.tree,
        bakCount: result.bakCount,
        fzf: kept.fzf,
        curl: result.curlRecords,
      });
    } else if (name === "stdout") {
      rewritten.stdout = comparable("stdout", result.stdout, c.deviations);
    } else {
      rewritten[name] = actual[name];
    }
  }
  return rewritten;
}
