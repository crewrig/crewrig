// Spec 0287 R32 (issue #2420): the aggregate `ci-result`. The truth table of verdict() over the rows of
// fixtures/ci-result.json, the mutants that each break one rule, the equality of the windows skip permission with
// the committed `jobs.windows.if` on every row of ci-windows-condition.json (spec R24), the group map read from the
// REAL capability reference, and the exit codes of the script (0 pass, 1 offender, 2 bad input or unreadable
// reference). The reference reader is loaded lazily: the spawn tests pin that it is read only when a Linux caller
// is skipped on a pull_request. The last block pins the ready-tier `windows` skip under the path selection (spec 0287
// R32, R36 as of 4.10.0, issue #2522). The delta of a reused ready run and the closed rule on `reuse` (spec 0329 R39,
// issue #2639) are pinned by rows generated here.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { evalJobIf, pushContext } from "../lib/ci-push/gha-if.ts";
import {
  dedupeRunId,
  parseSelected,
  QUEUE_ONLY_WINDOWS,
  reuseRunId,
  REQUIRED_JOBS,
  REUSE_DELTA,
  SKIP_RULES,
  verdict,
  type NeedResult,
  type VerdictInput,
} from "../ci-result.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

type Obj = Record<string, unknown>;
const REPO = path.resolve(import.meta.dirname, "..", "..");
const SCRIPT = path.join(REPO, "scripts", "ci-result.ts");
const FIXTURES = path.join(import.meta.dirname, "fixtures");
const LINUX = ["modules", "governance", "extensions", "integration"];
/** Spec 0329 R39, typed by hand: the delta jobs by caller. REUSE_DELTA is held to this text below. */
const DELTA: Record<string, string[]> = {
  governance: ["checks", "check-spec-id-reserved"],
  integration: ["skill-evals-attestation"],
};
/** The callers a reused ready run may skip (spec 0329 R39); governance and integration run the delta. */
const SKIPPABLE_LINUX = ["modules", "extensions"];

interface Row {
  name: string;
  event: string;
  selected: string;
  /** Overrides of the all-success base; `missing` removes the job. */
  results?: Record<string, string>;
  specOnly?: string;
  /** The `tier` output of `pr-scope` (spec 0287 R35); absent means none. */
  tier?: string;
  /** The `reuse` and `reuse-run-id` outputs of `pr-scope` (spec 0329 R38, R39); absent means the output is not set. */
  reuse?: string;
  reuseRunId?: string;
  /** The outputs of `push-dedupe` (spec 0287 R34); absent means none. */
  dedupe?: Record<string, string>;
  /** Delta outputs by `<caller> / <job>`, over the default `success` of a successful caller; null removes the output. */
  delta?: Record<string, string | null>;
  offenders: string[];
}
const TABLE = JSON.parse(fs.readFileSync(path.join(FIXTURES, "ci-result.json"), "utf8")) as {
  groups: Record<string, string[]>;
  rows: Row[];
};
const GROUPS = TABLE.groups;

/**
 * `toJSON(needs)` of a run: every required job succeeded, `row.results` overrides, pr-scope carries spec-only, and a
 * successful delta caller exports the result of its delta jobs, as the callee outputs of GitHub do.
 */
function needsOf(row: Row): Record<string, NeedResult> {
  const needs: Record<string, NeedResult> = {};
  for (const job of REQUIRED_JOBS) needs[job] = { result: "success" };
  // push-dedupe runs on a push only (spec 0287 R34): a skipped job on every other event.
  needs["push-dedupe"] = { result: row.event === "push" ? "success" : "skipped" };
  for (const [job, result] of Object.entries(row.results ?? {})) {
    if (result === "missing") delete needs[job];
    else needs[job] = { result };
  }
  const scope = needs["pr-scope"];
  if (
    scope !== undefined &&
    (row.specOnly !== undefined ||
      row.tier !== undefined ||
      row.reuse !== undefined ||
      row.reuseRunId !== undefined)
  )
    needs["pr-scope"] = {
      ...scope,
      outputs: {
        ...(row.specOnly === undefined ? {} : { "spec-only": row.specOnly }),
        ...(row.tier === undefined ? {} : { tier: row.tier }),
        ...(row.reuse === undefined ? {} : { reuse: row.reuse }),
        ...(row.reuseRunId === undefined ? {} : { "reuse-run-id": row.reuseRunId }),
      },
    };
  for (const [caller, jobs] of Object.entries(DELTA)) {
    const need = needs[caller];
    if (need === undefined) continue;
    const outputs: Record<string, string> = {};
    for (const job of jobs) {
      const given = row.delta?.[`${caller} / ${job}`];
      const value = given === undefined ? (need.result === "success" ? "success" : null) : given;
      if (value !== null) outputs[job] = value;
    }
    needs[caller] = { ...need, outputs };
  }
  const dedupe = needs["push-dedupe"];
  if (dedupe !== undefined && row.dedupe !== undefined)
    needs["push-dedupe"] = { ...dedupe, outputs: row.dedupe };
  return needs;
}
const inputOf = (row: Row): VerdictInput => ({
  event: row.event,
  needs: needsOf(row),
  selected: row.selected,
  groupIds: GROUPS,
});
const offendersOf = (input: VerdictInput): string[] =>
  verdict(input)
    .map((o) => o.job)
    .sort();
const wrong = (run: (i: VerdictInput) => string[]): string[] =>
  TABLE.rows
    .filter((r) => run(inputOf(r)).join() !== [...r.offenders].sort().join())
    .map((r) => r.name);

describe("verdict(): the truth table of the fixture", () => {
  it("holds the rows the contract names", () => {
    assert.ok(TABLE.rows.length >= 70);
    assert.ok(
      TABLE.rows.filter((r) => r.name.startsWith("reuse R39:")).length >= 150,
      "the R39 rows",
    );
    for (const g of LINUX) assert.ok((GROUPS[g] ?? []).length > 0, `${g} has ids`);
    const names = TABLE.rows.map((r) => r.name);
    assert.equal(new Set(names).size, names.length, "row names are unique");
    for (const e of ["pull_request", "merge_group", "push"])
      assert.ok(
        TABLE.rows.some((r) => r.event === e && r.offenders.length === 0),
        `${e} passes`,
      );
  });
  for (const row of TABLE.rows)
    it(row.name, () => {
      assert.deepEqual(offendersOf(inputOf(row)), [...row.offenders].sort());
    });
  it("every job x {failure, cancelled, unknown, missing} x event is red, naming exactly that job", () => {
    for (const job of REQUIRED_JOBS)
      for (const event of ["pull_request", "merge_group", "push"])
        for (const result of ["failure", "cancelled", "bogus", "missing"]) {
          const row: Row = {
            name: "",
            event,
            selected: "all",
            results: { [job]: result },
            offenders: [],
          };
          assert.deepEqual(offendersOf(inputOf(row)), [job], `${job} ${result} ${event}`);
        }
  });
  it("an offender carries the job, its result and a reason", () => {
    const [o] = verdict(
      inputOf({
        name: "",
        event: "push",
        selected: "all",
        results: { ratchet: "failure" },
        offenders: [],
      }),
    );
    assert.equal(o?.job, "ratchet");
    assert.equal(o?.result, "failure");
    assert.ok((o?.reason ?? "").length > 0);
  });
  it("an inherited property name is not a job result (own-property lookups)", () => {
    const needs = needsOf(TABLE.rows.find((r) => r.name === "push, every job success") as Row);
    const offenders = verdict({ event: "push", needs, selected: "all", groupIds: {} });
    assert.deepEqual(offenders, []);
    const odd = { ...needs, constructor: { result: "skipped" } };
    assert.deepEqual(offendersOf({ event: "push", needs: odd, selected: "all", groupIds: {} }), [
      "constructor",
    ]);
  });
});

describe("parseSelected(): the R28 grammar", () => {
  it("separates all, empty, malformed and a list", () => {
    assert.equal(parseSelected("all"), "all");
    assert.equal(parseSelected(""), "empty");
    for (const bad of ["x", "x,", ",x", ",a,,b,", ",A,", ", a,", "all,", ",all", ",a b,"])
      assert.equal(parseSelected(bad), "malformed", bad);
    assert.deepEqual([...(parseSelected(",a-1,b,") as Set<string>)].sort(), ["a-1", "b"]);
    assert.deepEqual([...(parseSelected(",") as Set<string>)], []);
  });
  it("a listed id named all is a list entry, not the all value", () => {
    assert.deepEqual([...(parseSelected(",all,") as Set<string>)], ["all"]);
  });
});

// ---- mutants: each one breaks one rule and must turn at least one row of the table red ----

