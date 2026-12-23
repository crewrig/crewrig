// usage.ts — the `usage` family (spec 0319 R2, R3, R5, R8; row usage-reporting). The parent side refuses a `--out` that
// lies beneath the version cache before anything runs (R5), resolves a relative `--out` from the directory the command
// was run in, and starts the worker in that directory: the checkout identity of a declaration and of a record is derived
// from it (R3). The worker side runs ONE module per subcommand as a child Node.js process, from the version root, with
// the standard output and error inherited from the worker, which the parent reads through the writer (R8). Standard input
// is never inherited. `usage inventory` is the TypeScript main of its module, run in the worker itself.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { runChild, type FamilyChild, type WorkerRun } from "./child.ts";
import type { SubcommandSpec } from "./families.ts";
import { isInVersionCache } from "./guard.ts";
import { ABSENT_TABLE_LINE, priceOrgArguments } from "./usage-price-org.ts";
import { escapeLine } from "./writer.ts";

/** The module of each subcommand, relative to scripts/lib, as the task form runs it (scripts/usage-*.ts). */
const MODULE_OF: Readonly<Record<string, string>> = {
  query: "usage-store/query.js",
  price: "usage-price/cli.js",
  task: "usage-store/declaration.js",
  attribute: "usage-store/ledger.js",
  prune: "usage-store/prune.js",
  mirror: "usage-store/mirror.js",
  drain: "usage-store/journal.js",
  dashboard: "usage-dashboard/cli.js",
  backfill: "usage-capture/backfill.js",
};

/** The `--out` of the page: its value resolved from `cwd`, refused when it lies beneath the version cache of `home`. */
export function resolveDashboardOut(
  args: readonly string[],
  cwd: string,
  home: string,
):
  | { readonly ok: true; readonly args: readonly string[] }
  | { readonly ok: false; readonly message: string } {
  const at = args.indexOf("--out");
  if (args[0] !== "page" || at < 0) return { ok: true, args };
  const target = path.resolve(cwd, args[at + 1] ?? "");
  if (isInVersionCache(target, home)) {
    return {
      ok: false,
      message: `crewrig usage dashboard: --out "${escapeLine(target)}" is beneath the version cache, which no command writes; choose another path.`,
    };
  }
  const resolved = [...args];
  resolved[at + 1] = target;
  return { ok: true, args: resolved };
}

/** Parent side: refuse a `--out` beneath the version cache, else run the subcommand in its worker (R3, R4, R5). */
export function runUsageChild(
  sub: SubcommandSpec,
  args: readonly string[],
  child: FamilyChild,
): Promise<0 | 1 | 2> {
  const checked = resolveDashboardOut(args, process.cwd(), homedir());
  if (!checked.ok) {
    child.stderr.write(`${checked.message}\n`);
    return Promise.resolve(1);
  }
  return runChild({
    step: `usage ${sub.name}`,
    argv: ["usage", sub.name, ...checked.args],
    env: child.env,
    stdin: sub.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    cwd: process.cwd(),
  });
}

/** Worker side: run the module of one subcommand and resolve to its code (0, 1 or 2 after the mapping of R4). */
export async function runUsageModule(
  subcommand: string,
  args: readonly string[],
  run: WorkerRun,
): Promise<number> {
  const { env, io, versionRoot } = run;
  if (subcommand === "inventory") {
    const { main } = await import("../../usage-inventory/inventory.ts");
    return main([...args]);
  }
  const script = Object.hasOwn(MODULE_OF, subcommand) ? MODULE_OF[subcommand] : undefined;
  if (script === undefined) {
    io.err("crewrig usage: the subcommand has no module.");
    return 2;
  }
  // The drain runs unbounded unless its budget is set, as the task form does (scripts/usage-drain.ts).
  const moduleEnv =
    subcommand === "drain"
      ? { ...env, CREWRIG_USAGE_DRAIN_BUDGET_MS: env.CREWRIG_USAGE_DRAIN_BUDGET_MS || "0" }
      : env;
  // `usage price` takes its organization table from `--org-dir` (or the run directory), checked before the module runs
  // (spec 0320 R14). The absent line goes to standard error, since standard output carries only JSON lines (spec 0319 R8).
  let moduleArgs: readonly string[] = args;
  if (subcommand === "price") {
    const plan = priceOrgArguments(args, process.cwd());
    if (!plan.ok) {
      for (const line of plan.lines) io.err(line);
      return 1;
    }
    if (plan.absent) io.err(ABSENT_TABLE_LINE);
    moduleArgs = plan.args;
  }
  return runNodeModule(
    `usage ${subcommand}`,
    path.join(versionRoot, "scripts", "lib", script),
    moduleArgs,
    moduleEnv,
    io,
  );
}

/**
 * Run one module file as `node --disable-warning=ExperimentalWarning <file> <args>` with the argument vector and no
 * shell. Its standard output and error are the worker's, so the parent's writer reads them. A code other than 0, 1 or 2,
 * and a signal, end the step as 1 with one line that names the step (R4).
 */
function runNodeModule(
  step: string,
  file: string,
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  io: WorkerRun["io"],
): Promise<number> {
  if (!existsSync(file)) {
    io.err(`crewrig ${step}: the file ${file} is missing, so the step did not start.`);
    return Promise.resolve(1);
  }
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", file, ...argv],
      { shell: false, env, stdio: ["ignore", "inherit", "inherit"] },
    );
    // The parent forwards SIGTERM to this worker; the module is forwarded it too, so a dashboard server stops.
    const forwardTerm = process.platform !== "win32";
    const onTerm = (): void => void child.kill("SIGTERM");
    if (forwardTerm) process.on("SIGTERM", onTerm);
    let settled = false;
    const settle = (code: number): void => {
      if (settled) return;
      settled = true;
      if (forwardTerm) process.off("SIGTERM", onTerm);
      resolve(code);
    };
    child.on("error", (error) => {
      io.err(`crewrig ${step}: the step could not start (${error.message}).`);
      settle(1);
    });
    child.on("close", (code, signal) => {
      if (code === 0 || code === 1 || code === 2) {
        settle(code);
        return;
      }
      const how = code === null ? `signal ${signal ?? "unknown"}` : `code ${code}`;
      io.err(`crewrig ${step}: the step ended with ${how}; reported as 1.`);
      settle(1);
    });
  });
}
