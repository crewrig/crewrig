// fetch.ts — re-fetches the GitHub inputs of the replay into the cache directory (REPLAY_CACHE, default
// $TMPDIR/crewrig-2466-replay) with the authenticated `gh` CLI, and rebuilds the committed derived data in data/.
//   failures  every cancelled or failed Build & Validate run since --since (default 2026-11-13): jobs per run
//             (cache: jobs/<run>.json), then data/failure-rows.json (failed jobs and their failed steps) and
//             data/run-pr-all.txt (run id -> pull request number, from the head branch, else the head commit), and the
//             files of each such pull request (cache: prfiles/<n>.txt) for the ones not squash-merged in the window.
//   steps     the 10 latest green merge_group runs: jobs with step timings (cache: steps/<run>.json), for checks-cost.ts.
// A cancelled run is fetched too: cancel-on-failure turns a failing run into "cancelled", so `--status failure` alone
// misses most failures.
// Usage (repository root): node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/test-selection/2466-plan/replay/fetch.ts \
//   failures|steps [--since 2026-11-13] [--repo crewrig/crewrig]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { CACHE, DATA, opt } from "./lib.ts";

const REPO_SLUG = opt("--repo", "crewrig/crewrig");
const gh = (args: string[]): string =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 28 });
interface Run {
  databaseId: number;
  attempt: number;
  event: string;
  headBranch: string;
  headSha: string;
  createdAt: string;
}
interface ApiStep {
  name: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
}
interface ApiJob {
  name: string;
  conclusion: string | null;
  started_at: string;
  completed_at: string | null;
  steps: ApiStep[];
}

const runs = (extra: string[]): Run[] =>
  JSON.parse(
    gh([
      "run",
      "list",
      "--repo",
      REPO_SLUG,
      "--workflow",
      "Build & Validate",
      "--limit",
      "1000",
      "--json",
      "databaseId,attempt,event,headBranch,headSha,createdAt",
      ...extra,
    ]),
  ) as Run[];
function jobs(dir: string, r: Run): ApiJob[] | null {
  const file = path.join(dir, `${r.databaseId}.json`);
  if (!fs.existsSync(file)) {
    const body = gh([
      "api",
      `repos/${REPO_SLUG}/actions/runs/${r.databaseId}/attempts/${r.attempt}/jobs?per_page=100`,
      "--jq",
      ".jobs",
    ]);
    fs.writeFileSync(file, body);
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  return Array.isArray(parsed) ? (parsed as ApiJob[]) : null; // an HTTP 500 body is an object: skipped
}

function failures(): void {
  const since = opt("--since", "2026-11-13");
  const dir = path.join(CACHE, "jobs");
  fs.mkdirSync(dir, { recursive: true });
  const all = [
    ...runs(["--status", "cancelled", "--created", `>=${since}`]),
    ...runs(["--status", "failure", "--created", `>=${since}`]),
  ].filter((r) => r.event !== "workflow_dispatch");
  const rows: {
    run: number;
    event: string;
    branch: string;
    job: string;
    conclusion: string | null;
    steps: string[];
    at: string;
  }[] = [];
  const prOf = new Map<string, string>();
  const lines: string[] = [];
  for (const r of all) {
    const js = jobs(dir, r);
    if (js === null) continue;
    const failed = js.filter((j) => j.conclusion === "failure");
    for (const j of failed)
      rows.push({
        run: r.databaseId,
        event: r.event,
        branch: r.headBranch,
        job: j.name,
        conclusion: j.conclusion,
        steps: j.steps.filter((s) => s.conclusion === "failure").map((s) => s.name),
        at: r.createdAt,
      });
    if (failed.length === 0 || r.event !== "pull_request") continue;
    if (!prOf.has(r.headBranch)) {
      const byBranch = JSON.parse(
        gh([
          "pr",
          "list",
          "--repo",
          REPO_SLUG,
          "--head",
          r.headBranch,
          "--state",
          "all",
          "--json",
          "number",
        ]),
      ) as { number: number }[];
      const bySha =
        byBranch.length > 0
          ? byBranch
          : (JSON.parse(gh(["api", `repos/${REPO_SLUG}/commits/${r.headSha}/pulls`])) as {
              number: number;
            }[]);
      prOf.set(r.headBranch, String(bySha[0]?.number ?? ""));
    }
    const pr = prOf.get(r.headBranch) ?? "";
    if (pr !== "") lines.push(`${r.databaseId} ${pr}`);
  }
  fs.writeFileSync(
    path.join(DATA, "failure-rows.json"),
    JSON.stringify(rows).replace(/\},\{/g, "},\n{") + "\n",
  );
  fs.writeFileSync(path.join(DATA, "run-pr-all.txt"), [...new Set(lines)].join("\n") + "\n");
  console.log(
    `runs ${all.length}, failed jobs ${rows.length}, pull-request runs mapped ${lines.length}`,
  );
}

function steps(): void {
  const dir = path.join(CACHE, "steps");
  fs.mkdirSync(dir, { recursive: true });
  const green = runs(["--event", "merge_group", "--status", "success"]).slice(0, 10);
  for (const r of green) jobs(dir, r);
  console.log(`merge_group runs ${green.length} in ${dir}`);
}

const cmd = process.argv[2];
if (cmd === "failures") failures();
else if (cmd === "steps") steps();
else {
  console.error("usage: fetch.ts failures|steps [--since YYYY-MM-DD] [--repo owner/name]");
  process.exit(2);
}