type Rule = (input: VerdictInput) => boolean;
const original = { ...SKIP_RULES };
/** Runs `body` with `SKIP_RULES` replaced by `rules`, then restores it. */
function withRules<T>(rules: Record<string, Rule>, body: () => T): T {
  for (const k of Object.keys(SKIP_RULES)) delete SKIP_RULES[k];
  Object.assign(SKIP_RULES, rules);
  try {
    return body();
  } finally {
    for (const k of Object.keys(SKIP_RULES)) delete SKIP_RULES[k];
    Object.assign(SKIP_RULES, original);
  }
}
/** `i` with outputs of `push-dedupe` forced over its own. */
const withDedupe = (i: VerdictInput, outputs: Record<string, string>): VerdictInput => ({
  ...i,
  needs: {
    ...i.needs,
    "push-dedupe": {
      ...(i.needs["push-dedupe"] as NeedResult),
      outputs: { ...i.needs["push-dedupe"]?.outputs, ...outputs },
    },
  },
});
const prGateOk = (i: VerdictInput): boolean =>
  i.event === "pull_request" && i.needs["gate"]?.result === "success";
/** A Linux rule rebuilt from parts, so each mutant changes exactly one of them. */
function linuxRule(
  job: string,
  selectedOf: (s: string) => Set<string> | null,
  hit: (list: string, set: Set<string>, id: string) => boolean,
): Rule {
  return (i) => {
    if (dedupeRunId(i) !== undefined) return true;
    // Spec 0329 R39: the reuse rule of modules and extensions only, and only with gate green.
    if (
      SKIPPABLE_LINUX.includes(job) &&
      reuseRunId(i) !== undefined &&
      i.needs["gate"]?.result === "success"
    )
      return true;
    if (!prGateOk(i)) return false;
    const set = selectedOf(i.selected);
    if (set === null) return false;
    return (i.groupIds[job] ?? []).every((id) => !hit(i.selected, set, id));
  };
}
const strictSet = (s: string): Set<string> | null => {
  const p = parseSelected(s);
  return p instanceof Set ? p : null;
};
const exact = (_l: string, set: Set<string>, id: string): boolean => set.has(id);
const mutate = (make: (job: string) => Rule): Record<string, Rule> => ({
  ...original,
  ...Object.fromEntries(LINUX.map((j) => [j, make(j)])),
});

describe("mutants of the verdict are caught by the table", () => {
  it("the unmutated rebuilt rule agrees with the table (the mutants differ by one part only)", () => {
    const rules = mutate((j) => linuxRule(j, strictSet, exact));
    assert.deepEqual(
      withRules(rules, () => wrong(offendersOf)),
      [],
    );
  });
  const mutants: [string, () => Record<string, Rule>][] = [
    ["ignore `selected`", () => mutate(() => prGateOk)],
    [
      "treat `all` as a list (and empty as no list)",
      () => mutate((j) => linuxRule(j, (s) => new Set(s.split(",")), exact)),
    ],
    [
      "match an id by substring instead of `,id,`",
      () => mutate((j) => linuxRule(j, strictSet, (l, _s, id) => l.includes(id))),
    ],
    [
      "drop the windows rule",
      () => {
        const { windows: _w, ...rest } = original;
        return rest;
      },
    ],
    ["accept every skip", () => Object.fromEntries([...REQUIRED_JOBS].map((j) => [j, () => true]))],
    [
      "ignore the event on the Linux rule",
      () => mutate((j) => (i) => linuxRule(j, strictSet, exact)({ ...i, event: "pull_request" })),
    ],
    [
      "ignore the gate result on the Linux rule",
      () =>
        mutate(
          (j) => (i) =>
            linuxRule(
              j,
              strictSet,
              exact,
            )({ ...i, needs: { ...i.needs, gate: { result: "success" } } }),
        ),
    ],
    ["drop the dedupe rule of gate", () => ({ ...original, gate: () => false })],
    [
      "dedupe skip permitted whatever the event",
      () => ({
        ...original,
        gate: (i) => original["gate"]?.({ ...i, event: "push" }) ?? false,
      }),
    ],
    [
      "dedupe skip permitted whatever the deduped output",
      () => ({
        ...original,
        gate: (i) => original["gate"]?.(withDedupe(i, { deduped: "true" })) ?? false,
      }),
    ],
    [
      "dedupe skip permitted with an empty run-id",
      () => ({
        ...original,
        gate: (i) => original["gate"]?.(withDedupe(i, { "run-id": "1" })) ?? false,
      }),
    ],
    [
      "dedupe skip permitted whatever the push-dedupe result",
      () => ({
        ...original,
        gate: (i) =>
          original["gate"]?.({
            ...i,
            needs: {
              ...i.needs,
              "push-dedupe": { ...(i.needs["push-dedupe"] as NeedResult), result: "success" },
            },
          }) ?? false,
      }),
    ],
    [
      "ratchet inherits the dedupe skip",
      () => ({ ...original, ratchet: original["gate"] as Rule }),
    ],
    [
      "pr-scope inherits the dedupe skip",
      () => ({ ...original, "pr-scope": original["gate"] as Rule }),
    ],
    ["push-dedupe skipped on a push", () => ({ ...original, "push-dedupe": () => true })],
    [
      "drop the push-dedupe rule",
      () => {
        const { "push-dedupe": _p, ...rest } = original;
        return rest;
      },
    ],
    [
      "windows loses its dedupe operand",
      () => ({
        ...original,
        windows: (i) => original["windows"]?.({ ...i, event: "pull_request" }) ?? false,
      }),
    ],
    [
      "windows skipped whatever the event",
      () => ({
        ...original,
        windows: (i) => original["windows"]?.({ ...i, event: "pull_request" }) ?? false,
      }),
    ],
    [
      "windows skipped whatever pr-scope result",
      () => ({
        ...original,
        windows: (i) =>
          original["windows"]?.({
            ...i,
            needs: {
              ...i.needs,
              "pr-scope": { ...(i.needs["pr-scope"] as NeedResult), result: "success" },
            },
          }) ?? false,
      }),
    ],
  ];
  for (const [name, rules] of mutants)
    it(`mutant: ${name}`, () => {
      assert.ok(withRules(rules(), () => wrong(offendersOf)).length > 0);
    });
  const resultMutants: [string, string][] = [
    ["ignore cancelled", "cancelled"],
    ["ignore failure", "failure"],
    ["accept an unknown result", "bogus"],
  ];
  for (const [name, bad] of resultMutants)
    it(`mutant: ${name}`, () => {
      const run = (i: VerdictInput): string[] =>
        offendersOf({
          ...i,
          needs: Object.fromEntries(
            Object.entries(i.needs).map(([k, v]) => [
              k,
              v.result === bad || (bad === "bogus" && v.result === "weird")
                ? { ...v, result: "success" }
                : v,
            ]),
          ),
        });
      assert.ok(wrong(run).length > 0);
    });
  // Spec 0287 R32, R35: the draft skip row. Each mutant widens or narrows the windows rule by one part.
  const windowsMutants: [string, Rule][] = [
    [
      "skip permitted at ready too",
      (i) =>
        original["windows"]?.(i) === true ||
        (i.event === "pull_request" &&
          i.needs["pr-scope"]?.result === "success" &&
          i.needs["pr-scope"]?.outputs?.["tier"] === "ready"),
    ],
    [
      "skip permitted at any tier",
      (i) =>
        original["windows"]?.(i) === true ||
        (i.event === "pull_request" && i.needs["pr-scope"]?.result === "success"),
    ],
    [
      "draft skip permitted whatever the pr-scope result",
      (i) =>
        original["windows"]?.({
          ...i,
          needs: {
            ...i.needs,
            "pr-scope": { ...(i.needs["pr-scope"] as NeedResult), result: "success" },
          },
        }) === true,
    ],
    [
      "draft skip permitted on any event",
      (i) => original["windows"]?.({ ...i, event: "pull_request" }) === true,
    ],
    [
      "draft skip permitted with an empty tier",
      (i) =>
        original["windows"]?.(i) === true ||
        (i.event === "pull_request" &&
          i.needs["pr-scope"]?.result === "success" &&
          i.needs["pr-scope"]?.outputs?.["tier"] === ""),
    ],
    [
      "draft skip not permitted (the pre-#2423 rule)",
      (i) =>
        i.event === "pull_request" &&
        i.needs["pr-scope"]?.result === "success" &&
        i.needs["pr-scope"]?.outputs?.["spec-only"] === "true",
    ],
    [
      "tier compared without case",
      (i) =>
        original["windows"]?.(i) === true ||
        (i.event === "pull_request" &&
          i.needs["pr-scope"]?.result === "success" &&
          i.needs["pr-scope"]?.outputs?.["tier"]?.toLowerCase() === "draft"),
    ],
  ];
  for (const [name, rule] of windowsMutants)
    it(`mutant of the windows rule: ${name}`, () => {
      assert.ok(withRules({ ...original, windows: rule }, () => wrong(offendersOf)).length > 0);
    });
  it("the draft skip rule leaves every other caller unchanged: gate, ratchet and the Linux callers are refused at draft", () => {
    for (const job of [
      "gate",
      "ratchet",
      "lint-typescript",
      "modules",
      "governance",
      "extensions",
      "integration",
    ]) {
      const row: Row = {
        name: "",
        event: "pull_request",
        selected: "all",
        results: { [job]: "skipped" },
        specOnly: "false",
        tier: "draft",
        offenders: [],
      };
      assert.deepEqual(offendersOf(inputOf(row)), [job], job);
    }
  });
  it("mutant: a missing job passes", () => {
    const run = (i: VerdictInput): string[] =>
      offendersOf({
        ...i,
        needs: {
          ...Object.fromEntries(REQUIRED_JOBS.map((j) => [j, { result: "success" }])),
          ...i.needs,
        },
      });
    assert.ok(wrong(run).length > 0);
  });
});

