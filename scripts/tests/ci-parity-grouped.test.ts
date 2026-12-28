// Spec 0049 R33 (with R7, R27a) and spec 0283 R5: a grouped GitHub job (checkout, one `mode: setup`
// step, N named `mode: run` member steps, a final cancel-on-failure) through scripts/check-ci-parity.ts
// over a hermetic fixture (scripts/tests/lib/ci-parity-fixture.ts), plus the push checker reading the
// same shape (scripts/lib/ci-push/grouped-steps.ts, evaluate.ts). The members used are the eight capabilities of the two
// grouped jobs taskfile-tree and taskfile-commands of _ci-governance.yml (issue #2321 step 8b; in the gate stage until
// issue #2476, spec 0287 R37): install none, omit-dev, ci.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { checkJobConditions, show } from "../lib/ci-push/evaluate.ts";
import type { PushInputs } from "../lib/ci-push/evaluate.ts";
import { groupMembers } from "../lib/ci-push/grouped-steps.ts";
import { makeFixture, runCheck } from "./lib/ci-parity-fixture.ts";
import { load } from "js-yaml";

const GOVERNANCE = ".github/workflows/_ci-governance.yml";
const CHECKOUT = "      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n";
const CANCEL = "      - uses: ./.github/actions/cancel-on-failure\n        if: failure()\n";
const NONE = { id: "check-setup-file-size", install: "none" };
const OMIT = { id: "check-taskfile-tree", install: "" };
const CI = { id: "lint-typescript-selftest", install: "ci" };
/** The members of the two governance groups this fixture replaces, in ascending install order. */
const REAL = [
  NONE,
  { id: "check-taskfile-tree-selftest", install: "" },
  OMIT,
  { id: "check-test-select-selftest", install: "" },
  { id: "check-test-select", install: "" },
  { id: "check-taskfile-commands-selftest", install: "" },
  { id: "check-taskfile-commands", install: "" },
  CI,
];
/** The governance jobs that hold REAL; the fixture drops them and appends one grouped job in their place. */
const REAL_JOBS = ["taskfile-tree", "taskfile-commands"];
/** A classic job for one capability, the way a capability outside the grouped job is written. */
const classicJob = (m: Member): string =>
  `  ${m.id}:\n    runs-on: ubuntu-latest\n    steps:\n${CHECKOUT}      - uses: ./.github/actions/ci-job\n        with:\n          id: ${m.id}\n` +
  (m.install === "" ? "" : `          install: ${m.install}\n`);

interface Member {
  id: string;
  /** The ci-job `install:` ("" leaves it unset: the default omit-dev). */
  install: string;
  name?: string;
  withId?: string;
  guard?: boolean;
  env?: string;
}

const setupStep = (extra = "", env = ""): string =>
  `      - uses: ./.github/actions/ci-job\n${env}        with:\n          mode: setup\n${extra}`;
const memberStep = (m: Member): string => {
  const name = m.name ?? m.id;
  const guard = m.guard === false ? "" : "        if: ${{ !cancelled() }}\n";
  const install = m.install === "" ? "" : `          install: ${m.install}\n`;
  return `      - name: ${name}\n        id: ${name}\n${guard}${m.env ?? ""}        uses: ./.github/actions/ci-job\n        with:\n          mode: run\n          id: ${m.withId ?? name}\n${install}`;
};

interface Shape {
  members?: Member[];
  jobEnv?: string;
  checkout?: string;
  setup?: string;
  setupEnv?: string;
  cancel?: string;
  /** Replaces the whole `steps:` block (checkout, setup, members, cancel) when given. */
  steps?: string;
}
const group = (o: Shape = {}): string =>
  `  grouped-gate:\n    runs-on: ubuntu-latest\n${o.jobEnv ?? ""}    steps:\n` +
  (o.steps ??
    (o.checkout ?? CHECKOUT) +
      (o.setup ?? setupStep("", o.setupEnv)) +
      (o.members ?? REAL).map(memberStep).join("") +
      (o.cancel ?? CANCEL));

/** Drops the job blocks of `keys` from the workflow text and appends `jobs` (text surgery keeps the comments). */
function fixtureWith(jobs: string, drop: string[] = REAL_JOBS): string {
  const root = makeFixture();
  const file = path.join(root, GOVERNANCE);
  let text = fs.readFileSync(file, "utf8");
  for (const key of drop) {
    const re = new RegExp(`^  ${key}:\\n(?:(?: {4}.*)?\\n)*`, "m");
    assert.ok(re.test(text), `precondition: job ${key} present`);
    text = text.replace(re, "");
  }
  fs.writeFileSync(file, `${text.trimEnd()}\n\n${jobs}`);
  return root;
}
const run = (jobs: string, drop?: string[]) => {
  const r = runCheck(fixtureWith(jobs, drop));
  return { ...r, out: `${r.stdout}${r.stderr}` };
};
const rejected = (jobs: string, re: RegExp, drop?: string[]): void => {
  const r = run(jobs, drop);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, re, r.out);
};

