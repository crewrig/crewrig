// model-resolve-golden-regen.ts — the regeneration driver of the resolve goldens (spec 0262 R17).
// It reconciles the stores of the model-resolve and component-resolve conformance suites against
// the TypeScript twins, prunes the keys no suite reads, and prints the files it changed.
//
// Linux with mikefarah yq on PATH (the organisation suite loads its merged documents with it);
// anywhere else it exits 2 with the container recipe below. The run:
//   1. every suite once in reconcile mode (MODEL_RESOLVE_GOLDEN_REGEN=1). The refusals and writes it
//      made are read from its ledger (golden-reconcile.ts), never from the exit statuses;
//   2. any refusal: print the refusals and the files already written, prune nothing, exit 1;
//   3. any write: every suite once more in replay mode. Only this rerun's exit statuses and reads
//      decide pruning; a failing suite prunes nothing and exits 1;
//   4. no write: the reconcile run compared the stored values exactly as replay does, so its exit
//      statuses and reads decide pruning.
// Pruning drops, from each store the deciding run read, the keys that run neither read nor kept (a
// test its platform skips keeps its entry). ladders.json.golden is written from the twin's tables.
//
// Container recipe (the copy is a git repository, so the changed files show). The snapshot is staged
// before the run, so the check is the worktree against the index: `git diff`, not `git status`, which
// would list every staged fixture:
//   docker run --rm -v "$PWD":/src:ro h1337-golden:1 bash -c 'cp -a /src /w && cd /w && rm -f .git \
//     && git init -q && git add -A && MODEL_RESOLVE_GOLDEN_REGEN=1 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//     scripts/tests/lib/model-resolve-golden-regen.ts scripts/tests/fixtures/model-resolve-oracle; \
//     echo exit=$?; git diff --stat -- scripts/tests/fixtures'
// Its exit status is 0, it prints `changed files: none`, and the diff is empty when `main` already
// matches the twins.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  INTELLIGENCE_RUNGS,
  ITEM_VOCAB_ORDER,
  REASONING_RUNGS,
} from "../../lib/model-resolve/ladders.ts";
import { DIR as COMPONENT_DIR } from "./component-resolve-golden.ts";
import { type Entry, readLedger } from "./golden-reconcile.ts";
import { GOLDEN_DIR } from "./model-resolve-golden.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const TESTS = path.join(REPO, "scripts", "tests");
const STORES = [GOLDEN_DIR, COMPONENT_DIR];
const LADDERS = path.join(GOLDEN_DIR, "ladders.json.golden");
const RECIPE =
  'docker run --rm -v "$PWD":/src:ro h1337-golden:1 bash -c \'cp -a /src /w && cd /w && rm -f .git && ' +
  "git init -q && git add -A && MODEL_RESOLVE_GOLDEN_REGEN=1 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON " +
  "scripts/tests/lib/model-resolve-golden-regen.ts scripts/tests/fixtures/model-resolve-oracle; " +
  "echo exit=$?; git diff --stat -- scripts/tests/fixtures'";

/** The nine suites, in chains: a chain runs one after another because its suites share a store. */
const CHAINS: readonly (readonly string[])[] = [
  ["build-components-conformance"],
  ["build-components-conformance-org"],
  ["build-components-conformance-root"],
  ["build-components-conformance-mutation"],
  ["build-components-conformance-render"],
  ["component-twins-conformance", "component-twins-conformance-migrate"],
  ["component-resolve"],
  ["extension-conformance"],
  // test-select: loads scripts/tests/build-components-conformance*.test.ts, scripts/tests/component-twins-conformance*.test.ts, scripts/tests/component-resolve.test.ts, scripts/tests/extension-conformance.test.ts
].map((chain) => chain.map((name) => path.join(TESTS, `${name}.test.ts`)));

interface Run {
  readonly file: string;
  readonly status: number | null;
  readonly output: string;
}

function runSuite(file: string, env: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((resolve) => {
    const args = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--test", file];
    const child = spawn(process.execPath, args, {
      cwd: REPO,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (d: Buffer) => (output += String(d)));
    child.stderr.on("data", (d: Buffer) => (output += String(d)));
    child.on("close", (status) => resolve({ file, status, output }));
  });
}

/** Every suite once, the chains side by side. */
async function runAll(env: NodeJS.ProcessEnv): Promise<Run[]> {
  const chains = await Promise.all(
    CHAINS.map(async (chain) => {
      const done: Run[] = [];
      for (const file of chain) done.push(await runSuite(file, env));
      return done;
    }),
  );
  return chains.flat();
}

const rel = (file: string): string => path.relative(REPO, file);

/** Every store file (and the ladders golden) by absolute path, as its text. */
function snapshot(): Map<string, string> {
  const files = new Map<string, string>();
  for (const dir of STORES)
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".json.golden")))
      files.set(path.join(dir, name), fs.readFileSync(path.join(dir, name), "utf8"));
  return files;
}