// ---- equality with the committed windows condition (spec R24) ----

interface WinRow {
  event: string;
  result: "success" | "failure";
  output: string | null;
  /** The `tier` output of pr-scope; absent means no tier output at all. */
  tier?: string;
  dedupe?: { result: string; deduped: string | null };
  expected: "run" | "skip";
}
const WIN_ROWS = JSON.parse(
  fs.readFileSync(path.join(FIXTURES, "ci-windows-condition.json"), "utf8"),
) as WinRow[];
const buildDoc = yaml.load(
  fs.readFileSync(path.join(REPO, ".github", "workflows", "build.yml"), "utf8"),
) as {
  jobs: Record<string, Record<string, unknown>>;
};
const WIN_IF = String(buildDoc.jobs["windows"]?.["if"]);

describe("the windows skip permission equals the committed `jobs.windows.if` (spec 0287 R23, R24, R34)", () => {
  /** The `push-dedupe` state of a row: its own, or the one of a run with no deduplication. */
  const dedupeOf = (row: WinRow): { result: string; deduped: string | null } =>
    row.dedupe ??
    (row.event === "push"
      ? { result: "success", deduped: "false" }
      : { result: "skipped", deduped: null });
  const dedupeNeed = (row: WinRow): NeedResult => {
    const d = dedupeOf(row);
    return {
      result: d.result,
      outputs: d.deduped === null ? {} : { deduped: d.deduped, "run-id": "50360663356" },
    };
  };
  const scopeOutputs = (row: WinRow): Record<string, string> => ({
    ...(row.output === null ? {} : { "spec-only": row.output }),
    ...(row.tier === undefined ? {} : { tier: row.tier }),
  });
  const permitted = (row: WinRow): boolean =>
    SKIP_RULES["windows"]?.({
      event: row.event,
      needs: {
        "pr-scope": {
          result: row.result,
          outputs: scopeOutputs(row),
        },
        "push-dedupe": dedupeNeed(row),
      },
      selected: "all",
      groupIds: GROUPS,
    }) ?? false;
  const jobRuns = (row: WinRow): boolean =>
    evalJobIf(WIN_IF, {
      ...pushContext("main"),
      event_name: row.event,
      success: row.result === "success",
      cancelled: false,
      needs: {
        "pr-scope": {
          result: row.result,
          outputs: {
            "spec-only": row.output ?? "",
            ...(row.tier === undefined ? {} : { tier: row.tier }),
          },
        },
        "push-dedupe": {
          result: dedupeOf(row).result,
          outputs: { deduped: dedupeOf(row).deduped ?? "" },
        },
      },
    });
  it("agrees on every row of ci-windows-condition.json, merge_group rows included", () => {
    assert.ok(WIN_ROWS.length >= 154, "the tier column is part of the table");
    assert.ok(WIN_ROWS.some((r) => r.tier === "draft" && r.expected === "skip"));
    for (const row of WIN_ROWS) assert.equal(permitted(row), !jobRuns(row), JSON.stringify(row));
  });
  it("verdict() reports windows exactly when the committed condition runs it", () => {
    for (const row of WIN_ROWS) {
      const needs: Record<string, NeedResult> = Object.fromEntries(
        REQUIRED_JOBS.map((j) => [j, { result: "success" }]),
      );
      needs["pr-scope"] = { result: row.result, outputs: scopeOutputs(row) };
      needs["push-dedupe"] = dedupeNeed(row);
      needs["windows"] = { result: "skipped" };
      const red = verdict({ event: row.event, needs, selected: "all", groupIds: GROUPS }).some(
        (o) => o.job === "windows",
      );
      assert.equal(red, jobRuns(row), JSON.stringify(row));
    }
  });
});

// ---- the group map of the REAL reference, and the script's exit codes ----

const real = readCapabilities(readReference(REPO).doc);
const realGroups = (g: string): string[] => real.filter((c) => c.group === g).map((c) => c.id);

function run(env: Record<string, string | undefined>, repoDir?: string) {
  const base: Record<string, string | undefined> = { ...process.env };
  for (const k of Object.keys(base))
    if (/^(GITHUB_|NEEDS_|SELECTED$|REPO_DIR$)/.test(k)) delete base[k];
  const merged = { ...base, ...env, ...(repoDir === undefined ? {} : { REPO_DIR: repoDir }) };
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT],
    {
      encoding: "utf8",
      env: Object.fromEntries(
        Object.entries(merged).filter(([, v]) => v !== undefined),
      ) as NodeJS.ProcessEnv,
    },
  );
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const needsJson = (results: Record<string, string> = {}, specOnly?: string): string =>
  JSON.stringify(
    Object.fromEntries(
      REQUIRED_JOBS.map((j) => [
        j,
        {
          result: results[j] ?? "success",
          outputs: j === "pr-scope" && specOnly !== undefined ? { "spec-only": specOnly } : {},
        },
      ]),
    ),
  );
const envOf = (
  event: string,
  selected: string,
  results: Record<string, string> = {},
  specOnly?: string,
) => ({
  NEEDS_JSON: needsJson(results, specOnly),
  GITHUB_EVENT_NAME: event,
  SELECTED: selected,
});
const withTmp = <T>(body: (dir: string) => T): T => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-result-"));
  try {
    return body(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

describe("the group map comes from the real capability reference", () => {
  it("modules, governance, extensions and integration are non-empty; ci-result and pr-scope are in none", () => {
    for (const g of LINUX) assert.ok(realGroups(g).length > 0, `${g} is non-empty`);
    for (const id of ["ci-result", "pr-scope"])
      for (const g of LINUX) assert.ok(!realGroups(g).includes(id), `${id} is not in ${g}`);
    assert.ok(real.some((c) => c.id === "ci-result" && c.group === "gate"));
  });
  for (const g of LINUX)
    it(`${g}: a skip is red when selected lists one of its ids, green when it lists only ids of other groups`, () => {
      const id = realGroups(g)[0] ?? "";
      const skipped = { [g]: "skipped" };
      const red = run(envOf("pull_request", `,${id},`, skipped));
      assert.equal(red.code, 1, red.err);
      assert.match(red.err, new RegExp(`ci-result: ${g} skipped`));
      assert.match(red.out, /reader: loaded/);
      const others = LINUX.filter((o) => o !== g).flatMap(realGroups);
      const green = run(
        envOf("pull_request", `,${[...others, "ci-result", "pr-scope"].join(",")},`, skipped),
      );
      assert.equal(green.code, 0, green.err);
      assert.match(green.out, /reader: loaded/);
    });
  it("a selected list naming only ci-result and pr-scope permits every Linux caller to be skipped", () => {
    const all = Object.fromEntries(LINUX.map((g) => [g, "skipped"]));
    const r = run(envOf("pull_request", ",ci-result,pr-scope,", all));
    assert.equal(r.code, 0, r.err);
  });
});

describe("exit codes and lazy reference read of scripts/ci-result.ts", () => {
  it("0: every job succeeded, the reader is not loaded, every `job result` line is printed", () => {
    const r = run(envOf("pull_request", "all"));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /reader: not loaded/);
    for (const j of REQUIRED_JOBS) assert.match(r.out, new RegExp(`^${j} success$`, "m"));
    assert.match(r.out, /ci-result: pass/);
  });
  it("1: one offender, named on stderr, nothing named for the passing jobs", () => {
    const r = run(envOf("merge_group", "all", { ratchet: "failure" }));
    assert.equal(r.code, 1);
    assert.match(r.err, /ci-result: ratchet failure/);
    assert.ok(!/ci-result: gate/.test(r.err));
  });
  it("1: every offender is listed", () => {
    const r = run(envOf("push", "all", { ratchet: "failure", windows: "cancelled" }));
    assert.equal(r.code, 1);
    assert.match(r.err, /ratchet failure/);
    assert.match(r.err, /windows cancelled/);
  });
  it("0: windows skipped on the R23 row passes without reading the reference", () => {
    const r = run(
      envOf("pull_request", "all", { windows: "skipped" }, "true"),
      path.join(os.tmpdir(), "no-such-repo-ci-result"),
    );
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /reader: not loaded/);
  });
  it("0 for windows skipped at tier draft, 1 at ready: the CLI reads the tier output of pr-scope", () => {
    const withTier = (tier: string): Record<string, string> => {
      const needs = JSON.parse(needsJson({ windows: "skipped" })) as Record<string, Obj>;
      needs["pr-scope"] = { result: "success", outputs: { "spec-only": "false", tier } };
      return {
        NEEDS_JSON: JSON.stringify(needs),
        GITHUB_EVENT_NAME: "pull_request",
        SELECTED: "all",
      };
    };
    const draft = run(withTier("draft"), path.join(os.tmpdir(), "no-such-repo-ci-result"));
    assert.equal(draft.code, 0, draft.err);
    const ready = run(withTier("ready"));
    assert.equal(ready.code, 1);
    assert.match(ready.err, /ci-result: windows skipped/);
  });
  for (const [name, raw] of [
    ["unset", undefined],
    ["blank", "  "],
    ["invalid JSON", "{nope"],
    ["an array", "[]"],
    ["a null", "null"],
    ["an entry with no result", '{"gate":{}}'],
    ["a non-string result", '{"gate":{"result":1}}'],
    ["a scalar entry", '{"gate":"success"}'],
    ["a non-object outputs", '{"gate":{"result":"success","outputs":[]}}'],
    ["a non-string output value", '{"gate":{"result":"success","outputs":{"a":true}}}'],
  ] as [string, string | undefined][])
    it(`2: NEEDS_JSON ${name}`, () => {
      const r = run({ NEEDS_JSON: raw, GITHUB_EVENT_NAME: "push", SELECTED: "all" });
      assert.equal(r.code, 2);
      assert.match(r.err, /^ci-result: NEEDS_JSON/m);
    });
  it("2: the reference is unreadable (REPO_DIR holds no ci/capabilities) when a Linux caller is skipped on a pull_request", () =>
    withTmp((dir) => {
      const r = run(envOf("pull_request", ",docs-only,", { modules: "skipped" }), dir);
      assert.equal(r.code, 2);
      assert.match(r.err, /ci-result: reference unreadable/);
    }));
  it("2: an empty ci/capabilities directory is an unreadable reference too", () =>
    withTmp((dir) => {
      fs.mkdirSync(path.join(dir, "ci", "capabilities"), { recursive: true });
      const r = run(envOf("pull_request", ",docs-only,", { integration: "skipped" }), dir);
      assert.equal(r.code, 2, r.err);
    }));
  // The reader is loaded only for a skipped Linux caller on a pull_request: with an unreadable reference, every
  // other row keeps its verdict (0 or 1) and reports `reader: not loaded`.
  const lazy: [string, string, string, Record<string, string>, number][] = [
    ["a pull_request where nothing is skipped", "pull_request", ",docs-only,", {}, 0],
    ["a pull_request where gate failed", "pull_request", "all", { gate: "failure" }, 1],
    [
      "a merge_group where a Linux caller is skipped",
      "merge_group",
      ",docs-only,",
      { modules: "skipped" },
      1,
    ],
    ["a push where a Linux caller is skipped", "push", ",docs-only,", { governance: "skipped" }, 1],
    [
      "a pull_request where only ratchet is skipped",
      "pull_request",
      ",docs-only,",
      { ratchet: "skipped" },
      1,
    ],
  ];
  for (const [name, event, selected, results, code] of lazy)
    it(`the reader is not loaded on ${name}`, () =>
      withTmp((dir) => {
        const r = run(envOf(event, selected, results), dir);
        assert.equal(r.code, code, r.err);
        assert.match(r.out, /reader: not loaded/);
      }));
  it("the reader is loaded on a pull_request where a Linux caller is skipped, and a bad reference is then fatal", () =>
    withTmp((dir) => {
      for (const g of LINUX) {
        const r = run(envOf("pull_request", ",docs-only,", { [g]: "skipped" }), dir);
        assert.equal(r.code, 2, `${g}: ${r.err}`);
      }
    }));
  it("an unset GITHUB_EVENT_NAME is no pull_request: a skipped Linux caller is red without reading the reference", () =>
    withTmp((dir) => {
      const { GITHUB_EVENT_NAME: _e, ...env } = envOf("push", ",docs-only,", {
        modules: "skipped",
      });
      const r = run(env, dir);
      assert.equal(r.code, 1, r.err);
      assert.match(r.out, /reader: not loaded/);
    }));
});

