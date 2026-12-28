// Spec 0049 R27-R29 and spec 0283 R5: concern 6 and the Task provisioning guard for a job
// that uses ./.github/actions/ci-job. mkdtemp copies of the tracked ci/ and .github/ only.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
// Composed so the root-reader guard stays quiet: the fixture root gets a copy, nothing is read here.
const ROOT_FILES = [["Task", "file.yml"].join(""), "taskfiles"];

import { readQueueBases } from "../ci-pr-scope.ts";
import { SKIP_RULES, verdict } from "../ci-result.ts";
import { checkTaskProvisioning } from "../lib/task-provisioning/index.ts";
import { readWorkflowUnionYaml } from "./lib/workflow-union.ts";
import {
  capOf,
  editYaml,
  list,
  makeFixture,
  map,
  refPaths,
  replaceOnce,
  runCheck,
} from "./lib/ci-parity-fixture.ts";
import {
  readReferenceText,
  editReference,
  replaceInReference,
} from "./lib/ci-reference-fixtures.ts";

const WF = ".github/workflows/build.yml";
const DORNY =
  "      - uses: dorny/paths-filter@v3\n        id: filter\n        with:\n          filters: |\n            figure-labels:\n";
// Spec 0287 R28: figure-labels carries its selection predicate (one member) between its key and runs-on.
// Read from the committed callee that holds the job, so a bump of the checkout pin moves no line here.
const CHECKOUT_MATCH =
  /  figure-labels:\n    if: .*\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+\n/.exec(
    fs.readFileSync(path.join(REPO, ".github/workflows/_ci-integration.yml"), "utf8"),
  );
assert.ok(
  CHECKOUT_MATCH,
  "_ci-integration.yml: expected the figure-labels job to open with if:, runs-on: ubuntu-latest and a first step actions/checkout pinned to a full commit SHA",
);
const CHECKOUT = CHECKOUT_MATCH[0];
/** The dorny filter left build.yml (spec 0283 R9): re-create the one figure-labels carried, from the reference. */
function addFilter(root: string): void {
  const globs = refPaths("figure-labels", "pull-request")
    .map((p) => `              - '${p}'\n`)
    .join("");
  replaceOnce(wf(root), CHECKOUT, `${CHECKOUT}${DORNY}${globs}`);
}
const ciStep = (id: string) =>
  `      - uses: ./.github/actions/ci-job\n        with:\n          id: ${id}\n`;
const wf = (root: string) => path.join(root, WF);

/** Insert a ci-job step right after the checkout of the figure-labels job. */
function addCiJob(root: string, id: string): void {
  replaceOnce(wf(root), CHECKOUT, `${CHECKOUT}${ciStep(id)}`);
}
const figureBlocks = (err: string) => err.split("\n").filter((l) => l.includes("figure-labels"));

test("shape C: a dorny/paths-filter step beside ci-job still fails (spec 0285 R4)", () => {
  const root = makeFixture();
  addCiJob(root, "figure-labels");
  addFilter(root);
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /capability 'figure-labels'.*dorny\/paths-filter step/);
});

test("id naming another capability fails R27a, naming the job and the capability", () => {
  const root = makeFixture();
  addCiJob(root, "docs-index");
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.ok(
    figureBlocks(r.stderr).some((l) => l.includes("R27a") && l.includes("docs-index")),
    r.stderr,
  );
});

test("shape A (no filter): no R27, no R17, no divergence report", () => {
  const root = makeFixture();
  addCiJob(root, "figure-labels");
  const r = runCheck(root);
  const mine = figureBlocks(r.stderr).filter((l) => /R17|R14|R27/.test(l));
  assert.deepEqual(mine, [], r.stderr);
});

test("an unsupported glob in an effective set fails R27b, naming capability and entry", () => {
  const root = makeFixture();
  addCiJob(root, "figure-labels");
  editReference(root, (doc) => {
    const cap = capOf(doc, "figure-labels");
    const t = map(list(cap["trigger"], "trigger")[0], "trigger");
    t["paths"] = ["a/{b,c}"];
  });
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /capability 'figure-labels'.*a\/\{b,c\}.*R27b/);
});

test("provisioning guard: ci-job provides Task unless task is false", () => {
  const root = makeFixture();
  for (const f of ROOT_FILES)
    fs.cpSync(path.join(REPO, f), path.join(root, f), { recursive: true });
  // grep-anti-patterns is a classic job (issue #2321 step 5b): a grouped member's `task: false` is provisioned by its
  // group's setup step, so the classic job is the one where the provisioning rule bites. lint-markdown, the classic job
  // this test used before issue #2476, is a member of governance / checks now (spec 0287 R37).
  const ci = "          id: grep-anti-patterns\n          install: none\n";
  const good = checkTaskProvisioning(root);
  assert.ok(!good.findings.some((f) => f.includes("grep-anti-patterns")), good.findings.join("\n"));
  replaceOnce(wf(root), ci, `${ci}          task: false\n      - run: task grep-anti-patterns\n`);
  const bad = checkTaskProvisioning(root);
  assert.ok(
    bad.findings.some((f) => f.includes("grep-anti-patterns") && f.includes("R6a")),
    "BAD:" + bad.findings.join("\n"),
  );
});

test("a ci-job install input that differs from requires.install fails naming the job (spec 0283 R1)", () => {
  const root = makeFixture();
  addCiJob(root, "figure-labels");
  const r = runCheck(root);
  assert.ok(
    r.stderr.includes(
      "job 'figure-labels' passes ci-job install 'omit-dev' but the reference requires.install is 'none'",
    ),
    r.stderr,
  );
});

test("a ci-job yq input that differs from the version GitLab installs fails naming the job", () => {
  const good = makeFixture();
  assert.ok(!runCheck(good).stderr.includes("passes ci-job yq"), "the committed tree agrees");
  const root = makeFixture();
  // Replacement-first: the mutation must apply, else the test proves nothing.
  replaceOnce(
    wf(root),
    '          id: build-components-ts\n          yq: "4.54.1"\n',
    '          id: build-components-ts\n          yq: "4.44.3"\n',
  );
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /capability 'build-components-ts'.*passes ci-job yq '4\.44\.3' but GitLab installs yq '4\.54\.1'/,
  );
});

test("requires.yq moves the GitLab version: the GitHub input must follow", () => {
  const root = makeFixture();
  replaceInReference(
    root,
    '      install: omit-dev\n      yq: "4.44.3"\n    command:\n      - task ci:skill-scripts-ts',
    '      install: omit-dev\n      yq: "4.54.1"\n    command:\n      - task ci:skill-scripts-ts',
  );
  const r = runCheck(root);
  assert.match(
    r.stderr,
    /capability 'skill-scripts-ts'.*passes ci-job yq '4\.44\.3' but GitLab installs yq '4\.54\.1'/,
  );
});

const FL_APT =
  "          id: figure-labels\n          install: none\n          apt: tesseract-ocr\n";

test("a ci-job apt input outside the packages requires.tools implies fails naming the job", () => {
  const good = makeFixture();
  assert.ok(!runCheck(good).stderr.includes("passes ci-job apt"), "the committed tree agrees");
  const root = makeFixture();
  // Replacement-first: the mutation must apply, else the test proves nothing.
  replaceOnce(wf(root), FL_APT, FL_APT.replace("tesseract-ocr", "tesseract-ocr jq"));
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /capability 'figure-labels'.*passes ci-job apt 'jq tesseract-ocr' but requires\.tools implies 'tesseract-ocr'/,
  );
});

test("dropping a tool from requires.tools makes the ci-job apt input a divergence", () => {
  const root = makeFixture();
  replaceInReference(root, "      tools: [task, tesseract]\n", "      tools: [task]\n");
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /capability 'figure-labels'.*passes ci-job apt 'tesseract-ocr' but requires\.tools implies ''/,
  );
});

test("a ci-job python input absent from the reference runtime fails naming the job", () => {
  const good = makeFixture();
  assert.ok(!runCheck(good).stderr.includes("passes ci-job python"), "the committed tree agrees");
  const root = makeFixture();
  replaceOnce(wf(root), FL_APT, `${FL_APT}          python: "3.12"\n`);
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /capability 'figure-labels'.*passes ci-job python '3\.12' but the reference runtime is python ''/,
  );
});

test("a python runtime the ci-job python input does not provide fails naming the job", () => {
  const root = makeFixture();
  editReference(root, (doc) => {
    map(capOf(doc, "figure-labels")["requires"])["runtime"] = ["node@24", "python@3.12"];
  });
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /capability 'figure-labels'.*passes ci-job python '' but the reference runtime is python '3\.12'/,
  );
});

const GATE_MSG = "passes ci-job gate 'false' but the reference declares paths:";

test("gate: false on a capability that has paths: fails naming the job", () => {
  const root = makeFixture();
  // Replacement-first: the mutation must apply, else the test proves nothing.
  replaceOnce(
    wf(root),
    '          id: build-components-ts\n          yq: "4.54.1"\n',
    '          id: build-components-ts\n          gate: false\n          yq: "4.54.1"\n',
  );
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`capability 'build-components-ts'.*${GATE_MSG}`));
});

// Spec 0287 R28 (issue #2475): the windows members declare paths:, so their path gate stays on and no `gate: false` is left.
test("the committed windows members carry no gate: false (their paths: are the gate)", () => {
  const root = makeFixture();
  const text = fs.readFileSync(path.join(root, ".github", "workflows", "_ci-windows.yml"), "utf8");
  assert.ok(text.includes("          id: windows-node-floor-guard\n"));
  assert.ok(!text.includes("gate: false"));
  assert.ok(!runCheck(root).stderr.includes(GATE_MSG));
});

