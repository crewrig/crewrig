// ci-paths-gate.ts — runtime path gate replacing dorny/paths-filter (spec 0283 R6), and the path decision
// of every capability at once (spec 0287 R28).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-paths-gate.ts
//          --capability <id> [--event <name>] [--before <sha>]
//        node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-paths-gate.ts
//          --all --json [--event <name>] [--before <sha>]
//   Defaults: --event $GITHUB_EVENT_NAME, --before $GATE_BEFORE. Reads ci/capabilities/
//   (REPO_DIR overrides the root). The diff is `git diff --name-only HEAD^1 HEAD` for
//   pull_request and `<before> HEAD` for push; any failure fails open.
// Output, --capability: `changed=true|false` appended to $GITHUB_OUTPUT (stdout when unset). The environment
//   variable GATE_FORCE=true forces `changed=true` with a notice and reads no diff (spec 0287 R28: a job that must
//   run whatever its paths say, at tier full, queue, push, or when the selection failed open). Any other value
//   does not force, and --all ignores the variable.
// Output, --all: one JSON document on stdout ({selected, event, failOpen?, decisions}) and
//   `selected=<value>` appended to $GITHUB_OUTPUT when set. `selected` is `all`, or a comma-delimited
//   list framed by one leading and one trailing comma, `,<id>,<id>,` (lib/ci-paths-gate/plan.ts). The
//   commas, not spaces, keep the value intact through every whitespace-trimming hop.
// Exit: --capability: 0, 2 usage, unknown capability or unsupported glob (never silent).
//   --all: always 0; any error, bad input included, selects every capability (fail open in process).
// --all on pull_request adds `shadow: {decisions, files, reasons, gaps, error?}` (spec 0325 R1, R5): the
//   closure decision of every capability, beside `selected`, which is written to $GITHUB_OUTPUT first and is
//   not changed by the shadow. `files` is kept for the selected capabilities only ("all" when every entry),
//   `gaps` is a count per capability (the full listing is gaps.ts gapListing, for the replay script). The
//   shadow runs in a worker thread (lib/test-select/worker.ts) and is cut at TEST_SELECT_TIMEOUT_MS (default
//   10000) with `shadow.error: "timeout"` and no decisions; a builder that throws, or a worker that dies, gives
//   every capability selected with reason `fail-safe` and `shadow.error` (R5). Any other event has no shadow block.
// Any event other than pull_request and push runs the job. Annotation format (countable):
//   ::notice title=ci-paths-gate::<id>: failing open, <reason>

import fs from "node:fs";
import path from "node:path";

import { UnsupportedGlobError } from "./lib/glob-engine.ts";
import { decide } from "./lib/ci-paths-gate/gate.ts";
import { planAll, type Plan } from "./lib/ci-paths-gate/plan.ts";
import { readEffective } from "./lib/ci-paths-gate/reference.ts";
import { shadowBlock, shadowTimeoutMs } from "./lib/ci-paths-gate/shadow.ts";
import { ReferenceReadError, readReference } from "./lib/ci-parity/reference-read.ts";

function usage(msg: string): number {
  process.stderr.write(`ci-paths-gate: ${msg}\n`);
  return 2;
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "--all") return allMain(argv.slice(1));
  const opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i] ?? "";
    const v = argv[i + 1];
    if (!["--capability", "--event", "--before"].includes(k) || v === undefined)
      return usage(`bad argument '${k}'`);
    opt[k] = v;
  }
  const id = opt["--capability"];
  if (id === undefined || id === "") return usage("--capability is required");
  const event = opt["--event"] ?? process.env["GITHUB_EVENT_NAME"] ?? "";
  const before = opt["--before"] ?? process.env["GATE_BEFORE"] ?? "";
  const repo = process.env["REPO_DIR"] || path.resolve(import.meta.dirname, "..");
  let d;
  try {
    const eff = readEffective(readReference(repo).text, id);
    d = await decide(id, event, before, eff.paths, undefined, {
      force: process.env["GATE_FORCE"] === "true",
    });
  } catch (e) {
    if (e instanceof ReferenceReadError) return usage(e.format());
    if (e instanceof UnsupportedGlobError) return usage(e.message);
    return usage((e as Error).message);
  }
  if (d.failOpen !== undefined)
    process.stdout.write(`::notice title=ci-paths-gate::${id}: failing open, ${d.failOpen}\n`);
  if (d.forced === true)
    process.stdout.write(
      `::notice title=ci-paths-gate::${id}: forced by tier or selection fallback\n`,
    );
  const line = `changed=${d.changed}\n`;
  const out = process.env["GITHUB_OUTPUT"];
  if (out) fs.appendFileSync(out, line);
  else process.stdout.write(line);
  return 0;
}

/**
 * The `--all --json` mode (spec 0287 R28). It fails open in process: any error, bad input included,
 * selects every capability, and the script still exits 0. An empty or missing output is read by the
 * predicate of the callee jobs as `all`, which covers a failure outside this script.
 */
async function allMain(argv: string[]): Promise<number> {
  const env = process.env;
  const repo = env["REPO_DIR"] || path.resolve(import.meta.dirname, "..");
  const defaults = { event: env["GITHUB_EVENT_NAME"] ?? "", before: env["GATE_BEFORE"] ?? "" };
  let opt = defaults;
  let plan: Plan;
  try {
    opt = allOptions(argv, defaults);
    plan = await planAll(readReference(repo).text, opt.event, opt.before);
  } catch (e) {
    const reason = (e as Error).message.split("\n")[0] ?? "unknown error";
    plan = { selected: "all", event: defaults.event, failOpen: reason, decisions: {} };
  }
  // `selected` is published before the shadow runs (spec 0325 R5): nothing after this line can change it.
  const out = env["GITHUB_OUTPUT"];
  if (out) {
    try {
      fs.appendFileSync(out, `selected=${plan.selected}\n`);
    } catch (e) {
      process.stderr.write(
        `::warning title=ci-paths-gate::cannot write selected (${(e as Error).message.split("\n")[0]}); consumers read the empty value as all\n`,
      );
    }
  }
  const shadow =
    opt.event === "pull_request"
      ? await shadowBlock({
          repo,
          event: opt.event,
          before: opt.before,
          timeoutMs: shadowTimeoutMs(env),
        })
      : undefined;
  const doc = {
    selected: plan.selected,
    event: plan.event,
    ...(plan.failOpen === undefined ? {} : { failOpen: plan.failOpen }),
    decisions: plan.decisions,
    ...(shadow === undefined ? {} : { shadow }),
  };
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
  if (plan.failOpen !== undefined)
    process.stderr.write(`::notice title=ci-paths-gate::all: failing open, ${plan.failOpen}\n`);
  return 0;
}

/** The `--all` options: `--json` is required, `--event` and `--before` default to the environment. */
function allOptions(
  argv: string[],
  defaults: { event: string; before: string },
): { event: string; before: string } {
  const opt: Record<string, string> = {};
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i] ?? "";
    if (k === "--json") {
      json = true;
      continue;
    }
    const v = argv[++i];
    if (!["--event", "--before"].includes(k) || v === undefined)
      throw new Error(`bad argument '${k}'`);
    opt[k] = v;
  }
  if (!json) throw new Error("--all needs --json");
  return { event: opt["--event"] ?? defaults.event, before: opt["--before"] ?? defaults.before };
}

process.exitCode = await main(process.argv.slice(2));