describe("a deduplicated push cites the merge_group run (spec 0287 R34)", () => {
  const RUN_ID = "50360663356";
  /** NEEDS_JSON of a push whose six R34 callers were skipped, `push-dedupe` carrying `outputs`. */
  const dedupedNeeds = (outputs: Record<string, string>, dedupeResult = "success"): string =>
    JSON.stringify(
      Object.fromEntries(
        REQUIRED_JOBS.map((j) => [
          j,
          j === "push-dedupe"
            ? { result: dedupeResult, outputs }
            : { result: ["gate", "windows", ...LINUX].includes(j) ? "skipped" : "success" },
        ]),
      ),
    );
  const pushEnv = (outputs: Record<string, string>, summary?: string) => ({
    NEEDS_JSON: dedupedNeeds(outputs),
    GITHUB_EVENT_NAME: "push",
    SELECTED: "all",
    GITHUB_STEP_SUMMARY: summary,
  });
  it("0: the run id is written to the file named by GITHUB_STEP_SUMMARY and printed", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run(pushEnv({ deduped: "true", "run-id": RUN_ID }, summary));
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /ci-result: pass/);
      assert.match(r.out, new RegExp(`merge_group run ${RUN_ID}`));
      assert.match(fs.readFileSync(summary, "utf8"), new RegExp(`merge_group run ${RUN_ID}`));
    }));
  it("0: an unset GITHUB_STEP_SUMMARY does not fail the pass, and the reader is not loaded", () => {
    const r = run(pushEnv({ deduped: "true", "run-id": RUN_ID }));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /reader: not loaded/);
  });
  it("0: an unwritable GITHUB_STEP_SUMMARY is reported on stderr and does not turn the pass red", () =>
    withTmp((dir) => {
      const r = run(pushEnv({ deduped: "true", "run-id": RUN_ID }, path.join(dir, "no", "such")));
      assert.equal(r.code, 0, r.err);
      assert.match(r.err, /the job summary is not written/);
    }));
  it("1: deduped false is red and writes no summary", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run(pushEnv({ deduped: "false", "run-id": "" }, summary));
      assert.equal(r.code, 1);
      assert.match(r.err, /ci-result: gate skipped/);
      assert.ok(!fs.existsSync(summary));
    }));
  it("1: an empty run-id is red and writes no summary", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run(pushEnv({ deduped: "true", "run-id": "" }, summary));
      assert.equal(r.code, 1);
      assert.ok(!fs.existsSync(summary));
    }));
  it("a push that ran every job passes without citing a run", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run({ ...envOf("push", "all"), GITHUB_STEP_SUMMARY: summary });
      assert.equal(r.code, 0, r.err);
      assert.ok(!/merge_group run/.test(r.out));
      assert.ok(!fs.existsSync(summary));
    }));
  it("a pull_request carrying dedupe outputs writes no summary", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const needs = JSON.parse(needsJson()) as Record<string, NeedResult>;
      needs["push-dedupe"] = { result: "success", outputs: { deduped: "true", "run-id": RUN_ID } };
      const r = run({
        NEEDS_JSON: JSON.stringify(needs),
        GITHUB_EVENT_NAME: "pull_request",
        SELECTED: "all",
        GITHUB_STEP_SUMMARY: summary,
      });
      assert.equal(r.code, 0, r.err);
      assert.ok(!fs.existsSync(summary));
    }));
});

// Spec 0287 R28 (issue #2475): ratchet and lint-typescript skip only on a pull request at draft or ready, when pr-scope
// succeeded and its `selected` names other paths; an empty, `all` or malformed selection, any other tier and any other
// event refuse it (R32).
describe("ratchet and lint-typescript skip only when the path selection leaves them out (spec 0287 R28)", () => {
  const requiredSkip = (
    job: string,
    tier: string,
    selected: string | undefined,
    scope: "success" | "failure" = "success",
    event = "pull_request",
  ): string[] => {
    const needs = needsOf({
      name: "",
      event,
      selected: "all",
      results: { [job]: "skipped", "pr-scope": scope },
      specOnly: "false",
      tier,
      offenders: [],
    });
    const outputs = needs["pr-scope"]?.outputs;
    if (outputs !== undefined && selected !== undefined) outputs["selected"] = selected;
    return verdict({ event, needs, selected: "all", groupIds: GROUPS }).map((o) => o.job);
  };
  /** Every shape of the pr-scope `selected` output: other ids, the job's id, empty, all, malformed, absent. */
  const selections = (job: string): (string | undefined)[] => [
    ",other-job,",
    `,${job},`,
    "",
    "all",
    "not a list",
    undefined,
  ];
  for (const job of ["ratchet", "lint-typescript"]) {
    it(`${job}: a skip at draft or ready is permitted when the selection names other paths`, () => {
      assert.deepEqual(requiredSkip(job, "draft", ",other-job,"), [], job);
      assert.deepEqual(requiredSkip(job, "ready", ",other-job,"), [], job);
    });
    it(`${job}: a skip is refused when the selection names it, is empty, is all or is malformed`, () => {
      for (const selected of [`,${job},`, "", "all", "not a list"])
        assert.deepEqual(requiredSkip(job, "draft", selected), [job], `${job} ${selected}`);
    });
    it(`${job}: a skip is refused at full, with pr-scope failed, or without a selected output`, () => {
      assert.deepEqual(requiredSkip(job, "full", ",other-job,"), [job], job);
      assert.ok(requiredSkip(job, "draft", ",other-job,", "failure").includes(job), job);
      assert.deepEqual(requiredSkip(job, "draft", undefined), [job], `${job} without selected`);
    });
    it(`${job}: a skip at tier full on a pull_request is refused whatever selected holds`, () => {
      for (const selected of selections(job))
        assert.deepEqual(requiredSkip(job, "full", selected), [job], `${job} ${String(selected)}`);
    });
    // The draft and ready rows isolate the event guard: on a pull_request, the narrow selection permits them.
    for (const event of ["merge_group", "push"])
      it(`${job}: a skip on ${event} is refused at every tier, whatever selected holds`, () => {
        for (const tier of ["draft", "ready", "queue", "push", "full"])
          for (const selected of selections(job))
            assert.deepEqual(
              requiredSkip(job, tier, selected, "success", event),
              [job],
              `${job} ${event} ${tier} ${String(selected)}`,
            );
      });
  }
});