describe("grouped job: accepted shape (R33)", () => {
  it("passes with installs ascending none, omit-dev, ci", () => {
    const r = run(group());
    assert.equal(r.status, 0, r.out);
    assert.match(r.stdout, /OK:/);
  });
  it("passes for a single member at each install level", () => {
    for (const m of [NONE, OMIT, CI]) {
      const others = REAL.filter((x) => x.id !== m.id)
        .map(classicJob)
        .join("");
      const r = run(group({ members: [m] }) + others);
      assert.equal(r.status, 0, `${m.id}: ${r.out}`);
    }
  });
  it("backward compatibility: a classic single-capability job (mode full) still passes", () => {
    const r = runCheck(makeFixture());
    assert.equal(r.status, 0, r.stderr);
  });
});

describe("grouped job: traceability (R7, R27a)", () => {
  it("rejects a member step whose name is not a capability id, naming the step and the job", () => {
    rejected(
      group({ members: [{ ...NONE, name: "mystery", withId: "mystery" }, OMIT, CI] }),
      /untraceable step 'mystery' of job 'grouped-gate' in _ci-governance\.yml.*\(R7\)/,
    );
  });
  it("rejects a member whose with.id differs from its step name (R27a per step)", () => {
    rejected(
      group({ members: [{ ...NONE, withId: "check-rules-size" }, OMIT, CI] }),
      /job 'grouped-gate' step 'check-setup-file-size' passes ci-job id 'check-rules-size' but its step name names capability 'check-setup-file-size' \(R27a\)/,
    );
  });
});

describe("grouped job: one setup for every member (R33 a)", () => {
  const cases: [string, string, RegExp][] = [
    [
      "node major",
      "          node: 22\n",
      /setup step passes node '22' but member step 'check-setup-file-size' requires '24' \(R33 a\)/,
    ],
    [
      "yq",
      '          yq: "4.44.3"\n',
      /setup step passes yq '4.44.3' but member step 'check-setup-file-size' requires '' \(R33 a\)/,
    ],
    [
      "python",
      '          python: "3.12"\n',
      /setup step passes python '3\.12' but member step 'check-setup-file-size' requires '' \(R33 a\)/,
    ],
    [
      "apt",
      "          apt: jq\n",
      /setup step passes apt 'jq' but member step 'check-setup-file-size' requires '' \(R33 a\)/,
    ],
  ];
  for (const [what, extra, re] of cases)
    it(`rejects a setup step whose ${what} the members do not all need`, () => {
      rejected(group({ setup: setupStep(extra) }), re);
    });
});

describe("grouped job: environment is step-scoped (R33 c)", () => {
  const env = "    env:\n      FOO: bar\n";
  const stepEnv = "        env:\n          FOO: bar\n";
  it("rejects job-level env", () => {
    rejected(
      group({ jobEnv: env }),
      /job 'grouped-gate' in _ci-governance\.yml.*but the job sets env.*\(R33 c\)/,
    );
  });
  it("rejects env on the setup step", () => {
    rejected(group({ setupEnv: stepEnv }), /but step 'setup' sets env.*\(R33 c\)/);
  });
  it("rejects env on the checkout step", () => {
    rejected(
      group({ checkout: `${CHECKOUT}${stepEnv}` }),
      /but step 'checkout' sets env.*\(R33 c\)/,
    );
  });
  it("rejects env on the cancel-on-failure step", () => {
    rejected(
      group({ cancel: `${CANCEL}${stepEnv}` }),
      /but step 'cancel-on-failure' sets env.*\(R33 c\)/,
    );
  });
});

