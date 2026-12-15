// ci-parity-matrix.ts — the GHA-only path-filter matrix of check-ci-parity as data rows.
//
// Replaces the batched `yq -i` edits of scripts/tests/test-check-ci-parity.sh (L720-815).
// One GHA-only fixture (no .gitlab-ci.yml: the reference edits would add an unrelated
// Arm 2 failure), one mutation per capability, ONE harness run per process (memoised):
// the two path-filter test files each call `matrixRun()`. A workflow file is only touched
// through the job (or `on:` of the dedicated workflow) of the capability under test.

import fs from "node:fs";
import path from "node:path";

import { editReference } from "./ci-reference-fixtures.ts";
import {
  capOf,
  editYaml,
  list,
  makeFixture,
  map,
  refPaths,
  runCheck,
  type CheckResult,
  type YMap,
} from "./ci-parity-fixture.ts";

/** Number of `  DRIFT:` blocks each mutated row must produce; the run-level count is their sum. */
export const ROW_DRIFT: Readonly<Record<string, number>> = {
  FX3: 1,
  FX4: 1,
  FX8: 1,
  FX9: 1,
  FX13: 1,
  FX15: 1,
  FX16: 1,
  UX8: 1,
  DF1: 1,
};
export const WANT_DRIFT: number = Object.values(ROW_DRIFT).reduce((a, b) => a + b, 0);

const triggers = (cap: YMap): YMap[] => list(cap["trigger"], "trigger").map((t) => map(t));
const trigger = (cap: YMap, on: string): YMap => {
  const t = triggers(cap).find((x) => x["on"] === on);
  if (t === undefined) throw new Error(`no '${on}' trigger`);
  return t;
};
const addPaths = (t: YMap, ...p: string[]) => void (t["paths"] = [...list(t["paths"] ?? []), ...p]);
const jobOf = (doc: YMap, name: string): YMap => map(map(doc["jobs"])[name], `job ${name}`);
const newStep = (id: string, filters: string): YMap => ({
  uses: "dorny/paths-filter@v3",
  id,
  with: { filters },
});

/**
 * Spec 0283 R3: the mutations below edit per-trigger lists, so expand the inherited capability list
 * first. A push trigger inherits nothing (spec 0309 R6), so only pull-request triggers gain it.
 */
function expandInherited(doc: YMap): void {
  for (const c of list(doc["capabilities"]).map((x) => map(x))) {
    const inherited = c["paths"];
    if (inherited === undefined) continue;
    for (const t of triggers(c))
      if (t["on"] === "pull-request" && t["paths"] === undefined) t["paths"] = [...list(inherited)];
    const cache = c["cache"];
    if (typeof cache === "object" && cache !== null && !Array.isArray(cache)) {
      const m = cache as YMap;
      if (m["files"] === undefined) m["files"] = [...list(inherited)];
    }
    delete c["paths"];
  }
}

function reference(doc: YMap): void {
  expandInherited(doc);
  const cap = (id: string) => capOf(doc, id);
  addPaths(trigger(cap("usage-storage"), "pull-request"), "zz/d/**"); // FX3
  list(cap("audit")["trigger"]).push({ on: "push", paths: ["zz/g/**"] }); // FX16
  trigger(cap("e2e"), "pull-request")["paths"] = "x"; // UX8: scalar reference paths
  for (const t of triggers(cap("usage-pricing"))) t["branches"] = ["zz-ref"]; // PF4 (R19)
}

function buildYml(doc: YMap): void {
  // FX13: check-description-length is a `ci-job` job, where a job without a
  // filter is the legitimate shape A, so the mutation also unrolls the `ci-job` step into its plain
  // provisioning steps: a bare filterless GitHub job against a filtered reference, as FX13 always meant.
  const bare = jobOf(doc, "check-description-length");
  bare["steps"] = list(bare["steps"]).flatMap((s) =>
    String(map(s)["uses"] ?? "").endsWith("/ci-job")
      ? [
          { uses: "actions/setup-node@v4", with: { "node-version": 24 } },
          { uses: "./.github/actions/setup-task" },
          { run: "task ci:check-description-length" },
        ]
      : [s],
  );
  // DF1: a re-added dorny/paths-filter step is rejected (spec 0285 R4).
  list(jobOf(doc, "figure-labels")["steps"]).push(
    newStep("filter", "figure-labels:\n  - zz/s/**\n"),
  );
}