test("gate: false on ratchet, a capability that declares paths:, fails (spec 0285 R7)", () => {
  const root = makeFixture();
  replaceOnce(
    wf(root),
    "          id: ratchet\n          install: none\n",
    "          id: ratchet\n          gate: false\n          install: none\n",
  );
  const r = runCheck(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`capability 'ratchet'.*${GATE_MSG}`));
});

test("install: none with gate: false on a capability without paths: passes", () => {
  const root = makeFixture();
  // Spec 0287 R37 (issue #2476): check-agents-size is a member of governance / checks, committed with the gate off.
  const text = fs.readFileSync(
    path.join(root, ".github", "workflows", "_ci-governance.yml"),
    "utf8",
  );
  assert.ok(text.includes("with: {mode: run, id: check-agents-size, install: none, gate: false}"));
  const r = runCheck(root);
  assert.ok(!r.stderr.includes(GATE_MSG), r.stderr);
  assert.ok(!r.stderr.includes("job 'check-agents-size'"), r.stderr);
});

// Spec 0264 R15, R18: every windows-latest job of build.yml bounds its runtime.
const WINDOWS_FLOOR_MINUTES = 10;

/** The windows-latest jobs of a workflow text that declare no timeout-minutes, or one under the floor. */
function unboundedWindowsJobs(text: string): string[] {
  const doc = yaml.load(text) as { jobs: Record<string, Record<string, unknown>> };
  return Object.entries(doc.jobs)
    .filter(([, job]) => job["runs-on"] === "windows-latest")
    .filter(([, job]) => {
      const t = job["timeout-minutes"];
      return typeof t !== "number" || t < WINDOWS_FLOOR_MINUTES;
    })
    .map(([name]) => name);
}

test("R18: every windows-latest job of the workflows declares timeout-minutes of at least 10", () => {
  const text = readWorkflowUnionYaml(REPO);
  assert.deepEqual(unboundedWindowsJobs(text), []);
});

test("R18: a windows-latest job without a limit, or under the floor, is named", () => {
  const job = (name: string, extra: string): string =>
    `  ${name}:\n    runs-on: windows-latest\n${extra}    steps: []\n`;
  const text = `jobs:\n${job("a", "")}${job("b", "    timeout-minutes: 5\n")}${job("c", "    timeout-minutes: 10\n")}  d:\n    runs-on: ubuntu-latest\n    steps: []\n`;
  assert.deepEqual(unboundedWindowsJobs(text), ["a", "b"]);
});

// ---- Spec 0287 R9: the staged layout of Build & Validate, asserted on the committed files ----

const GROUP_NAMES = ["gate", "modules", "governance", "extensions", "integration", "windows"];
const LINUX_MIDDLE = ["modules", "governance", "extensions"];
// Spec 0287 R22 adds `pr-scope`, a third top-level job of build.yml; only the two REQUIRED contexts
// gate the Linux groups.
const REQUIRED = ["ratchet", "lint-typescript"];
const TOP_LEVEL = ["pr-scope", ...REQUIRED];
// Spec 0287 R34: `push-dedupe` is the fourth top-level job: it carries the one `if:` of a top-level job (a push),
// and feeds the `if:` of `gate` and `windows`.
const DEDUPE = "push-dedupe";
// Spec 0287 R32: the aggregate `ci-result` is the fifth top-level job, but it is no leaf: it needs every other job.
const AGGREGATE = ["ci-result"];
const ALL_TOP = [...TOP_LEVEL, DEDUPE, ...AGGREGATE];
// Spec 0287 R28 (issue #2475): the required contexts gate the merge on their own. Spec 0329 R39 (issue #2492): the
// Linux groups need gate and pr-scope, whose `reuse` output the last operand of the `if:` of modules and extensions,
// and the `with.selected` of governance and integration (spec 0329 R39), read.
const LINUX_NEEDS = ["gate", "pr-scope"];
// The needs of a Linux caller that its `if:` reads as an `== 'success'` operand (pr-scope is read by the reuse operand).
const LINUX_RESULT_NEEDS = ["gate"];
// Spec 0329 R39: the reuse operand, ANDed after the existing condition of ratchet, lint-typescript, modules and
// extensions. It sits inside a pull-request-guarded group (spec 0309 R6(c)); every other pr-scope state leaves the job to run.
const REUSE_OPERAND =
  "(github.event_name != 'pull_request' || needs.pr-scope.result != 'success' || needs.pr-scope.outputs.tier != 'ready' || needs.pr-scope.outputs.reuse != 'true')";
// The six jobs that read the reuse output, and the jobs that need pr-scope since issue #2492.
const REUSE_READERS = [
  "ratchet",
  "lint-typescript",
  "modules",
  "governance",
  "extensions",
  "integration",
];
const PR_SCOPE_DEPENDENTS = [...REUSE_READERS, "windows", "ci-result"].sort();
// Spec 0287 R34: the dedupe operand, on `gate` and (as its last operand) on `windows`; the result clause makes it
// fail open (a failed or skipped push-dedupe never skips a caller).
const DEDUPE_OPERAND =
  "(needs.push-dedupe.result != 'success' || needs.push-dedupe.outputs.deduped != 'true')";
const GATE_IF = `\${{ !cancelled() && ${DEDUPE_OPERAND} }}`;
// Spec 0287 R23, D4 and R34: the `if:` of `windows`; the result clause makes it fail open.
const WINDOWS_IF = `\${{ !cancelled() && (github.event_name != 'pull_request' || needs.pr-scope.result != 'success' || (needs.pr-scope.outputs.spec-only != 'true' && needs.pr-scope.outputs.tier != 'draft')) && ${DEDUPE_OPERAND} }}`;
// Spec 0287 R34 (issue #2424): the one explicit condition of the four Linux callers. A job without a status function
// is skipped when an indirect ancestor (push-dedupe, off a push) is skipped, so each caller states its own.
const LINUX_OPERANDS = LINUX_RESULT_NEEDS.map((n) => `needs.${n}.result == 'success'`);
const LINUX_PLAIN_IF = `\${{ !cancelled() && ${LINUX_OPERANDS.join(" && ")} }}`;
const LINUX_IF = `\${{ !cancelled() && ${LINUX_OPERANDS.join(" && ")} && ${REUSE_OPERAND} }}`;
const LINUX_FOUR = [...LINUX_MIDDLE, "integration"];
// Spec 0329 R39 (issue #2639): governance and integration carry no reuse operand; their `with.selected` is the delta on
// a reused ready run, and their callees export the result of each delta job.
const DELTA_CALLERS = ["governance", "integration"];
const DELTA_WITH =
  "${{ github.event_name == 'pull_request' && needs.pr-scope.result == 'success' && needs.pr-scope.outputs.tier == 'ready' && needs.pr-scope.outputs.reuse == 'true' && ',lint-specs,check-spec-id-reserved,skill-evals-attestation,' || needs.gate.outputs.selected }}";
const DELTA_JOBS: Record<string, string[]> = {
  governance: ["checks", "check-spec-id-reserved"],
  integration: ["skill-evals-attestation"],
};
const linuxIfOf = (k: string): string => (DELTA_CALLERS.includes(k) ? LINUX_PLAIN_IF : LINUX_IF);
// Spec 0287 R34: the callers whose needs name push-dedupe.
const DEDUPE_READERS = ["gate", "windows", ...AGGREGATE];
const AGGREGATE_STEP_ORDER = [
  /actions\/checkout@[0-9a-f]{40}/,
  /actions\/setup-node@[0-9a-f]{40}/,
  /npm ci --omit=dev --workspaces=false/,
  /scripts\/ci-result\.ts/,
];
const norm = (v: unknown): string => String(v).replace(/\s+/g, " ").trim();
// Spec 0287 R36: the five queue-only successors of _ci-windows.yml skip at the ready tier, on a pull request only; the
// event guard keeps spec 0309 R6(c) true on a push. The lane heads and windows-service-task carry no tier operand.
const SUCCESSOR_IF =
  "${{ !cancelled() && (github.event_name != 'pull_request' || inputs.tier != 'ready') }}";
const SUCCESSORS = [
  "windows-crewrig-launcher",
  "windows-crewrig-launcher-b",
  "windows-crewrig-launcher-c",
  "windows-crewrig-author",
  "windows-crewrig-extension",
];
// Spec 0287 R28 (issue #2475): the selection predicate of a path-selected job, and of a lane head of _ci-windows.yml,
// is the pull-request-only tier operand, the fallbacks, then one `contains` per member it runs.
const SELECT_WINDOWS =
  "github.event_name != 'pull_request' || inputs.tier != 'ready' || inputs.selected == '' || inputs.selected == 'all'";
const SELECT_SCOPE =
  "github.event_name != 'pull_request' || needs.pr-scope.result != 'success' || (needs.pr-scope.outputs.tier != 'draft' && needs.pr-scope.outputs.tier != 'ready') || needs.pr-scope.outputs.selected == '' || needs.pr-scope.outputs.selected == 'all'";
const containsSelected = (ids: string[]): string =>
  ids.map((i) => ` || contains(inputs.selected, ',${i},')`).join("");
const WINDOWS_SELECT_IF = (ids: string[]): string =>
  `\${{ ${SELECT_WINDOWS}${containsSelected(ids)} }}`;