describe("grouped job: installs ascend, at most one cache (R33 b, d)", () => {
  it("rejects a descending install, naming the member step", () => {
    rejected(
      group({ members: [OMIT, NONE, CI] }),
      /member step 'check-setup-file-size' passes install 'none' after a higher level.*\(R33 d\)/,
    );
  });
  it("rejects install: install in a group (not one of none, omit-dev, ci: by design)", () => {
    rejected(
      group({ members: [NONE, { id: "lint-specs-selftest", install: "install" }] }),
      /member step 'lint-specs-selftest' passes install 'install', not one of none, omit-dev, ci \(R33 d\)/,
    );
  });
  it("rejects two members that declare a cache", () => {
    const cached = [
      { id: "component-drift", install: "" },
      { id: "component-drift-selftest", install: "" },
    ];
    const root = makeFixture();
    const file = path.join(root, ".github/workflows/_ci-extensions.yml");
    let text = fs.readFileSync(file, "utf8");
    for (const m of cached)
      text = text.replace(new RegExp(`^  ${m.id}:\\n(?:(?: {4}.*)?\\n)*`, "m"), "");
    const steps = cached
      .map((m) => memberStep(m).replace(/(id: \S+\n)$/, "$1          cache: true\n"))
      .join("");
    fs.writeFileSync(
      file,
      `${text.trimEnd()}\n\n  grouped-cache:\n    runs-on: ubuntu-latest\n    steps:\n${CHECKOUT}${setupStep()}${steps}${CANCEL}`,
    );
    const r = runCheck(root);
    assert.equal(r.status, 1, r.stderr);
    assert.match(
      r.stderr,
      /job 'grouped-cache' .* 2 members declare a cache; at most one may \(R33 b\)/,
    );
  });
});

describe("grouped job: shape (R33, spec 0283 R5)", () => {
  it("rejects a member without if: ${{ !cancelled() }}, naming the step", () => {
    rejected(
      group({ members: [{ ...NONE, guard: false }, OMIT, CI] }),
      /member step 'check-setup-file-size' without if: \$\{\{ !cancelled\(\) \}\} \(R33\)/,
    );
  });
  it("rejects a grouped job without the final cancel-on-failure step", () => {
    rejected(
      group({ cancel: "" }),
      /job 'grouped-gate' .* is a grouped job but does not end with cancel-on-failure \(R33\)/,
    );
  });
  it("rejects a mode: run step in a job that has no setup step", () => {
    const steps = CHECKOUT + memberStep(NONE) + CANCEL;
    rejected(
      group({ steps }),
      /job 'grouped-gate' in _ci-governance\.yml .* runs ci-job mode 'run' outside a grouped job \(R33\)/,
    );
  });
  it("rejects a mode: setup step that does not follow the checkout", () => {
    const steps = CHECKOUT + memberStep(NONE) + setupStep() + CANCEL;
    rejected(
      group({ steps }),
      /grouped job but has its mode: setup step somewhere other than after the checkout \(R33\)/,
    );
  });
});

describe("push checker reads a grouped job (spec 0049 R33)", () => {
  const job = (text: string): Record<string, unknown> =>
    (load(text) as { jobs: Record<string, Record<string, unknown>> }).jobs["g"] as Record<
      string,
      unknown
    >;
  const body = `jobs:\n  g:\n    runs-on: x\n    steps:\n${CHECKOUT}${setupStep()}${REAL.map(memberStep).join("")}${CANCEL}`;

  it("yields one member per named mode: run step, in order", () => {
    assert.deepEqual(
      groupMembers(job(body)),
      REAL.map((m) => m.id),
    );
  });
  it("returns null for a classic single-capability job", () => {
    const single = `jobs:\n  g:\n    runs-on: x\n    steps:\n${CHECKOUT}      - uses: ./.github/actions/ci-job\n        with:\n          id: alpha\n`;
    assert.equal(groupMembers(job(single)), null);
  });

  // jobsOf is private: its per-member entries show through the exemption lookup of checkJobConditions.
  const REF = (id: string): string =>
    `  - id: ${id}\n    name: "${id}"\n    trigger:\n      - on: push\n        branches: [main]\n    portability: portable\n    requires:\n      runtime: node@24\n    command:\n      - task ci:${id}\n`;
  const inputs = (exemptions: string): PushInputs => ({
    reference: `capabilities:\n${REF("alpha")}${REF("beta")}`,
    workflows: {
      ".github/workflows/build.yml": `name: b\non:\n  push:\n    branches: [main]\njobs:\n  g:\n    if: github.event_name == 'pull_request'\n    runs-on: x\n    steps:\n${CHECKOUT}${setupStep()}${memberStep({ id: "alpha", install: "none" })}${memberStep({ id: "beta", install: "none" })}${CANCEL}`,
    },
    gitlab: "",
    exemptions,
    tree: undefined as never,
    parseYaml: (t: string) => load(t),
  });
  it("a skipped grouped job is exempt only through a member capability id", () => {
    const flagged = checkJobConditions(inputs("")).map(show).join("\n");
    assert.match(flagged, /job 'g'.*does not run on a push to main/);
    const exempt = checkJobConditions(inputs("no-push\tbeta\tPull-request-only member.\n"));
    assert.deepEqual(exempt.map(show), []);
  });
});