// ---- Spec 0329 R39 (b), issue #2492: the skip rule of a reused ready run ----

const FOUR = ["ratchet", "lint-typescript", ...SKIPPABLE_LINUX];
const reuseRows = TABLE.rows.filter((r) => r.name.startsWith("reuse R39:"));

describe("the reuse skip rule of R39 (b): the table rows", () => {
  it("accepts each of the four skippable jobs skipped on a reused ready run, and refuses every row that differs by one part", () => {
    for (const job of FOUR) {
      const accept = reuseRows.filter(
        (r) => r.name === `reuse R39: ${job} skipped on a reused ready run passes`,
      );
      assert.equal(accept.length, 1, job);
      assert.deepEqual(accept[0]?.offenders, [], job);
      assert.equal(accept[0]?.reuse, "true");
      assert.match(accept[0]?.reuseRunId ?? "", /^[1-9][0-9]*$/);
      const refused = reuseRows.filter(
        (r) => r.name.startsWith(`reuse R39: ${job} skipped `) && r.offenders.length > 0,
      );
      assert.ok(refused.length >= 18, `${job}: ${refused.length} refusals`);
    }
  });
  it("covers an empty and a non-digit run id, draft, queue, full, push, merge_group, reuse false or empty, pr-scope failed, gate failed or skipped", () => {
    const names = reuseRows.map((r) => r.name).join("\n");
    for (const part of [
      "an empty run id",
      "a non-digit run id",
      "at tier draft",
      "at tier queue",
      "at tier full",
      "on push",
      "on merge_group",
      "with reuse false",
      "with an empty reuse",
      "with pr-scope failed",
      "with gate failed",
      "with gate skipped",
    ])
      assert.ok(names.includes(part), part);
  });
  it("refuses a skipped governance or integration on a reused ready run", () => {
    for (const job of ["governance", "integration"]) {
      const rows = reuseRows.filter((r) => r.name.startsWith(`reuse R39: ${job} skipped `));
      assert.ok(rows.length >= 18, `${job}: ${rows.length} rows`);
      for (const r of rows) assert.ok(r.offenders.includes(job), r.name);
    }
  });
  for (const row of reuseRows)
    it(row.name, () => {
      assert.deepEqual(offendersOf(inputOf(row)), [...row.offenders].sort());
    });
});

describe("reuseRunId(): the run id of a reused ready run (R39)", () => {
  const input = (
    outputs: Record<string, string>,
    event = "pull_request",
    result = "success",
  ): VerdictInput => ({
    event,
    needs: { "pr-scope": { result, outputs } },
    selected: "all",
    groupIds: {},
  });
  const ok = { tier: "ready", reuse: "true", "reuse-run-id": "50609686340" };
  it("is the run id when every part holds", () => {
    assert.equal(reuseRunId(input(ok)), "50609686340");
  });
  it("is undefined when one part differs", () => {
    assert.equal(reuseRunId(input(ok, "push")), undefined);
    assert.equal(reuseRunId(input(ok, "merge_group")), undefined);
    assert.equal(reuseRunId(input(ok, "pull_request", "failure")), undefined);
    assert.equal(reuseRunId(input({ ...ok, tier: "draft" })), undefined);
    assert.equal(reuseRunId(input({ ...ok, reuse: "false" })), undefined);
    assert.equal(reuseRunId(input({ ...ok, reuse: "" })), undefined);
    for (const id of ["", "abc", "0", "01", "1.5", " 12", "12 ", "12\n", "1e3", "-4"])
      assert.equal(reuseRunId(input({ ...ok, "reuse-run-id": id })), undefined, JSON.stringify(id));
    assert.equal(reuseRunId({ ...input(ok), needs: {} }), undefined, "no pr-scope");
  });
});

describe("mutants of the reuse rule are caught by the R39 rows", () => {
  type Transform = (i: VerdictInput) => VerdictInput;
  const scopeOutputs = (i: VerdictInput, over: Record<string, string>): VerdictInput => ({
    ...i,
    needs: {
      ...i.needs,
      "pr-scope": {
        ...(i.needs["pr-scope"] as NeedResult),
        outputs: { ...i.needs["pr-scope"]?.outputs, ...over },
      },
    },
  });
  /** Every skip rule of the four skippable jobs, evaluated on `transform(input)` in place of the input. */
  const via = (transform: Transform): Record<string, Rule> => ({
    ...original,
    ...Object.fromEntries(
      FOUR.map((j) => [j, (i: VerdictInput) => (original[j] as Rule)(transform(i))]),
    ),
  });
  const mutants: [string, Transform][] = [
    ["ignores the tier (reads ready)", (i) => scopeOutputs(i, { tier: "ready" })],
    ["ignores the event (reads pull_request)", (i) => ({ ...i, event: "pull_request" })],
    ["ignores an empty or malformed run id", (i) => scopeOutputs(i, { "reuse-run-id": "1" })],
    ["ignores the reuse value (reads true)", (i) => scopeOutputs(i, { reuse: "true" })],
    [
      "ignores the pr-scope result",
      (i) => ({
        ...i,
        needs: {
          ...i.needs,
          "pr-scope": { ...(i.needs["pr-scope"] as NeedResult), result: "success" },
        },
      }),
    ],
    [
      "ignores the gate result of a Linux caller",
      (i) => ({ ...i, needs: { ...i.needs, gate: { result: "success" } } }),
    ],
  ];
  it("the unmutated rules agree with every row", () => {
    assert.deepEqual(wrong(offendersOf), []);
  });
  for (const [name, transform] of mutants)
    it(`mutant: the rule ${name} turns a row red`, () => {
      const red = withRules(via(transform), () => wrong(offendersOf));
      assert.ok(
        red.some((n) => n.startsWith("reuse R39:")),
        name,
      );
    });
  it("mutant: the reuse rule dropped turns the accept rows red", () => {
    const red = withRules(
      via((i) => scopeOutputs(i, { reuse: "false" })),
      () => wrong(offendersOf),
    );
    assert.ok(red.includes("reuse R39: ratchet skipped on a reused ready run passes"));
    assert.ok(red.includes("reuse R39: extensions skipped on a reused ready run passes"));
  });
});