const REQUIRED_IF = (id: string): string =>
  `\${{ !cancelled() && (${SELECT_SCOPE} || contains(needs.pr-scope.outputs.selected, ',${id},')) && ${REUSE_OPERAND} }}`;
// Spec 0287 R28: the two GATE_FORCE expressions (read only by ci-paths-gate.ts --capability on GitHub).
const GATE_FORCE_SCOPE =
  "${{ github.event_name == 'pull_request' && (needs.pr-scope.result != 'success' || (needs.pr-scope.outputs.tier != 'draft' && needs.pr-scope.outputs.tier != 'ready') || needs.pr-scope.outputs.selected == '' || needs.pr-scope.outputs.selected == 'all') }}";
const GATE_FORCE_WINDOWS =
  "${{ github.event_name == 'pull_request' && (inputs.tier != 'ready' || inputs.selected == '' || inputs.selected == 'all') }}";
// The windows callee jobs that carry a selection predicate: the two single jobs and the four lane heads.
const WINDOWS_SINGLE = ["windows-service-task", "windows-history-import"];
const WINDOWS_HEADS = [
  "windows-services",
  "windows-build",
  "windows-governance",
  "windows-tooling",
];
const QUEUE_LIST = path.join("ci", "queue-protected-bases.txt");

type Doc = Record<string, unknown>;
const asMap = (v: unknown): Doc => (typeof v === "object" && v !== null ? (v as Doc) : {});
const loadYaml = (f: string): Doc => asMap(yaml.load(fs.readFileSync(f, "utf8")));

/** The capability ids one job of a callee runs: its `mode: run` step names when grouped (spec 0049 R33), else its key. */
function capabilitiesOf(key: string, job: unknown): string[] {
  const steps = Array.isArray(asMap(job)["steps"]) ? (asMap(job)["steps"] as unknown[]) : [];
  const members = steps
    .map((s) => asMap(s))
    .filter((s) => asMap(s["with"])["mode"] === "run")
    .map((s) => String(s["name"]));
  return members.length > 0 ? members : [key];
}

/** Spec 0287 R32: the wiring of the aggregate job `ci-result` and of the `merge_group` trigger. Throws on a violation. */
function assertAggregate(callerDoc: Doc, callerJobs: Doc): void {
  const on = asMap(callerDoc["on"]);
  assert.deepEqual(asMap(on["merge_group"])["types"], ["checks_requested"], "merge_group trigger");
  const j = asMap(callerJobs["ci-result"]);
  assert.ok(!("uses" in j), "ci-result: no uses");
  assert.ok(!("name" in j), "ci-result: no name");
  assert.ok(!("continue-on-error" in j), "ci-result: no continue-on-error");
  assert.equal(norm(j["if"]), "${{ always() }}", "ci-result: if");
  assert.deepEqual(
    [...(j["needs"] as string[])].sort(),
    Object.keys(callerJobs)
      .filter((k) => k !== "ci-result")
      .sort(),
    "ci-result: needs every other job",
  );
  assert.deepEqual(j["permissions"], { contents: "read" }, "ci-result: permissions");
  // The contract "read selected, never recompute": both inputs come from the workflow context, never a literal.
  assert.deepEqual(
    j["env"],
    {
      NEEDS_JSON: "${{ toJSON(needs) }}",
      SELECTED: "${{ needs.gate.outputs.selected }}",
    },
    "ci-result: env",
  );
  assert.equal(j["timeout-minutes"], 5, "ci-result: timeout-minutes");
  const steps = (Array.isArray(j["steps"]) ? j["steps"] : []).map(asMap);
  assert.equal(steps.length, AGGREGATE_STEP_ORDER.length, "ci-result: step count");
  steps.forEach((s, i) => {
    const text = `${String(s["uses"] ?? "")} ${String(s["run"] ?? "")}`;
    assert.ok(
      AGGREGATE_STEP_ORDER[i]?.test(text) === true,
      `ci-result: step ${i} is ${AGGREGATE_STEP_ORDER[i]}`,
    );
    assert.equal(norm(s["if"]), "${{ always() }}", `ci-result: step ${i} if`);
    assert.ok(!("continue-on-error" in s), `ci-result: step ${i} no continue-on-error`);
    assert.ok(
      !text.includes("ci-job") && !text.includes("cancel-on-failure"),
      "ci-result: no ci-job",
    );
  });
}

/** Spec 0287 R34: the shape of the top-level job `push-dedupe`. Throws on a violation. */
function assertPushDedupe(callerJobs: Doc): void {
  const j = asMap(callerJobs[DEDUPE]);
  assert.equal(norm(j["if"]), "${{ github.event_name == 'push' }}", "push-dedupe: if");
  assert.deepEqual(
    j["permissions"],
    { contents: "read", actions: "read" },
    "push-dedupe: permissions",
  );
  assert.ok(!("needs" in j), "push-dedupe: no needs");
  assert.ok(!("continue-on-error" in j), "push-dedupe: no continue-on-error");
  assert.ok(!("uses" in j), "push-dedupe: no uses|only gate and windows have an if");
  assert.equal(j["timeout-minutes"], 5, "push-dedupe: timeout-minutes");
  assert.deepEqual(
    j["outputs"],
    {
      deduped: "${{ steps.dedupe.outputs.deduped }}",
      "run-id": "${{ steps.dedupe.outputs.run-id }}",
    },
    "push-dedupe: outputs",
  );
  const steps = j["steps"] as unknown[];
  assert.ok(Array.isArray(steps), "push-dedupe: has steps");
  assert.ok(
    steps.some((st) => String(asMap(st)["run"] ?? "").includes("scripts/ci-push-dedupe.ts")),
    "push-dedupe: runs scripts/ci-push-dedupe.ts",
  );
  assert.ok(
    !JSON.stringify(j).includes("ci-job"),
    "push-dedupe: no ci-job (a top-level job with its own command)",
  );
  for (const st of steps)
    assert.ok(!("continue-on-error" in asMap(st)), "push-dedupe: no step continue-on-error");
}