function report(before: ReadonlyMap<string, string>): void {
  const changed = [...snapshot()]
    .filter(([file, text]) => before.get(file) !== text)
    .map(([file]) => `  ${rel(file)}`);
  console.log(
    changed.length === 0 ? "changed files: none" : `changed files:\n${changed.join("\n")}`,
  );
}

/** `ladders.json.golden`: the three tables of the twin, as arrays. */
const laddersText = (): string =>
  `${JSON.stringify(
    {
      INTELLIGENCE_RUNGS: [...INTELLIGENCE_RUNGS],
      REASONING_RUNGS: [...REASONING_RUNGS],
      ITEM_VOCAB_ORDER: [...ITEM_VOCAB_ORDER],
    },
    null,
    2,
  )}\n`;

/** Drop from each store the deciding run read, the keys it neither read nor kept. */
function prune(entries: readonly Entry[]): void {
  const reached = new Map<string, Set<string>>();
  for (const e of entries) {
    if (e[0] !== "READ" && e[0] !== "KEEP") continue;
    const keys = reached.get(e[1]) ?? new Set<string>();
    keys.add(e[2]);
    reached.set(e[1], keys);
  }
  for (const [file, text] of snapshot()) {
    if (file === LADDERS) continue;
    const keys = reached.get(file);
    if (keys === undefined) {
      console.log(`NOTICE ${rel(file)}: no suite read it in the deciding run; left as it is`);
      continue;
    }
    const store = JSON.parse(text) as Record<string, unknown>;
    const stale = Object.keys(store).filter((k) => !keys.has(k));
    if (stale.length === 0) continue;
    for (const k of stale) delete store[k];
    fs.writeFileSync(file, `${JSON.stringify(store, null, 1)}\n`);
    console.log(`pruned ${stale.length} unread key(s) from ${rel(file)}: ${stale.slice(0, 5)}`);
  }
}

function replayEnv(ledger: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GOLDEN_RECONCILE_LEDGER: ledger };
  delete env["MODEL_RESOLVE_GOLDEN_REGEN"];
  return env;
}

function usage(message: string): number {
  process.stderr.write(`Error: ${message}\n`);
  return 2;
}

async function main(): Promise<number> {
  if (process.platform !== "linux")
    return usage(`run it in the Linux golden container, never on a host. Recipe:\n${RECIPE}`);
  const yq = spawnSync("yq", ["--version"], { encoding: "utf8" });
  if (!String(yq.stdout).includes("mikefarah"))
    return usage(`mikefarah yq must be on PATH. Recipe:\n${RECIPE}`);
  const arg = process.argv[2];
  if (arg !== undefined && path.resolve(REPO, arg) !== GOLDEN_DIR)
    return usage(`pass ${rel(GOLDEN_DIR)} or nothing: the stores have fixed locations`);

  const before = snapshot();
  fs.writeFileSync(LADDERS, laddersText());
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "golden-regen-"));
  try {
    const reconcileLedger = path.join(scratch, "reconcile");
    const replayLedger = path.join(scratch, "replay");
    const reconcileEnv = {
      ...process.env,
      MODEL_RESOLVE_GOLDEN_REGEN: "1",
      GOLDEN_RECONCILE_LEDGER: reconcileLedger,
    };
    const reconciled = await runAll(reconcileEnv);
    const entries = readLedger(reconcileLedger);
    const refused = entries.flatMap((e) => (e[0] === "REFUSE" ? [e] : []));
    if (refused.length > 0) {
      for (const [, file, label, reason] of refused)
        console.log(`REFUSED ${rel(file)}: ${label}: ${reason}`);
      const written = [...new Set(entries.flatMap((e) => (e[0] === "WRITE" ? [rel(e[1])] : [])))];
      console.log(
        `WRITTEN before the refusal, not replay-checked: ${written.join(", ") || "none"}`,
      );
      report(before);
      return 1;
    }
    let runs = reconciled;
    let decider: readonly Entry[] = entries;
    if (entries.some((e) => e[0] === "WRITE")) {
      runs = await runAll(replayEnv(replayLedger));
      decider = readLedger(replayLedger);
    }
    const failed = runs.filter((r) => r.status !== 0);
    for (const r of failed)
      console.log(
        `FAILED ${rel(r.file)} (exit ${r.status}):\n${r.output.split("\n").slice(-30).join("\n")}`,
      );
    if (failed.length > 0) {
      report(before);
      return 1;
    }
    prune(decider);
    report(before);
    return 0;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main)
  void main().then((code) => {
    process.exitCode = code;
  });