describe("a reused ready run cites the draft run (spec 0329 R39)", () => {
  const RUN_ID = "50609686340";
  /** NEEDS_JSON of a reused ready run: the four jobs skipped, the delta callers green, pr-scope with the reuse outputs. */
  const reusedNeeds = (
    outputs: Record<string, string>,
    over: Record<string, string> = {},
    delta: Record<string, string> = {},
  ): string =>
    JSON.stringify(
      Object.fromEntries(
        REQUIRED_JOBS.map((j) => [
          j,
          j === "pr-scope"
            ? {
                result: over[j] ?? "success",
                outputs: { "spec-only": "false", tier: "ready", ...outputs },
              }
            : {
                result:
                  over[j] ?? (FOUR.includes(j) || j === "push-dedupe" ? "skipped" : "success"),
                ...(DELTA[j] === undefined
                  ? {}
                  : {
                      outputs: Object.fromEntries(
                        (DELTA[j] as string[]).map((d) => [d, delta[d] ?? "success"]),
                      ),
                    }),
              },
        ]),
      ),
    );
  const prEnv = (
    outputs: Record<string, string>,
    summary?: string,
    over: Record<string, string> = {},
    delta: Record<string, string> = {},
  ) => ({
    NEEDS_JSON: reusedNeeds(outputs, over, delta),
    GITHUB_EVENT_NAME: "pull_request",
    SELECTED: "all",
    GITHUB_STEP_SUMMARY: summary,
  });
  const reused = { reuse: "true", "reuse-run-id": RUN_ID };
  it("0: the run id is printed and written to the file named by GITHUB_STEP_SUMMARY", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run(prEnv(reused, summary));
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /ci-result: pass/);
      assert.match(r.out, new RegExp(`reused draft run ${RUN_ID}`));
      assert.match(fs.readFileSync(summary, "utf8"), new RegExp(`reused draft run ${RUN_ID}`));
    }));
  it("0: an unset GITHUB_STEP_SUMMARY does not fail the pass", () => {
    const r = run(prEnv(reused));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, new RegExp(RUN_ID));
  });
  it("0: an unwritable GITHUB_STEP_SUMMARY is reported on stderr and does not turn the pass red", () =>
    withTmp((dir) => {
      const r = run(prEnv(reused, path.join(dir, "no", "such")));
      assert.equal(r.code, 0, r.err);
      assert.match(r.err, /the job summary is not written/);
    }));
  it("0: the citation names the delta", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run(prEnv(reused, summary));
      assert.equal(r.code, 0, r.err);
      for (const text of [r.out, fs.readFileSync(summary, "utf8")])
        for (const check of ["lint-specs", "check-spec-id-reserved", "skill-evals-attestation"])
          assert.ok(text.includes(check), check);
    }));
  it("1: a skipped delta job behind a green caller is red, names it and writes no summary", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run(prEnv(reused, summary, {}, { "check-spec-id-reserved": "skipped" }));
      assert.equal(r.code, 1, r.err);
      assert.match(r.err, /ci-result: governance \/ check-spec-id-reserved skipped/);
      assert.ok(!fs.existsSync(summary));
    }));
  it("1: a skipped governance caller is red although its selection names no member of the group", () => {
    const r = run({ ...prEnv(reused, undefined, { governance: "skipped" }), SELECTED: ",x," });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /ci-result: governance skipped/);
  });
  it("1: cancelled delta callers print the delta jobs that are not success (run 52129482105)", () => {
    const needs = JSON.parse(reusedNeeds(reused)) as Record<string, NeedResult>;
    needs["governance"] = {
      result: "cancelled",
      outputs: { checks: "cancelled", "check-spec-id-reserved": "success" },
    };
    needs["integration"] = {
      result: "cancelled",
      outputs: { "skill-evals-attestation": "cancelled" },
    };
    const r = run({ ...prEnv(reused), NEEDS_JSON: JSON.stringify(needs) });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /ci-result: governance \/ checks cancelled: /);
    assert.match(r.err, /ci-result: integration \/ skill-evals-attestation cancelled: /);
    assert.ok(!r.err.includes("governance / check-spec-id-reserved"), r.err);
  });
  it("1: reuse TRUE with every job success is red on pr-scope", () => {
    const r = run({
      ...envOf("pull_request", "all"),
      NEEDS_JSON: JSON.stringify({
        ...(JSON.parse(needsJson()) as Record<string, NeedResult>),
        "pr-scope": {
          result: "success",
          outputs: { tier: "ready", reuse: "TRUE", "reuse-run-id": RUN_ID },
        },
      }),
    });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /ci-result: pr-scope /);
  });
  it("the Linux callers are skipped on a pull_request, so the real reference is read and the verdict still passes", () => {
    const r = run(prEnv(reused));
    assert.match(r.out, /reader: loaded/);
    assert.equal(r.code, 0, r.err);
  });
  for (const [name, outputs] of [
    ["an empty run id", { reuse: "true", "reuse-run-id": "" }],
    ["a non-digit run id", { reuse: "true", "reuse-run-id": "abc" }],
    ["reuse false", { reuse: "false", "reuse-run-id": RUN_ID }],
    ["an empty reuse", { reuse: "", "reuse-run-id": RUN_ID }],
    ["tier draft", { ...reused, tier: "draft" }],
    ["tier queue", { ...reused, tier: "queue" }],
    ["tier full", { ...reused, tier: "full" }],
  ] as const)
    it(`1: ${name} is red, names the skipped jobs and writes no summary`, () =>
      withTmp((dir) => {
        const summary = path.join(dir, "summary.md");
        const r = run(prEnv(outputs, summary));
        assert.equal(r.code, 1);
        assert.match(r.err, /ci-result: ratchet skipped/);
        assert.ok(!fs.existsSync(summary));
        assert.ok(!/reused draft run/.test(r.out));
      }));
  it("1: gate failed is red even with a reuse output (the Linux callers need it)", () => {
    const r = run(prEnv(reused, undefined, { gate: "failure" }));
    assert.equal(r.code, 1);
    assert.match(r.err, /ci-result: gate failure/);
    assert.match(r.err, /ci-result: modules skipped/);
    assert.match(r.err, /ci-result: extensions skipped/);
  });
  it("1: the same outputs on a push are refused and cite nothing", () => {
    const r = run({ ...prEnv(reused), GITHUB_EVENT_NAME: "push" });
    assert.equal(r.code, 1);
    assert.ok(!/reused draft run/.test(r.out));
  });
  it("a pull_request that ran every job passes without citing a run", () =>
    withTmp((dir) => {
      const summary = path.join(dir, "summary.md");
      const r = run({ ...envOf("pull_request", "all"), GITHUB_STEP_SUMMARY: summary });
      assert.equal(r.code, 0, r.err);
      assert.ok(!/reused draft run/.test(r.out));
      assert.ok(!fs.existsSync(summary));
    }));
});

// ---- spec 0329 R39, issue #2639: the delta of a reused ready run, and the closed rule on `reuse` ----

const RUN = "50609686340";
const REUSED_ROW = {
  event: "pull_request",
  selected: "all",
  specOnly: "false",
  tier: "ready",
  reuse: "true",
  reuseRunId: RUN,
};
/** A reused ready run: the four skippable jobs skipped, the delta callers green, plus `over`. */
const reusedRow = (over: Partial<Row> = {}): Row => ({
  ...REUSED_ROW,
  name: "",
  offenders: [],
  ...over,
  results: {
    ratchet: "skipped",
    "lint-typescript": "skipped",
    modules: "skipped",
    extensions: "skipped",
    ...over.results,
  },
});
const DELTA_JOBS = Object.entries(DELTA).flatMap(([caller, jobs]) =>
  jobs.map((job) => [caller, job] as const),
);
/** The rows of the delta, each with the offenders it must yield. */
const DELTA_ROWS: Row[] = [
  reusedRow({ name: "every delta job success passes" }),
  ...DELTA_JOBS.flatMap(([caller, job]) =>
    (
      [
        ["failure", "failure"],
        ["cancelled", "cancelled"],
        ["skipped", "skipped"],
        ["empty", ""],
        ["absent", null],
        ["success in another case", "Success"],
      ] as const
    ).map(([label, value]) =>
      reusedRow({
        name: `${caller} / ${job} ${label} behind a green caller`,
        delta: { [`${caller} / ${job}`]: value },
        offenders: [`${caller} / ${job}`],
      }),
    ),
  ),
  ...Object.keys(DELTA).flatMap((caller) =>
    ["skipped", "failure", "cancelled", "missing"].flatMap((result) =>
      // With the delta outputs green, only the check on the caller refuses; with none, as GitHub writes them for a job
      // that did not run, each delta job is named after the caller (review finding i1-F6). An absent caller has no
      // outputs, whatever the row gives.
      (
        [
          ["delta outputs success", "success"],
          ["no delta output", null],
        ] as const
      ).map(([label, value]) =>
        reusedRow({
          name: `${caller} ${result}, ${label}`,
          results: { [caller]: result },
          delta: Object.fromEntries(
            (DELTA[caller] as string[]).map((j) => [`${caller} / ${j}`, value]),
          ),
          offenders:
            value === "success" && result !== "missing"
              ? [caller]
              : [caller, ...(DELTA[caller] as string[]).map((j) => `${caller} / ${j}`)],
        }),
      ),
    ),
  ),
  ...Object.keys(DELTA).map((caller) =>
    reusedRow({
      name: `${caller} skipped where its selection would permit it`,
      selected: ",x,",
      results: { [caller]: "skipped" },
      offenders: [caller, ...(DELTA[caller] as string[]).map((j) => `${caller} / ${j}`)],
    }),
  ),
];
/** Every job success: the closed rule alone decides. */
const green = (over: Partial<Row>): Row => ({ ...REUSED_ROW, name: "", offenders: [], ...over });
const CLOSED_REFUSED: Row[] = [
  ...["TRUE", "True", "yes", "1", "true "].map((reuse) =>
    green({ name: `reuse ${JSON.stringify(reuse)} at ready`, reuse }),
  ),
  green({ name: "tier Ready with reuse true", tier: "Ready" }),
  ...["draft", "queue", "push", "full", ""].map((tier) =>
    green({ name: `reuse true at tier "${tier}"`, tier }),
  ),
  ...["", "0", "12x", "-5", " 5"].map((reuseRunId) =>
    green({ name: `reuse true with run id ${JSON.stringify(reuseRunId)}`, reuseRunId }),
  ),
  { ...green({ name: "reuse true with no run id output" }), reuseRunId: undefined } as Row,
  { ...green({ name: "reuse true with no tier output" }), tier: undefined } as Row,
  green({ name: "reuse TRUE at draft", tier: "draft", reuse: "TRUE" }),
].map((r) => ({ ...r, offenders: ["pr-scope"] }));
const CLOSED_ACCEPTED: Row[] = [
  green({ name: "reuse true at ready with a run id" }),
  ...["draft", "ready", "queue", "push", "full", ""].flatMap((tier) => [
    { ...green({ name: `reuse absent at tier "${tier}"`, tier }), reuse: undefined } as Row,
    green({ name: `reuse empty at tier "${tier}"`, tier, reuse: "" }),
    green({ name: `reuse false at tier "${tier}"`, tier, reuse: "false" }),
  ]),
  ...["push", "merge_group"].map((event) =>
    green({ name: `reuse TRUE on ${event} is not read`, event, reuse: "TRUE" }),
  ),
];
/** A run that is not reused, with every delta output red: the outputs are not read. */
const BAD_DELTA = Object.fromEntries(DELTA_JOBS.map(([c, j]) => [`${c} / ${j}`, "failure"]));
const NOT_REUSED: Row[] = [
  green({ name: "reuse false", reuse: "false" }),
  green({ name: "reuse empty", reuse: "" }),
  green({ name: "tier full", tier: "full", reuse: "" }),
  green({ name: "tier draft", tier: "draft", reuse: "" }),
  green({ name: "merge_group", event: "merge_group" }),
  green({ name: "push", event: "push" }),
].map((r) => ({ ...r, delta: BAD_DELTA }));