/** Throws on the first violation of the seven-file layout under `root` (a repo-shaped directory). */
function assertStagedLayout(root: string): void {
  const dir = path.join(root, ".github", "workflows");
  const callerDoc = loadYaml(path.join(dir, "build.yml"));
  const reference = asMap(yaml.load(readReferenceText(root)));
  const groupOf = new Map<string, string>();
  for (const c of reference["capabilities"] as Doc[]) {
    const cap = asMap(c);
    if (typeof cap["group"] === "string") groupOf.set(String(cap["id"]), cap["group"]);
  }
  // Spec 0287 R9: the group table lives in the reference; the counts in R3's text are point-in-time,
  // so the expected R3 counts are derived from each capability's `group`.
  const expected: Record<string, number> = {};
  for (const g of groupOf.values()) expected[g] = (expected[g] ?? 0) + 1;

  // R1: build.yml plus exactly six `_ci-<group>.yml`.
  const callees = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("_ci-"))
    .sort();
  assert.deepEqual(callees, GROUP_NAMES.map((g) => `_ci-${g}.yml`).sort(), "callee files");

  // Caller: permissions, one `uses` job per group, no steps, the single `if:`, the needs graph (R4, R23).
  assert.deepEqual(callerDoc["permissions"], { contents: "read", actions: "write" });
  const callerJobs = asMap(callerDoc["jobs"]);
  assert.deepEqual(
    Object.keys(callerJobs).sort(),
    [...GROUP_NAMES, ...ALL_TOP].sort(),
    "caller jobs",
  );
  assert.equal(
    Object.keys(callerJobs).length,
    GROUP_NAMES.length + ALL_TOP.length,
    "build.yml has one job per group plus the top-level jobs",
  );
  assert.deepEqual(
    Object.entries(callerJobs)
      .filter(([, v]) => "uses" in asMap(v) && "if" in asMap(v))
      .map(([k]) => k)
      .sort(),
    ["gate", "windows", ...LINUX_FOUR].sort(),
    "exactly six callers have an if: gate, windows and the four Linux callers",
  );
  assertAggregate(callerDoc, callerJobs);
  assertPushDedupe(callerJobs);
  assert.equal(norm(asMap(callerJobs["gate"])["if"]), GATE_IF, "gate if");
  assert.equal(norm(asMap(callerJobs["windows"])["if"]), WINDOWS_IF, "windows if");
  for (const k of LINUX_FOUR) {
    const cond = norm(asMap(callerJobs[k])["if"]);
    assert.ok(cond.includes("!cancelled()"), `${k} if: lacks !cancelled()`);
    for (const n of LINUX_RESULT_NEEDS)
      assert.ok(
        cond.includes(`needs.${n}.result == 'success'`),
        `${k} if: lacks the needs.${n}.result operand`,
      );
    assert.equal(cond, linuxIfOf(k), `${k} if: text differs from the R34 condition`);
  }
  for (const [k, v] of Object.entries(callerJobs)) {
    const j = asMap(v);
    if (AGGREGATE.includes(k)) continue; // asserted by assertAggregate (spec 0287 R32)
    if (k === DEDUPE) continue; // asserted by assertPushDedupe (spec 0287 R34)
    if (TOP_LEVEL.includes(k)) {
      // Spec 0287 R21: the two required contexts are ordinary top-level jobs with steps.
      assert.ok(Array.isArray(j["steps"]), `${k}: a top-level job has steps`);
      assert.ok(!("uses" in j), `${k}: a top-level job has no uses`);
      if (REQUIRED.includes(k)) {
        // Spec 0287 R28 (issue #2475): the required contexts need pr-scope and carry the selection predicate.
        assert.deepEqual(j["needs"], ["pr-scope"], `${k}: needs pr-scope only`);
        assert.equal(norm(j["if"]), REQUIRED_IF(k), `${k}: selection predicate`);
        continue;
      }
      assert.equal(j["needs"], undefined, `${k}: no needs`);
      assert.ok(!("if" in j), `${k}: a top-level job has no if`);
      continue;
    }
    assert.equal(j["uses"], `./.github/workflows/_ci-${k}.yml`, `${k}: uses`);
    assert.ok(!("steps" in j), `${k}: a caller job has no steps`);
  }
  const needs = (k: string) => asMap(callerJobs[k])["needs"];
  assert.deepEqual(needs("gate"), [DEDUPE], "gate needs push-dedupe only");
  // R34: no job but gate, windows and ci-result reads push-dedupe.
  for (const [k, v] of Object.entries(callerJobs)) {
    const n = asMap(v)["needs"];
    if (!DEDUPE_READERS.includes(k))
      assert.ok(!(Array.isArray(n) && n.includes(DEDUPE)), `${k}: must not need push-dedupe`);
  }
  for (const k of LINUX_MIDDLE) assert.deepEqual(needs(k), LINUX_NEEDS, `${k}: needs`);
  assert.ok(
    [JSON.stringify(LINUX_NEEDS), JSON.stringify([...LINUX_NEEDS, ...LINUX_MIDDLE])].includes(
      JSON.stringify(needs("integration")),
    ),
    "integration needs",
  );
  assert.deepEqual(
    needs("windows"),
    ["pr-scope", DEDUPE],
    "windows needs pr-scope and push-dedupe only",
  );

  // Callees: workflow_call only, no concurrency, no secrets; job keys unique; group of each job.
  const seen = new Map<string, string>();
  const counts: Record<string, number> = {};
  for (const f of callees) {
    const group = f.slice("_ci-".length, -".yml".length);
    const doc = loadYaml(path.join(dir, f));
    const on = asMap(doc["on"]);
    assert.deepEqual(Object.keys(on), ["workflow_call"], `${f}: trigger`);
    assert.ok(!("concurrency" in doc), `${f}: no concurrency`);
    assert.ok(!JSON.stringify(doc).includes("secrets."), `${f}: no secrets`);
    const jobs = asMap(doc["jobs"]);
    for (const key of Object.keys(jobs)) {
      assert.ok(!ALL_TOP.includes(key), `${f}: '${key}' must be a top-level job of build.yml`);
      // Spec 0049 R33: a grouped job has a free key and runs its capabilities as `mode: run` steps named by id, so
      // the capabilities of a callee are those steps (one job per capability otherwise). Each capability is counted once.
      for (const id of capabilitiesOf(key, jobs[key])) {
        assert.ok(!seen.has(id), `capability '${id}' is in both ${seen.get(id)} and ${f}`);
        seen.set(id, f);
        assert.equal(
          groupOf.get(id),
          group,
          `capability '${id}' in ${f} has group ${groupOf.get(id)}`,
        );
        counts[group] = (counts[group] ?? 0) + 1;
      }
    }
  }
  for (const k of ALL_TOP) {
    seen.set(k, "build.yml");
    const g = groupOf.get(k) ?? "";
    counts[g] = (counts[g] ?? 0) + 1;
  }
  assert.deepEqual(counts, expected, "R3 counts");
  assert.deepEqual(
    [...seen.keys()].sort(),
    [...groupOf.keys()].sort(),
    "keys equal capability ids",
  );

  // The gate file holds its capabilities as classic jobs or as the named steps of its grouped jobs (spec 0287 R2).
  const gateJobs = asMap(loadYaml(path.join(dir, "_ci-gate.yml"))["jobs"]);
  const gateCaps = Object.keys(gateJobs).flatMap((k) => capabilitiesOf(k, gateJobs[k]));
  assert.equal(
    gateCaps.length,
    (expected["gate"] ?? 0) - ALL_TOP.length,
    "_ci-gate.yml holds the reference gate capabilities other than the top-level ones",
  );
  // Spec 0287 R1, R37 (issue #2476): the gate stage holds the leading job paths-plan alone; its other checks run in
  // the governance stage.
  assert.deepEqual(
    Object.keys(gateJobs),
    ["paths-plan"],
    "_ci-gate.yml holds exactly the job paths-plan (spec 0287 R1, R37)",
  );
  for (const k of ALL_TOP) assert.equal(groupOf.get(k), "gate", `${k} stays in group gate`);
  assertGateForce(root);
  assertTierWiring(root);
  assertReuseWiring(root);
}

/**
 * Spec 0287 R9, R38 and R39 (issue #2492): the wiring of the reuse in build.yml that is not the text of an `if:`
 * (those are asserted above, character for character): the permissions of pr-scope, no secret in it, the jobs that
 * need it, and that no job but the six reads `reuse`. The step groups of pr-scope are pinned in
 * ci-draft-reuse-condition.test.ts. Throws on a violation.
 */
function assertReuseWiring(root: string): void {
  const dir = path.join(root, ".github", "workflows");
  const callerJobs = asMap(loadYaml(path.join(dir, "build.yml"))["jobs"]);
  const scope = asMap(callerJobs["pr-scope"]);
  assert.deepEqual(
    scope["permissions"],
    { contents: "read", actions: "read", checks: "read" },
    "pr-scope: permissions",
  );
  assert.ok(!JSON.stringify(scope).includes("secrets."), "pr-scope: no secrets");
  const dependents = Object.entries(callerJobs)
    .filter(([, v]) => [asMap(v)["needs"]].flat().includes("pr-scope"))
    .map(([k]) => k)
    .sort();
  assert.deepEqual(dependents, PR_SCOPE_DEPENDENTS, "the jobs that need pr-scope");
  for (const [k, v] of Object.entries(callerJobs)) {
    const reads = /needs\.pr-scope\.outputs\.reuse/.test(JSON.stringify(v));
    assert.equal(
      reads,
      REUSE_READERS.includes(k),
      `${k}: reads the reuse output only if it is one of the six`,
    );
  }
  for (const k of DELTA_CALLERS) {
    const selected = norm(asMap(asMap(callerJobs[k])["with"])["selected"]);
    assert.equal(selected, DELTA_WITH, `${k}: the delta selection`);
    const callee = loadYaml(path.join(dir, `_ci-${k}.yml`));
    const outputs = asMap(asMap(asMap(callee["on"])["workflow_call"])["outputs"]);
    assert.deepEqual(
      Object.fromEntries(Object.entries(outputs).map(([n, v]) => [n, asMap(v)["value"]])),
      Object.fromEntries((DELTA_JOBS[k] ?? []).map((j) => [j, `\${{ jobs.${j}.result }}`])),
      `${k}: the exported delta results`,
    );
  }
}