/** Rewrite the `paths` list of `on.<event>` in the workflow TEXT, so quote styles stay under control. */
function rewriteEventPaths(
  file: string,
  event: string,
  rewrite: (paths: string[]) => string[],
): void {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const at = lines.findIndex((l) => l === `  ${event}:`);
  const p = lines.findIndex((l, i) => i > at && l === "    paths:");
  if (at < 0 || p < 0) throw new Error(`no ${event} paths in ${file}`);
  let end = p + 1;
  while (lines[end]?.startsWith("      - ")) end++;
  const old = lines.slice(p + 1, end).map((l) => l.slice(8).replace(/^["']|["']$/g, ""));
  const next = rewrite(old).map((v, i) => `      - ${i === 0 ? `'${v}'` : i === 1 ? v : `"${v}"`}`);
  lines.splice(p + 1, end - p - 1, ...next);
  fs.writeFileSync(file, lines.join("\n"));
}

function dedicated(wf: string): void {
  const edit = (name: string, f: (doc: YMap) => void) => editYaml(path.join(wf, name), f);
  const on = (d: YMap) => map(d["on"], "on");
  // Like `yq '.on.push.paths = ...'`: a missing event is created.
  const ev = (d: YMap, e: string) => map((on(d)[e] ??= {}), e);
  edit("usage-capture.yml", (d) => addPaths(ev(d, "push"), "zz/e/**")); // FX4
  // Issue #2321 step 5b: usage-attribution.yml, usage-dashboard.yml and scripting-conventions.yml are folded into
  // Build and deleted, and release-notes.yml into release-tests.yml. FX6 (a spelling variant of a dedicated
  // workflow's glob) and FX14 (an unfiltered reference against a filtered dedicated workflow) have no free portable
  // dedicated workflow left to host them, so their rows are retired. FX8 moves to the pull_request event of
  // usage-capture.yml and FX9 to the push event of usage-storage.yml: a negation and a paths-ignore are reported by
  // their own messages, not by the divergence block, so each host keeps its own divergence count. FX15 moves to
  // changeset-coverage.yml, which has no push trigger.
  edit("usage-capture.yml", (d) => addPaths(ev(d, "pull_request"), "!zz/neg/**")); // FX8
  edit("usage-storage.yml", (d) => void (ev(d, "push")["paths-ignore"] = ["docs/**"])); // FX9
  // FX15 is a text edit: a YAML round trip would drop the `# ci-capability:` annotation of the alert job.
  const cc = path.join(wf, "changeset-coverage.yml");
  const text = fs.readFileSync(cc, "utf8");
  const anchor = "on:\n  schedule:";
  if (!text.includes(anchor)) throw new Error(`FX15: no '${anchor}' in changeset-coverage.yml`);
  fs.writeFileSync(
    cc,
    text.replace(anchor, 'on:\n  push:\n    paths:\n      - "zz/f/**"\n  schedule:'),
  );
  edit("release-monorepo.yml", (d) => void delete on(d)["push"]); // PF1a
  edit("release-rehearsal.yml", (d) => {
    // PF1b: events declared without a filter
    on(d)["pull_request"] = null;
    on(d)["push"] = { branches: ["main"] };
  });
  rewriteEventPaths(path.join(wf, "release-tests.yml"), "pull_request", (p) =>
    [...p].reverse().concat(p[0] ?? ""),
  ); // PF2
  edit("usage-pricing.yml", (d) => {
    // PF4: branches differ from the reference (R19)
    ev(d, "pull_request")["branches"] = ["zz-gh"];
    ev(d, "push")["branches"] = ["zz-gh"];
  });
}

let memo: CheckResult | undefined;
/** Build the mutated GHA-only fixture and run the entry once per process. */
export function matrixRun(): CheckResult {
  if (memo !== undefined) return memo;
  const fx = makeFixture();
  fs.rmSync(path.join(fx, ".gitlab-ci.yml"), { force: true });
  const wf = path.join(fx, ".github", "workflows");
  editReference(fx, reference as (doc: Record<string, unknown>) => void);
  editYaml(path.join(wf, "build.yml"), buildYml);
  dedicated(wf);
  memo = runCheck(fx);
  return memo;
}