const ALL_DELTA_ROWS = [...DELTA_ROWS, ...CLOSED_REFUSED, ...CLOSED_ACCEPTED, ...NOT_REUSED];
const wrongDelta = (run: (i: VerdictInput) => string[]): string[] =>
  ALL_DELTA_ROWS.filter((r) => run(inputOf(r)).join() !== [...r.offenders].sort().join()).map(
    (r) => r.name,
  );

describe("the delta of a reused ready run (spec 0329 R39)", () => {
  it("REUSE_DELTA is the two callers and their three delta jobs", () => {
    assert.deepEqual(REUSE_DELTA, DELTA);
  });
  for (const row of DELTA_ROWS)
    it(row.name, () => {
      assert.deepEqual(offendersOf(inputOf(row)), [...row.offenders].sort());
    });
  it("a delta offender carries the exported value, or missing when there is none", () => {
    const resultOf = (value: string | null): string | undefined =>
      verdict(inputOf(reusedRow({ delta: { "governance / checks": value } })))[0]?.result;
    assert.equal(resultOf("cancelled"), "cancelled");
    assert.equal(resultOf(""), "missing");
    assert.equal(resultOf(null), "missing");
  });
  it("a delta caller with no outputs object at all is red for each of its jobs", () => {
    const input = inputOf(reusedRow());
    input.needs["governance"] = { result: "success" };
    assert.deepEqual(offendersOf(input), [
      "governance / check-spec-id-reserved",
      "governance / checks",
    ]);
  });
  for (const row of NOT_REUSED)
    it(`delta outputs are ignored on a run that is not reused: ${row.name}`, () => {
      assert.deepEqual(offendersOf(inputOf(row)), []);
    });
});

// Review finding i1-F6: a red delta job makes its caller red, so the caller line alone hid which job failed.
describe("a delta caller that is not success still names its delta jobs (spec 0329 R39)", () => {
  const CALLER_REASON = "a reused ready run needs this caller to succeed (spec 0329 R39)";
  const JOB_REASON = "a delta job of a reused ready run must export success (spec 0329 R39)";
  const caller = (job: string, result: string) => ({ job, result, reason: CALLER_REASON });
  const delta = (job: string, result: string) => ({ job, result, reason: JOB_REASON });
  /** GitHub run 52129482105: both delta callers cancelled, one of the governance delta jobs already done. */
  const RUN_52129482105 = reusedRow({
    results: { governance: "cancelled", integration: "cancelled" },
    delta: {
      "governance / checks": "cancelled",
      "governance / check-spec-id-reserved": "success",
      "integration / skill-evals-attestation": "cancelled",
    },
  });

  it("run 52129482105: each caller, then its delta jobs that are not success", () => {
    assert.deepEqual(verdict(inputOf(RUN_52129482105)), [
      caller("governance", "cancelled"),
      delta("governance / checks", "cancelled"),
      caller("integration", "cancelled"),
      delta("integration / skill-evals-attestation", "cancelled"),
    ]);
  });
  it("the delta jobs follow their caller in the order of REUSE_DELTA", () => {
    const row = reusedRow({
      results: { governance: "failure" },
      delta: {
        "governance / check-spec-id-reserved": "failure",
        "governance / checks": "skipped",
      },
    });
    assert.deepEqual(verdict(inputOf(row)), [
      caller("governance", "failure"),
      delta("governance / checks", "skipped"),
      delta("governance / check-spec-id-reserved", "failure"),
    ]);
  });
  for (const result of ["skipped", "missing"])
    it(`callers ${result} with no outputs name each delta job as missing`, () => {
      const row = reusedRow({ results: { governance: result, integration: result } });
      assert.deepEqual(verdict(inputOf(row)), [
        caller("governance", result),
        delta("governance / checks", "missing"),
        delta("governance / check-spec-id-reserved", "missing"),
        caller("integration", result),
        delta("integration / skill-evals-attestation", "missing"),
      ]);
    });
  it("a run that is not reused names the cancelled callers only", () => {
    assert.deepEqual(
      verdict(inputOf({ ...RUN_52129482105, reuse: "false" }))
        .filter((o) => o.job === "governance" || o.job.includes(" / ") || o.job === "integration")
        .map((o) => o.job),
      ["governance", "integration"],
    );
  });
});

describe("the closed rule on reuse (spec 0329 R39)", () => {
  for (const row of CLOSED_REFUSED)
    it(`${row.name} is red on pr-scope with every job success`, () => {
      assert.deepEqual(offendersOf(inputOf(row)), ["pr-scope"]);
    });
  for (const row of CLOSED_ACCEPTED)
    it(`${row.name} passes`, () => {
      assert.deepEqual(offendersOf(inputOf(row)), []);
    });
  it("is not applied when pr-scope did not succeed: the result is the one offender", () => {
    const row = green({ reuse: "TRUE", results: { "pr-scope": "failure" } });
    assert.deepEqual(offendersOf(inputOf(row)), ["pr-scope"]);
    assert.equal(verdict(inputOf(row))[0]?.result, "failure");
  });
});

describe("mutants of the delta are caught by its rows", () => {
  it("the unmutated verdict agrees with every row", () => {
    assert.deepEqual(wrongDelta(offendersOf), []);
  });
  for (const [caller, job] of DELTA_JOBS)
    it(`mutant: ${job} dropped from REUSE_DELTA.${caller}`, () => {
      const jobs = (REUSE_DELTA as unknown as Record<string, string[]>)[caller] as string[];
      const kept = [...jobs];
      jobs.splice(jobs.indexOf(job), 1);
      try {
        assert.ok(
          wrongDelta(offendersOf).includes(`${caller} / ${job} skipped behind a green caller`),
        );
      } finally {
        jobs.splice(0, jobs.length, ...kept);
      }
      assert.deepEqual(REUSE_DELTA, DELTA);
    });
  it("mutant: reuse compared without case", () => {
    const run = (i: VerdictInput): string[] => {
      const out = i.needs["pr-scope"]?.outputs ?? {};
      return offendersOf(
        scopeOutputsOf(i, {
          ...(out["reuse"] === undefined ? {} : { reuse: out["reuse"].toLowerCase() }),
          ...(out["tier"] === undefined ? {} : { tier: out["tier"].toLowerCase() }),
        }),
      );
    };
    const red = wrongDelta(run);
    for (const name of [
      'reuse "TRUE" at ready',
      'reuse "True" at ready',
      "tier Ready with reuse true",
    ])
      assert.ok(red.includes(name), name);
  });
  it("mutant: the check on the delta callers dropped", () => {
    const run = (i: VerdictInput): string[] =>
      offendersOf(i).filter((job) => !Object.keys(DELTA).includes(job));
    const red = wrongDelta(run);
    for (const caller of Object.keys(DELTA))
      for (const result of ["skipped", "failure", "cancelled", "missing"])
        assert.ok(
          red.includes(`${caller} ${result}, delta outputs success`),
          `${caller} ${result}`,
        );
  });
});
/** `i` with `outputs` of pr-scope forced over its own. */
function scopeOutputsOf(i: VerdictInput, outputs: Record<string, string>): VerdictInput {
  const scope = i.needs["pr-scope"] as NeedResult;
  return {
    ...i,
    needs: { ...i.needs, "pr-scope": { ...scope, outputs: { ...scope.outputs, ...outputs } } },
  };
}

// ---- the ready-tier windows skip under the path selection (spec 0287 R32, R36 as of 4.10.0, issue #2522) ----