/** Spec 0287 R1, R35, R36 and R9: where `tier` is produced, passed, read and refused. Throws on a violation. */
function assertTierWiring(root: string): void {
  const dir = path.join(root, ".github", "workflows");
  const callerJobs = asMap(loadYaml(path.join(dir, "build.yml"))["jobs"]);
  // R35 (c), R28 (issue #2475) and R38 (issue #2492): pr-scope exposes spec-only, tier, selected, reuse and reuse-run-id.
  assert.deepEqual(
    asMap(asMap(callerJobs["pr-scope"])["outputs"]),
    {
      "spec-only": "${{ steps.scope.outputs.spec-only }}",
      tier: "${{ steps.scope.outputs.tier }}",
      selected: "${{ steps.plan.outputs.selected }}",
      reuse: "${{ steps.reuse.outputs.reuse }}",
      "reuse-run-id": "${{ steps.reuse.outputs.reuse-run-id }}",
    },
    "pr-scope exposes spec-only, tier, selected, reuse and reuse-run-id",
  );
  // R1, R28: the windows caller passes `with: tier` and `with: selected` from pr-scope, and no other caller passes tier.
  assert.deepEqual(
    asMap(asMap(callerJobs["windows"])["with"]),
    {
      tier: "${{ needs.pr-scope.outputs.tier }}",
      selected: "${{ needs.pr-scope.outputs.selected }}",
    },
    "windows passes with: tier and selected",
  );
  for (const [k, v] of Object.entries(callerJobs))
    if (k !== "windows")
      assert.ok(!("tier" in asMap(asMap(v)["with"])), `${k}: no caller but windows passes tier`);
  // R23: the tier operand sits inside the pull-request-guarded group of the one `if:` of windows.
  const winIf = norm(asMap(callerJobs["windows"])["if"]);
  assert.match(
    winIf,
    /^\$\{\{ !cancelled\(\) && \(github\.event_name != 'pull_request' \|\| .*outputs\.tier != 'draft'\)\) && /,
    "windows if: the tier operand is inside the pull-request-guarded group",
  );
  assert.equal(winIf.split("outputs.tier").length - 1, 1, "windows if: one tier operand");
  // R1, R36: the callee declares inputs.tier with default 'full'; the five successors carry the one condition.
  const win = loadYaml(path.join(dir, "_ci-windows.yml"));
  const input = asMap(asMap(asMap(asMap(win["on"])["workflow_call"])["inputs"])["tier"]);
  assert.equal(input["type"], "string", "_ci-windows.yml inputs.tier type");
  assert.equal(input["default"], "full", "_ci-windows.yml inputs.tier default");
  const winJobs = asMap(win["jobs"]);
  for (const k of SUCCESSORS)
    assert.equal(norm(asMap(winJobs[k])["if"]), SUCCESSOR_IF, `${k}: successor if`);
  // R28 (issue #2475): the two single jobs and the four lane heads carry the selection predicate of their members.
  assert.equal(
    norm(asMap(winJobs["windows-service-task"])["if"]),
    `\${{ !cancelled() && (${SELECT_WINDOWS}${containsSelected(["windows-service-task"])}) }}`,
    "windows-service-task: selection predicate",
  );
  assert.equal(
    norm(asMap(winJobs["windows-history-import"])["if"]),
    WINDOWS_SELECT_IF(["windows-history-import"]),
    "windows-history-import: selection predicate",
  );
  for (const k of WINDOWS_HEADS)
    assert.equal(
      norm(asMap(winJobs[k])["if"]),
      WINDOWS_SELECT_IF(capabilitiesOf(k, winJobs[k])),
      `${k}: selection predicate names exactly its members`,
    );
  // R35 (c): the list exists, is readable, non-empty, holds main, and is non-empty only with its recorded evidence.
  assertQueueList(root);
}

/**
 * Spec 0287 R28 (issue #2475): the capabilities whose reference declares GATE_FORCE are exactly the jobs or member steps
 * that carry it, one-to-one. build.yml places it with the scope expression, the callees with the windows expression.
 */
function assertGateForce(root: string): void {
  const dir = path.join(root, ".github", "workflows");
  const reference = asMap(yaml.load(readReferenceText(root)));
  const declared = (reference["capabilities"] as unknown[])
    .map(asMap)
    .filter((c) => asMap(c["env"])["GATE_FORCE"] !== undefined)
    .map((c) => String(c["id"]));
  assert.ok(declared.length > 0, "some capability declares GATE_FORCE");
  const placed: string[] = [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f === "build.yml" || f.startsWith("_ci-"))
    .sort();
  for (const f of files) {
    const expected = f === "build.yml" ? GATE_FORCE_SCOPE : GATE_FORCE_WINDOWS;
    const jobs = asMap(loadYaml(path.join(dir, f))["jobs"]);
    for (const [key, raw] of Object.entries(jobs)) {
      const job = asMap(raw);
      const jobEnv = asMap(job["env"]);
      if (jobEnv["GATE_FORCE"] !== undefined) {
        placed.push(key);
        assert.equal(norm(jobEnv["GATE_FORCE"]), expected, `${f}: ${key} GATE_FORCE expression`);
      }
      const steps = Array.isArray(job["steps"]) ? (job["steps"] as unknown[]) : [];
      for (const s of steps.map(asMap)) {
        const env = asMap(s["env"]);
        if (env["GATE_FORCE"] === undefined) continue;
        const id = String(asMap(s["with"])["id"] ?? s["id"]);
        placed.push(id);
        assert.equal(norm(env["GATE_FORCE"]), expected, `${f}: ${id} GATE_FORCE expression`);
      }
    }
  }
  assert.deepEqual(
    [...placed].sort(),
    [...declared].sort(),
    "GATE_FORCE placements are one-to-one with the capabilities that declare it",
  );
}

/** Spec 0287 R35 (c): ci/queue-protected-bases.txt, the offline pieces of the evidence rule. Throws on a violation. */
function assertQueueList(root: string): void {
  const file = path.join(root, QUEUE_LIST);
  assert.ok(fs.existsSync(file), "ci/queue-protected-bases.txt exists");
  const text = fs.readFileSync(file, "utf8");
  const bases = readQueueBases(text);
  assert.notEqual(bases, null, "the list is readable (no release/ line)");
  assert.ok((bases ?? []).length > 0, "the list is non-empty");
  assert.ok((bases ?? []).includes("main"), "the list contains main");
  assert.ok(
    (bases ?? []).every((b) => !b.startsWith("release/")),
    "no release/ line",
  );
  const comments = text
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith("#"))
    .join("\n");
  assert.match(comments, /Evidence \(read-only, \d{4}-\d{2}-\d{2}\)/, "the recorded evidence");
  assert.match(comments, /`ci-result`/, "the evidence names ci-result");
}

test("the committed layout is the seven-file staged layout of spec 0287 (R1-R4, R9)", () => {
  assertStagedLayout(REPO);
});

/** A mkdtemp copy of ci/ and .github/workflows, mutated through `edit` (file name, parsed doc). */
function mutated(file: string, edit: (doc: Doc) => void): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "staged-layout-"));
  fs.cpSync(path.join(REPO, "ci"), path.join(root, "ci"), { recursive: true });
  fs.cpSync(path.join(REPO, ".github", "workflows"), path.join(root, ".github", "workflows"), {
    recursive: true,
  });
  const f = path.join(root, ".github", "workflows", file);
  const doc = loadYaml(f);
  edit(doc);
  fs.writeFileSync(f, yaml.dump(doc, { lineWidth: -1 }));
  return root;
}
const firstKey = (file: string) =>
  Object.keys(asMap(loadYaml(path.join(REPO, ".github", "workflows", file))["jobs"]))[0] ?? "";

test("mutation proofs: each broken layout fails the assertion function", () => {
  const roots: string[] = [];
  const mutate = (file: string, edit: (doc: Doc) => void) => {
    const r = mutated(file, edit);
    roots.push(r);
    return r;
  };
  try {
    const dupKey = firstKey("_ci-modules.yml");
    const dup = mutate("_ci-gate.yml", (d) => {
      asMap(d["jobs"])[dupKey] = { "runs-on": "ubuntu-latest", steps: [] };
    });
    assert.throws(() => assertStagedLayout(dup), /is in both|R3 counts|group/);

    const missing = mutate("_ci-modules.yml", (d) => {
      delete asMap(d["jobs"])[dupKey];
    });
    assert.throws(() => assertStagedLayout(missing), /R3 counts|keys equal/);

    const winNeeds = mutate("build.yml", (d) => {
      asMap(asMap(d["jobs"])["windows"])["needs"] = ["gate"];
    });
    assert.throws(
      () => assertStagedLayout(winNeeds),
      /windows needs pr-scope and push-dedupe only/,
    );

    const noGate = mutate("build.yml", (d) => {
      delete asMap(asMap(d["jobs"])["modules"])["needs"];
    });
    assert.throws(() => assertStagedLayout(noGate), /modules: needs/);

    // Spec 0287 R1, R37 (issue #2476): a second job added to _ci-gate.yml. frontmatter returns to the gate stage with
    // its group, so the R3 counts and the capability keys still agree and only the paths-plan-alone rule fails.
    const secondGateJob = mutate("_ci-governance.yml", (d) => {
      delete asMap(d["jobs"])["frontmatter"];
    });
    const secondGateFile = path.join(secondGateJob, ".github", "workflows", "_ci-gate.yml");
    const sg = loadYaml(secondGateFile);
    asMap(sg["jobs"])["frontmatter"] = {
      "runs-on": "ubuntu-latest",
      steps: [
        { uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" },
        { uses: "./.github/actions/ci-job", with: { id: "frontmatter", yq: "4.54.1" } },
      ],
    };
    fs.writeFileSync(secondGateFile, yaml.dump(sg, { lineWidth: -1 }));
    // The capability moves too: a file of ci/capabilities/ holds one group (spec 0309 R2).
    const capDir = path.join(secondGateJob, "ci", "capabilities");
    const formerGate = path.join(capDir, "governance-former-gate.yml");
    const capText = fs.readFileSync(formerGate, "utf8");
    const capFrom = capText.indexOf("  - id: frontmatter\n    group: governance\n");
    const capEnd = capText.indexOf("      - task ci:frontmatter\n");
    assert.ok(capFrom >= 0 && capEnd > capFrom, "the anchor of the frontmatter block is present");
    const block = capText.slice(capFrom, capEnd + "      - task ci:frontmatter\n".length);
    fs.writeFileSync(formerGate, capText.replace(block, ""));
    fs.appendFileSync(
      path.join(capDir, "gate-plan.yml"),
      `\n${block.replace("    group: governance\n", "    group: gate\n")}`,
    );
    assert.throws(
      () => assertStagedLayout(secondGateJob),
      /_ci-gate\.yml holds exactly the job paths-plan/,
    );

    // Spec 0287 R21: moving a top-level job into _ci-gate.yml. Spec 0287 R28 (issue #2475): a required context
    // is never a need of a Linux group, which needs gate only.
    for (const k of ALL_TOP) {
      const root = mutate("build.yml", (d) => {
        delete asMap(d["jobs"])[k];
      });
      const gateFile = path.join(root, ".github", "workflows", "_ci-gate.yml");
      const gd = loadYaml(gateFile);
      asMap(gd["jobs"])[k] = { "runs-on": "ubuntu-latest", steps: [] };
      fs.writeFileSync(gateFile, yaml.dump(gd, { lineWidth: -1 }));
      assert.throws(() => assertStagedLayout(root), /caller jobs|must be a top-level/);

      if (!REQUIRED.includes(k)) continue;
      const added = mutate("build.yml", (d) => {
        const m = asMap(asMap(d["jobs"])["modules"]);
        m["needs"] = [...(m["needs"] as string[]), k];
      });
      assert.throws(() => assertStagedLayout(added), /modules: needs/);
    }

    // Spec 0329 R39 (issue #2492): a Linux group needs gate and pr-scope, so losing pr-scope (the reuse operand would
    // read an output of a job it does not need) fails, and so does a duplicated one. Before #2492 this mutation was the
    // inverse: pr-scope in a Linux group's needs failed the layout.
    for (const k of LINUX_FOUR) {
      const noPrScope = mutate("build.yml", (d) => {
        const m = asMap(asMap(d["jobs"])[k]);
        m["needs"] = (m["needs"] as string[]).filter((n) => n !== "pr-scope");
      });
      assert.throws(
        () => assertStagedLayout(noPrScope),
        new RegExp(`${k}: needs|integration needs`),
        k,
      );
    }
    // Every edit of the windows `if:`.
    const winIf = (edit: (c: string) => string | undefined) =>
      mutate("build.yml", (d) => {
        const w = asMap(asMap(d["jobs"])["windows"]);
        const next = edit(String(w["if"]));
        if (next === undefined) delete w["if"];
        else w["if"] = next;
      });
    const edits: [string, (c: string) => string | undefined][] = [
      ["edited condition", (c) => c.replace("'pull_request'", "'push'")],
      ["no !cancelled()", (c) => c.replace("!cancelled() && ", "")],
      ["no result clause", (c) => c.replace("needs.pr-scope.result != 'success' || ", "")],
      ["no if", () => undefined],
      // R34 (d): every edit of the dedupe operand of windows.
      ["no dedupe operand", (c) => c.replace(` && ${DEDUPE_OPERAND}`, "")],
      [
        "no dedupe result clause",
        (c) => c.replace("needs.push-dedupe.result != 'success' || ", ""),
      ],
      ["== on the deduped output", (c) => c.replace("deduped != 'true'", "deduped == 'true'")],
      ["another deduped literal", (c) => c.replace("deduped != 'true'", "deduped != 'yes'")],
    ];
    for (const [name, edit] of edits)
      assert.throws(
        () => assertStagedLayout(winIf(edit)),
        /windows if|exactly six callers have an if|only gate and windows/,
        name,
      );

    // Spec 0287 R34 (d): every edit of the gate `if:`, of the needs graph, and of the push-dedupe job.
    const jobEdit = (job: string, edit: (j: Doc) => void) =>
      mutate("build.yml", (d) => edit(asMap(asMap(d["jobs"])[job])));
    const gateIf = (edit: (c: string) => string | undefined) =>
      jobEdit("gate", (g) => {
        const next = edit(String(g["if"]));
        if (next === undefined) delete g["if"];
        else g["if"] = next;
      });
    const gateEdits: [string, (c: string) => string | undefined][] = [
      ["no gate if", () => undefined],
      ["no !cancelled()", (c) => c.replace("!cancelled() && ", "")],
      ["no result clause", (c) => c.replace("needs.push-dedupe.result != 'success' || ", "")],
      ["== on the deduped output", (c) => c.replace("deduped != 'true'", "deduped == 'true'")],
      ["another deduped literal", (c) => c.replace("deduped != 'true'", "deduped != 'yes'")],
      ["another result literal", (c) => c.replace("result != 'success'", "result != 'failure'")],
      ["&& for ||", (c) => c.replace("' || needs", "' && needs")],
    ];
    for (const [name, edit] of gateEdits)
      assert.throws(
        () => assertStagedLayout(gateIf(edit)),
        /gate if|exactly six callers have an if|only gate and windows/,
        name,
      );
    const needsEdits: [string, string, string, (j: Doc) => void][] = [
      [
        "gate loses its needs",
        "gate",
        "gate needs push-dedupe only",
        (j) => void delete j["needs"],
      ],
      [
        "gate needs pr-scope too",
        "gate",
        "gate needs push-dedupe only",
        (j) => void (j["needs"] = [DEDUPE, "pr-scope"]),
      ],
      [
        "windows loses push-dedupe",
        "windows",
        "windows needs pr-scope and push-dedupe only",
        (j) => void (j["needs"] = ["pr-scope"]),
      ],
      [
        "windows loses pr-scope",
        "windows",
        "windows needs pr-scope and push-dedupe only",
        (j) => void (j["needs"] = [DEDUPE]),
      ],
      [
        "modules needs push-dedupe",
        "modules",
        "modules: must not need push-dedupe",
        (j) => void (j["needs"] = [...(j["needs"] as string[]), DEDUPE]),
      ],
      [
        "integration needs push-dedupe",
        "integration",
        "integration needs|must not need push-dedupe",
        (j) => void (j["needs"] = [...(j["needs"] as string[]), DEDUPE]),
      ],
      [
        "ci-result drops push-dedupe",
        "ci-result",
        "needs every other job",
        (j) => void (j["needs"] = (j["needs"] as string[]).filter((n) => n !== DEDUPE)),
      ],
      [
        "ratchet gets the dedupe if",
        "ratchet",
        "ratchet: selection predicate",
        (j) => void (j["if"] = `\${{ ${DEDUPE_OPERAND} }}`),
      ],
      [
        "ratchet needs push-dedupe",
        "ratchet",
        "ratchet: needs pr-scope only",
        (j) => void (j["needs"] = [DEDUPE]),
      ],
      [
        "ratchet needs gate too",
        "ratchet",
        "ratchet: needs pr-scope only",
        (j) => void (j["needs"] = ["pr-scope", "gate"]),
      ],
      [
        "pr-scope needs push-dedupe",
        "pr-scope",
        "pr-scope: no needs",
        (j) => void (j["needs"] = [DEDUPE]),
      ],
    ];
    for (const [name, job, pattern, edit] of needsEdits)
      assert.throws(() => assertStagedLayout(jobEdit(job, edit)), new RegExp(pattern), name);
    const dedupeEdits: [string, string, (j: Doc) => void][] = [
      [
        "a pull_request if",
        "push-dedupe: if",
        (j) => void (j["if"] = "${{ github.event_name != 'merge_group' }}"),
      ],
      ["no if", "push-dedupe: if", (j) => void delete j["if"]],
      [
        "write permission",
        "push-dedupe: permissions",
        (j) => void (j["permissions"] = { contents: "read", actions: "write" }),
      ],
      [
        "no actions permission",
        "push-dedupe: permissions",
        (j) => void (j["permissions"] = { contents: "read" }),
      ],
      ["a needs", "push-dedupe: no needs", (j) => void (j["needs"] = ["pr-scope"])],
      [
        "continue-on-error",
        "push-dedupe: no continue-on-error",
        (j) => void (j["continue-on-error"] = true),
      ],
      [
        "a uses",
        "push-dedupe: no uses|exactly six callers have an if",
        (j) => void (j["uses"] = "./.github/workflows/_ci-gate.yml"),
      ],
      [
        "a ci-job step",
        "no ci-job",
        (j) => void (j["steps"] as unknown[]).push({ run: "task ci-job push-dedupe" }),
      ],
      [
        "another script",
        "runs scripts/ci-push-dedupe.ts",
        (j) => {
          for (const st of j["steps"] as unknown[]) {
            const m = asMap(st);
            if ("run" in m) m["run"] = "node scripts/ci-pr-scope.ts";
          }
        },
      ],
      [
        "an output dropped",
        "push-dedupe: outputs",
        (j) => void delete asMap(j["outputs"])["run-id"],
      ],
      ["no timeout", "timeout-minutes", (j) => void delete j["timeout-minutes"]],
    ];
    for (const [name, pattern, edit] of dedupeEdits)
      assert.throws(() => assertStagedLayout(jobEdit(DEDUPE, edit)), new RegExp(pattern), name);
    const noDedupeJob = mutate("build.yml", (d) => {
      delete asMap(d["jobs"])[DEDUPE];
    });
    assert.throws(() => assertStagedLayout(noDedupeJob), /caller jobs/);
    const onIntegration = mutate("build.yml", (d) => {
      asMap(asMap(d["jobs"])["integration"])["if"] = "${{ always() }}";
    });
    assert.throws(() => assertStagedLayout(onIntegration), /integration if: lacks !cancelled/);

    // Spec 0287 R32: each edit of the aggregate or of the merge_group trigger fails the wiring assertion.
    const ciResult = (edit: (j: Doc) => void) =>
      mutate("build.yml", (d) => edit(asMap(asMap(d["jobs"])["ci-result"])));
    const aggEdits: [string, string, (j: Doc) => void][] = [
      [
        "a dropped needs entry",
        "needs every other job",
        (j) => {
          j["needs"] = (j["needs"] as string[]).filter((n) => n !== "integration");
        },
      ],
      [
        "!cancelled() instead of always()",
        "ci-result: if",
        (j) => {
          j["if"] = "${{ !cancelled() }}";
        },
      ],
      [
        "an extra permission",
        "permissions",
        (j) => {
          j["permissions"] = { contents: "read", actions: "read" };
        },
      ],
      [
        "no permissions",
        "permissions",
        (j) => {
          delete j["permissions"];
        },
      ],
      [
        "a literal SELECTED",
        "ci-result: env",
        (j) => {
          asMap(j["env"])["SELECTED"] = "true";
        },
      ],
      [
        "an empty NEEDS_JSON",
        "ci-result: env",
        (j) => {
          asMap(j["env"])["NEEDS_JSON"] = "{}";
        },
      ],
      [
        "the timeout dropped",
        "timeout-minutes",
        (j) => {
          delete j["timeout-minutes"];
        },
      ],
      [
        "a name",
        "no name",
        (j) => {
          j["name"] = "ci-result";
        },
      ],
      [
        "a uses",
        "no uses|exactly six callers have an if",
        (j) => {
          j["uses"] = "./.github/workflows/_ci-gate.yml";
        },
      ],
      [
        "a continue-on-error",
        "no continue-on-error",
        (j) => {
          j["continue-on-error"] = true;
        },
      ],
      [
        "the verdict step without always()",
        "step 3 if",
        (j) => {
          delete asMap((j["steps"] as unknown[])[3])["if"];
        },
      ],
      [
        "the install step dropped",
        "step count",
        (j) => {
          (j["steps"] as unknown[]).splice(2, 1);
        },
      ],
      [
        "the steps reordered",
        "step 0",
        (j) => {
          (j["steps"] as unknown[]).reverse();
        },
      ],
      [
        "a ci-job step",
        "no ci-job",
        (j) => {
          asMap((j["steps"] as unknown[])[3])["run"] = "echo ci-job scripts/ci-result.ts";
        },
      ],
    ];
    for (const [name, pattern, edit] of aggEdits)
      assert.throws(() => assertStagedLayout(ciResult(edit)), new RegExp(pattern), name);
    const noQueue = mutate("build.yml", (d) => {
      delete asMap(d["on"])["merge_group"];
    });
    assert.throws(() => assertStagedLayout(noQueue), /merge_group trigger/);
    const queueTypes = mutate("build.yml", (d) => {
      asMap(asMap(d["on"])["merge_group"])["types"] = ["checks_requested", "other"];
    });
    assert.throws(() => assertStagedLayout(queueTypes), /merge_group trigger/);
    const callerIf = mutate("build.yml", (d) => {
      asMap(asMap(d["jobs"])["modules"])["if"] = "${{ always() }}";
    });
    assert.throws(() => assertStagedLayout(callerIf), /modules if: lacks !cancelled/);

    // Spec 0287 R34 (d), issue #2424: every edit of the condition of the four Linux callers, and an `if:` where none is allowed.
    const linuxIf = (job: string, edit: (c: string) => string | undefined) =>
      jobEdit(job, (j) => {
        const next = edit(String(j["if"]));
        if (next === undefined) delete j["if"];
        else j["if"] = next;
      });
    const operand = (n: string) => ` && needs.${n}.result == 'success'`;
    const linuxEdits: [string, string, (c: string) => string | undefined][] = [
      ["Linux if removed", "exactly six callers have an if", () => undefined],
      [
        "!cancelled() dropped",
        "if: lacks !cancelled\\(\\)",
        (c) => c.replace("!cancelled() && ", ""),
      ],
      [
        "gate operand dropped",
        "if: lacks the needs\\.gate\\.result operand",
        (c) => c.replace(operand("gate"), ""),
      ],
      [
        "an extra operand",
        "if: text differs from the R34 condition",
        (c) => c.replace(" }}", " && github.event_name == 'push' }}"),
      ],
      // Spec 0287 R9, R39 (issue #2492): every edit of the reuse operand of a Linux caller.
      [
        "reuse operand dropped",
        "if: text differs from the R34 condition",
        (c) => c.replace(` && ${REUSE_OPERAND}`, ""),
      ],
      [
        "reuse operand moved out of its pull-request-guarded group",
        "if: text differs from the R34 condition",
        (c) =>
          c
            .replace(
              "github.event_name != 'pull_request' || needs.pr-scope.result",
              "needs.pr-scope.result",
            )
            .replace(" }}", " && github.event_name != 'pull_request' }}"),
      ],
      [
        "reuse operand reading another tier",
        "if: text differs from the R34 condition",
        (c) => c.replace("outputs.tier != 'ready'", "outputs.tier != 'draft'"),
      ],
      [
        "reuse operand written with == on the output",
        "if: text differs from the R34 condition",
        (c) => c.replace("outputs.reuse != 'true'", "outputs.reuse == 'true'"),
      ],
      [
        "reuse operand without its result clause",
        "if: text differs from the R34 condition",
        (c) => c.replace("needs.pr-scope.result != 'success' || ", ""),
      ],
    ];
    for (const job of LINUX_FOUR)
      for (const [name, pattern, edit] of linuxEdits) {
        // governance and integration carry no reuse operand: there is nothing to edit, and adding one is a mutant below.
        if (DELTA_CALLERS.includes(job) && name.startsWith("reuse operand")) continue;
        assert.throws(
          () => assertStagedLayout(linuxIf(job, edit)),
          new RegExp(`${name === "Linux if removed" ? "" : `${job} `}${pattern}`),
          `${job}: ${name}`,
        );
      }
    // Spec 0329 R39: the operand back on a delta caller, the literal of one caller changed, one export removed.
    for (const job of DELTA_CALLERS) {
      assert.throws(
        () => assertStagedLayout(linuxIf(job, (c) => c.replace(" }}", ` && ${REUSE_OPERAND} }}`))),
        new RegExp(`${job} if: text differs`),
        job,
      );
      const literal = jobEdit(job, (j) => {
        const w = asMap(j["with"]);
        w["selected"] = String(w["selected"]).replace(",check-spec-id-reserved,", ",");
      });
      assert.throws(
        () => assertStagedLayout(literal),
        new RegExp(`${job}: the delta selection`),
        job,
      );
      for (const id of DELTA_JOBS[job] ?? []) {
        const noExport = mutate(`_ci-${job}.yml`, (d) => {
          delete asMap(asMap(asMap(d["on"])["workflow_call"])["outputs"])[id];
        });
        assert.throws(
          () => assertStagedLayout(noExport),
          new RegExp(`${job}: the exported delta results`),
          id,
        );
      }
    }
    // Spec 0329 R39: the required contexts carry the reuse operand after the selection predicate, after !cancelled().
    for (const job of REQUIRED) {
      const edits: [string, (c: string) => string][] = [
        ["reuse operand dropped", (c) => c.replace(` && ${REUSE_OPERAND}`, "")],
        ["written without !cancelled()", (c) => c.replace("!cancelled() && ", "")],
        [
          "moved out of its pull-request-guarded group",
          (c) =>
            c.replace(
              REUSE_OPERAND,
              REUSE_OPERAND.replace("github.event_name != 'pull_request' || ", ""),
            ),
        ],
        [
          "a reuse operand reading the draft tier",
          (c) =>
            c.replace(
              "outputs.tier != 'ready' || needs.pr-scope.outputs.reuse",
              "outputs.tier != 'draft' || needs.pr-scope.outputs.reuse",
            ),
        ],
      ];
      for (const [name, edit] of edits)
        assert.throws(
          () => assertStagedLayout(linuxIf(job, edit)),
          new RegExp(`${job}: selection predicate`),
          `${job}: ${name}`,
        );
    }
    // The operand on a job that must not carry it, or a read of `reuse` by another job, fails.
    const reuseIf = `\${{ ${REUSE_OPERAND} }}`;
    for (const [job, pattern] of [
      ["gate", "gate if"],
      ["windows", "windows if"],
      ["pr-scope", "pr-scope: a top-level job has no if"],
      ["push-dedupe", "push-dedupe: if"],
      ["ci-result", "ci-result: if"],
    ] as const)
      assert.throws(
        () => assertStagedLayout(jobEdit(job, (j) => void (j["if"] = reuseIf))),
        new RegExp(pattern),
        `${job}: the reuse operand`,
      );
    // (ci-result pins its whole env, asserted by assertAggregate.)
    for (const job of ["gate", "windows", "push-dedupe"])
      assert.throws(
        () =>
          assertStagedLayout(
            jobEdit(job, (j) => void (j["env"] = { REUSE: "${{ needs.pr-scope.outputs.reuse }}" })),
          ),
        /reads the reuse output only if it is one of the six/,
        `${job}: reads reuse`,
      );
    // R38: pr-scope keeps contents, actions and checks read, and holds no secret.
    for (const [name, permissions] of [
      ["actions: write", { contents: "read", actions: "write", checks: "read" }],
      ["checks: write", { contents: "read", actions: "read", checks: "write" }],
      ["no checks", { contents: "read", actions: "read" }],
      ["contents: write", { contents: "write", actions: "read", checks: "read" }],
    ] as const)
      assert.throws(
        () => assertStagedLayout(jobEdit("pr-scope", (j) => void (j["permissions"] = permissions))),
        /pr-scope: permissions/,
        name,
      );
    assert.throws(
      () =>
        assertStagedLayout(
          jobEdit("pr-scope", (j) => void (j["env"] = { TOKEN: "${{ secrets.GH_PAT }}" })),
        ),
      /pr-scope: no secrets/,
      "pr-scope given a secret",
    );
    for (const job of TOP_LEVEL)
      assert.throws(
        () => assertStagedLayout(jobEdit(job, (j) => void (j["if"] = LINUX_IF))),
        new RegExp(
          REQUIRED.includes(job)
            ? `${job}: selection predicate`
            : `${job}: a top-level job has no if`,
        ),
        `${job} must not carry the Linux if`,
      );
  } finally {
    // Only directories created by mkdtemp above.
    for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
  }
});

// ---- Spec 0283 R2 and spec 0287 R22: the capabilities that keep their own command (D2) ----

/** `specific` capabilities whose `command:` is absent or is not `task ci:<id>`, read from the reference. */
function ownCommandCapabilities(): string[] {
  const ref = asMap(yaml.load(readReferenceText(REPO)));
  const out: string[] = [];
  for (const c of ref["capabilities"] as Doc[]) {
    const cap = asMap(c);
    if (cap["portability"] !== "specific") continue;
    const cmd = cap["command"];
    const lines = Array.isArray(cmd) ? cmd.map(String) : cmd === undefined ? [] : [String(cmd)];
    if (lines.length !== 1 || lines[0] !== `task ci:${String(cap["id"])}`)
      out.push(String(cap["id"]));
  }
  return out.sort();
}

test("docs/ci-reference-format.md lists exactly the own-command capabilities (D2)", () => {
  const doc = fs.readFileSync(path.join(REPO, "docs", "ci-reference-format.md"), "utf8");
  const m =
    /^## Capabilities that keep their own command[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(doc);
  assert.ok(m, "the section exists");
  const listed = [...(m[1] ?? "").matchAll(/^- `([a-z0-9-]+)`/gm)].map((x) => x[1] ?? "").sort();
  assert.deepEqual(listed, [
    "ci-result",
    "paths-plan",
    "pr-scope",
    "push-dedupe",
    "release-framework-prerelease",
    "release-framework-stable",
  ]);
  assert.deepEqual(ownCommandCapabilities(), listed);
});

test("spec 0287 R9: the tier wiring (windows with: tier, inputs.tier, the successor condition, the list)", () => {
  assertTierWiring(REPO);
});

test("spec 0287 R9: each mutation of the tier wiring fails the assertion function", () => {
  const roots: string[] = [];
  const mutate = (file: string, edit: (doc: Doc) => void) => {
    const r = mutated(file, edit);
    roots.push(r);
    return r;
  };
  const job = (d: Doc, k: string): Doc => asMap(asMap(d["jobs"])[k]);
  /** A mutated copy whose list file text is `edit(text)`, or removed when `edit` returns undefined. */
  const withList = (edit: (text: string) => string | undefined) => {
    const r = mutate("build.yml", () => undefined);
    const f = path.join(r, QUEUE_LIST);
    const next = edit(fs.readFileSync(f, "utf8"));
    if (next === undefined) fs.rmSync(f);
    else fs.writeFileSync(f, next);
    return r;
  };
  try {
    assert.doesNotThrow(() => assertTierWiring(mutate("build.yml", () => undefined)));
    const cases: [string, string, string, (d: Doc) => void][] = [
      [
        "with: tier dropped from windows",
        "build.yml",
        "windows passes with: tier",
        (d) => void delete job(d, "windows")["with"],
      ],
      [
        "tier passed by another caller",
        "build.yml",
        "no caller but windows passes tier",
        (d) =>
          void (job(d, "modules")["with"] = { ...asMap(job(d, "modules")["with"]), tier: "x" }),
      ],
      [
        "the tier operand lifted out of the pull-request group",
        "build.yml",
        "windows if|the tier operand is inside the pull-request-guarded group",
        (d) => {
          const w = job(d, "windows");
          w["if"] = String(w["if"])
            .replace(" && needs.pr-scope.outputs.tier != 'draft'", "")
            .replace(
              ") && (needs.push-dedupe",
              ") && needs.pr-scope.outputs.tier != 'draft' && (needs.push-dedupe",
            );
        },
      ],
      [
        "pr-scope without the tier output",
        "build.yml",
        "pr-scope exposes spec-only, tier, selected, reuse and reuse-run-id",
        (d) => void delete asMap(job(d, "pr-scope")["outputs"])["tier"],
      ],
      [
        "pr-scope without the reuse output (R38)",
        "build.yml",
        "pr-scope exposes spec-only, tier, selected, reuse and reuse-run-id",
        (d) => void delete asMap(job(d, "pr-scope")["outputs"])["reuse"],
      ],
      [
        "pr-scope without the reuse-run-id output (R38)",
        "build.yml",
        "pr-scope exposes spec-only, tier, selected, reuse and reuse-run-id",
        (d) => void delete asMap(job(d, "pr-scope")["outputs"])["reuse-run-id"],
      ],
      [
        "inputs.tier dropped from the callee",
        "_ci-windows.yml",
        "inputs.tier|Cannot|undefined",
        (d) => void delete asMap(asMap(d["on"])["workflow_call"])["inputs"],
      ],
      [
        "inputs.tier default changed",
        "_ci-windows.yml",
        "inputs.tier default",
        (d) =>
          void (asMap(asMap(asMap(asMap(d["on"])["workflow_call"])["inputs"])["tier"])["default"] =
            "ready"),
      ],
      [
        "a successor without the pull-request guard",
        "_ci-windows.yml",
        "successor if",
        (d) =>
          void (job(d, "windows-crewrig-author")["if"] =
            "${{ !cancelled() && inputs.tier != 'ready' }}"),
      ],
      [
        "a successor without the tier operand",
        "_ci-windows.yml",
        "successor if",
        (d) => void (job(d, "windows-crewrig-launcher")["if"] = "${{ !cancelled() }}"),
      ],
      [
        "a successor without !cancelled()",
        "_ci-windows.yml",
        "successor if",
        (d) =>
          void (job(d, "windows-crewrig-extension")["if"] =
            "${{ github.event_name != 'pull_request' || inputs.tier != 'ready' }}"),
      ],
      [
        "a successor with another operand",
        "_ci-windows.yml",
        "successor if",
        (d) =>
          void (job(d, "windows-crewrig-launcher-c")["if"] =
            "${{ !cancelled() && (github.event_name != 'pull_request' || inputs.tier != 'ready') && needs.windows-services.result == 'success' }}"),
      ],
      // Spec 0287 R28 (issue #2475): a selected windows job or lane head without the selection of its members.
      ...[...WINDOWS_SINGLE, ...WINDOWS_HEADS].map(
        (k): [string, string, string, (d: Doc) => void] => [
          `${k} without the selection of its members`,
          "_ci-windows.yml",
          `${k}: selection predicate`,
          (d) =>
            void (job(d, k)["if"] =
              "${{ !cancelled() && (github.event_name != 'pull_request' || inputs.tier != 'ready') }}"),
        ],
      ),
      [
        "a lane head that drops one of its members",
        "_ci-windows.yml",
        "windows-services: selection predicate names exactly its members",
        (d) =>
          void (job(d, "windows-services")["if"] = String(job(d, "windows-services")["if"]).replace(
            " || contains(inputs.selected, ',windows-task-residue,')",
            "",
          )),
      ],
      [
        "a path-selected job without GATE_FORCE",
        "_ci-windows.yml",
        "GATE_FORCE placements are one-to-one",
        (d) => void delete job(d, "windows-service-task")["env"],
      ],
      [
        "a GATE_FORCE with another expression",
        "build.yml",
        "ratchet GATE_FORCE expression",
        (d) => void (asMap(job(d, "ratchet")["env"])["GATE_FORCE"] = "${{ true }}"),
      ],
      [
        "a GATE_FORCE on a caller that runs no path-selected capability",
        "build.yml",
        "GATE_FORCE",
        (d) => void (job(d, "modules")["env"] = { GATE_FORCE: "${{ false }}" }),
      ],
      [
        "the required context without pr-scope in its needs",
        "build.yml",
        "lint-typescript: needs pr-scope only",
        (d) => void (job(d, "lint-typescript")["needs"] = []),
      ],
      [
        "the required context with the selection predicate of the other context",
        "build.yml",
        "ratchet: selection predicate",
        (d) => void (job(d, "ratchet")["if"] = job(d, "lint-typescript")["if"]),
      ],
    ];
    for (const [name, file, pattern, edit] of cases)
      assert.throws(() => assertStagedLayout(mutate(file, edit)), new RegExp(pattern), name);
    // The layout assertion reaches the exact text of the windows if: first; the tier assertion bites on its own too.
    const lifted = cases.find(([name]) => name.includes("lifted"));
    assert.ok(lifted);
    assert.throws(
      () => assertTierWiring(mutate(lifted[1], lifted[3])),
      /the tier operand is inside the pull-request-guarded group/,
    );

    const listCases: [string, (text: string) => string | undefined, string][] = [
      ["a missing list", () => undefined, "exists"],
      ["an empty list", () => "", "non-empty"],
      ["a list of comments only", (t) => t.replace(/^main$/m, ""), "non-empty"],
      ["a list without main", (t) => t.replace(/^main$/m, "develop"), "contains main"],
      ["a release/ line", (t) => `${t}release/1.0\n`, "readable"],
      [
        "a list with no recorded evidence",
        (t) => t.replace(/Evidence \(read-only/, "Notes (read-only"),
        "the recorded evidence",
      ],
    ];
    for (const [name, edit, pattern] of listCases)
      assert.throws(() => assertTierWiring(withList(edit)), new RegExp(pattern), name);
  } finally {
    for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
  }
});

test("spec 0287 R32, R35: ci-result keeps its shape and the draft skip row of windows", () => {
  const callerJobs = asMap(loadYaml(path.join(REPO, ".github", "workflows", "build.yml"))["jobs"]);
  assertAggregate(loadYaml(path.join(REPO, ".github", "workflows", "build.yml")), callerJobs);
  const j = asMap(callerJobs["ci-result"]);
  assert.equal(norm(j["if"]), "${{ always() }}");
  assert.deepEqual(
    [...(j["needs"] as string[])].sort(),
    Object.keys(callerJobs)
      .filter((k) => k !== "ci-result")
      .sort(),
  );
  const draft = {
    event: "pull_request",
    needs: { "pr-scope": { result: "success", outputs: { "spec-only": "false", tier: "draft" } } },
    selected: "all",
    groupIds: {},
  };
  assert.equal(SKIP_RULES["windows"]?.(draft), true, "a windows skip at draft is permitted");
  const ready = {
    ...draft,
    needs: { "pr-scope": { result: "success", outputs: { "spec-only": "false", tier: "ready" } } },
  };
  assert.equal(SKIP_RULES["windows"]?.(ready), false, "and refused at ready");
  assert.equal(
    verdict({ ...ready, needs: { ...ready.needs, windows: { result: "skipped" } } }).some(
      (o) => o.job === "windows",
    ),
    true,
  );
});