describe("a skipped windows caller at tier ready, under the path selection (spec 0287 R32, R36)", () => {
  /** The ready-set capabilities: group `windows` minus the five queue-only successors of R33. */
  const readySet = realGroups("windows").filter((id) => !QUEUE_ONLY_WINDOWS.includes(id));
  const SUCCESSORS = [
    "windows-crewrig-launcher",
    "windows-crewrig-launcher-b",
    "windows-crewrig-launcher-c",
    "windows-crewrig-author",
    "windows-crewrig-extension",
  ];
  interface ReadyRow {
    name: string;
    event?: string;
    prScope?: string;
    tier?: string | null;
    selected: string | null;
    specOnly?: string;
    members?: string[] | null;
    permitted: boolean;
  }
  /** Every needed job succeeded except `windows`, skipped; pr-scope carries tier, selected and spec-only. */
  function windowsVerdict(row: ReadyRow): string[] {
    const needs: Record<string, NeedResult> = Object.fromEntries(
      REQUIRED_JOBS.map((j) => [j, { result: "success" }]),
    );
    const event = row.event ?? "pull_request";
    needs["push-dedupe"] = { result: event === "push" ? "success" : "skipped" };
    needs["pr-scope"] = {
      result: row.prScope ?? "success",
      outputs: {
        "spec-only": row.specOnly ?? "false",
        ...(row.tier === null ? {} : { tier: row.tier ?? "ready" }),
        ...(row.selected === null ? {} : { selected: row.selected }),
      },
    };
    needs["windows"] = { result: "skipped" };
    const groupIds: Record<string, string[]> =
      row.members === null ? {} : { windows: row.members ?? readySet };
    return verdict({ event, needs, selected: "all", groupIds })
      .filter((o) => o.job === "windows")
      .map((o) => o.job);
  }
  const ROWS: ReadyRow[] = [
    {
      name: "run 50815152566: ready, not spec-only, a list that names no windows id",
      selected: ",pr-scope,ci-result,push-dedupe,paths-plan,docs-index,lint-specs,ci-budget,",
      permitted: true,
    },
    { name: "the empty list (a lone comma)", selected: ",", permitted: true },
    {
      name: "a list naming only a queue-only successor",
      selected: ",windows-crewrig-launcher-b,",
      permitted: true,
    },
    {
      name: "a list naming the five queue-only successors and Linux ids",
      selected: `,${SUCCESSORS.join(",")},ci-result,`,
      permitted: true,
    },
    { name: "selected all", selected: "all", permitted: false },
    { name: "selected empty", selected: "", permitted: false },
    { name: "selected absent from pr-scope", selected: null, permitted: false },
    {
      name: "selected malformed: no framing commas",
      selected: "windows-tooling",
      permitted: false,
    },
    { name: "selected malformed: a capital letter", selected: ",Docs-Index,", permitted: false },
    {
      name: "a ready-set id among others",
      selected: ",docs-index,windows-service-task,lint-specs,",
      permitted: false,
    },
    { name: "pr-scope failed", prScope: "failure", selected: ",ci-result,", permitted: false },
    { name: "pr-scope cancelled", prScope: "cancelled", selected: ",ci-result,", permitted: false },
    { name: "tier queue", tier: "queue", selected: ",ci-result,", permitted: false },
    { name: "tier push", tier: "push", selected: ",ci-result,", permitted: false },
    { name: "tier full", tier: "full", selected: ",ci-result,", permitted: false },
    { name: "tier absent", tier: null, selected: ",ci-result,", permitted: false },
    { name: "tier empty", tier: "", selected: ",ci-result,", permitted: false },
    { name: "event merge_group", event: "merge_group", selected: ",ci-result,", permitted: false },
    { name: "event push", event: "push", selected: ",ci-result,", permitted: false },
    {
      name: "event workflow_dispatch",
      event: "workflow_dispatch",
      selected: ",ci-result,",
      permitted: false,
    },
    { name: "no windows group map", selected: ",ci-result,", members: null, permitted: false },
    { name: "an empty windows group map", selected: ",ci-result,", members: [], permitted: false },
  ];
  for (const id of readySet)
    ROWS.push({ name: `the ready-set id ${id} alone`, selected: `,${id},`, permitted: false });

  it("accepts and refuses each row of the table", () => {
    for (const row of ROWS) assert.equal(windowsVerdict(row).length === 0, row.permitted, row.name);
  });
  it("the ready set is the 25 capabilities of group windows that the five successors leave out", () => {
    assert.deepEqual([...QUEUE_ONLY_WINDOWS].sort(), [...SUCCESSORS].sort());
    assert.equal(readySet.length, realGroups("windows").length - 5);
    assert.ok(
      readySet.includes("windows-service-task") && readySet.includes("windows-history-import"),
    );
  });
  it("the ready set equals the ids that `_ci-windows.yml` reads through `contains(inputs.selected, ...)`", () => {
    const yml = fs.readFileSync(path.join(REPO, ".github", "workflows", "_ci-windows.yml"), "utf8");
    const read = new Set(
      [...yml.matchAll(/contains\(inputs\.selected, ',([a-z0-9-]+),'\)/g)].map((m) => m[1] ?? ""),
    );
    assert.deepEqual([...read].sort(), [...readySet].sort());
    for (const id of SUCCESSORS) assert.ok(!read.has(id), `${id} is not read by a ready predicate`);
  });
  it("spec-only and draft keep their own permission, whatever the selection", () => {
    assert.equal(
      windowsVerdict({ specOnly: "true", selected: "all", permitted: true, name: "" }).length,
      0,
    );
    assert.equal(
      windowsVerdict({
        tier: "draft",
        selected: ",windows-service-task,",
        permitted: true,
        name: "",
      }).length,
      0,
    );
  });

  describe("mutants of the rule are caught by the table", () => {
    /** The rule rebuilt from its parts, one of which a mutant drops. */
    const rebuilt = (row: ReadyRow, drop: string): boolean => {
      const event = row.event ?? "pull_request";
      if (drop !== "event" && event !== "pull_request") return false;
      if (drop !== "scope" && (row.prScope ?? "success") !== "success") return false;
      if (drop !== "tier" && row.tier !== undefined && row.tier !== "ready") return false;
      const selected = row.selected === null ? "" : row.selected;
      const parsed = parseSelected(selected);
      const members = row.members === null ? undefined : (row.members ?? readySet);
      if (drop !== "list" && !(parsed instanceof Set)) return false;
      if (drop !== "members" && (members === undefined || members.length === 0)) return false;
      if (parsed instanceof Set && members !== undefined && members.some((id) => parsed.has(id)))
        return false;
      return true;
    };
    it("the unmutated rebuilt rule agrees with every row where the skip is not otherwise permitted", () => {
      for (const row of ROWS) assert.equal(rebuilt(row, "none"), row.permitted, row.name);
    });
    for (const part of ["event", "scope", "tier", "list", "members"])
      it(`mutant: the ${part} check dropped turns at least one refuse row green`, () => {
        assert.ok(
          ROWS.some((row) => rebuilt(row, part) !== row.permitted),
          part,
        );
      });
  });

  describe("the script on the real capability reference", () => {
    const readyEnv = (
      selected: string,
      results: Record<string, string> = { windows: "skipped" },
    ) => {
      const needs = JSON.parse(needsJson(results)) as Record<string, Obj>;
      needs["pr-scope"] = {
        result: "success",
        outputs: { "spec-only": "false", tier: "ready", selected },
      };
      return {
        NEEDS_JSON: JSON.stringify(needs),
        GITHUB_EVENT_NAME: "pull_request",
        SELECTED: selected,
      };
    };
    it("0: the case of run 50815152566 passes and the reference is read", () => {
      const r = run(readyEnv(",pr-scope,ci-result,docs-index,lint-specs,ci-budget,"));
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /reader: loaded/);
      assert.match(r.out, /ci-result: pass/);
    });
    it("0: a list naming only a queue-only successor passes", () => {
      const r = run(readyEnv(",windows-crewrig-launcher-b,"));
      assert.equal(r.code, 0, r.err);
    });
    it("1: selected all is red and names windows", () => {
      const r = run(readyEnv("all"));
      assert.equal(r.code, 1);
      assert.match(r.err, /ci-result: windows skipped/);
    });
    it("1: a list naming a ready-set id is red and names windows", () => {
      const r = run(readyEnv(",docs-index,windows-service-task,"));
      assert.equal(r.code, 1);
      assert.match(r.err, /ci-result: windows skipped/);
    });
    it("1: a failed Linux caller beside the permitted windows skip is still red", () => {
      const r = run(readyEnv(",ci-result,", { windows: "skipped", modules: "failure" }));
      assert.equal(r.code, 1);
      assert.match(r.err, /ci-result: modules failure/);
      assert.ok(!/ci-result: windows/.test(r.err));
    });
    it("the reference is not read at tier draft or on a spec-only run (the cheap rules apply first)", () => {
      const needs = JSON.parse(needsJson({ windows: "skipped" })) as Record<string, Obj>;
      needs["pr-scope"] = { result: "success", outputs: { "spec-only": "false", tier: "draft" } };
      const r = run(
        { NEEDS_JSON: JSON.stringify(needs), GITHUB_EVENT_NAME: "pull_request", SELECTED: "all" },
        path.join(os.tmpdir(), "no-such-repo-ci-result"),
      );
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /reader: not loaded/);
    });
  });
});

it("runs through a symbolic link to the repository (#2642)", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "entry-link-"));
  const link = path.join(tmp, "repo");
  let made = false;
  try {
    try {
      fs.symlinkSync(path.resolve(import.meta.dirname, "..", ".."), link, "junction");
      made = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EPERM")
        return t.skip("no privilege to create a link");
      throw e;
    }
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        path.join(link, "scripts", "ci-result.ts"),
      ],
      {
        cwd: tmp,
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"] ?? "",
          ...(process.env["SystemRoot"] !== undefined && { SystemRoot: process.env["SystemRoot"] }),
        },
      },
    );
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /NEEDS_JSON is not set/);
  } finally {
    if (made) {
      if (process.platform === "win32") fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmdirSync(tmp);
  }
});
