// matrix.ts — the per-class reference matrix (appendix A1): jobs and p50 runner-minutes, draft / ready, today, at each
// proposal stage and for the hand-set target, for each reference file of data/refs.txt. Runs replay.ts per cell.
// Usage (repository root): node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/test-selection/2466-plan/replay/matrix.ts
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DATA, HERE } from "./lib.ts";

const run = (variant: string, stage: string, file: string): string =>
  execFileSync(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      path.join(HERE, "replay.ts"),
      "--variant",
      variant,
      "--files",
      file,
    ],
    { encoding: "utf8", env: { ...process.env, PROPOSAL_STAGE: stage } },
  );
const cell = (o: string): string => {
  const m = (t: string): string => {
    const x = new RegExp(`^${t}: (\\d+) jobs, ([\\d.]+) runner-min`, "m").exec(o);
    return x === null ? "?" : `${x[1]} (${x[2]})`;
  };
  return `${m("draft")} / ${m("ready")}`;
};
const draftJobs = (o: string): string => {
  const block = o.split(/^ready:/m)[0] ?? "";
  return block
    .split("\n")
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("; ");
};
console.log(
  [
    "class",
    "file",
    "before d/r",
    "S1 d/r",
    "S2 d/r",
    "S3 d/r",
    "S4 d/r",
    "S3 draft jobs",
    "target d/r",
  ].join("\t"),
);
for (const line of fs.readFileSync(path.join(DATA, "refs.txt"), "utf8").trim().split("\n")) {
  const [cls, file] = line.split("\t");
  if (cls === undefined || file === undefined) continue;
  const row = [cls, file, cell(run("before", "3", file))];
  let s3 = "";
  for (const st of ["1", "2", "3", "4"]) {
    const o = run("after", st, file);
    row.push(cell(o));
    if (st === "3") s3 = draftJobs(o);
  }
  row.push(s3, cell(run("target", "3", file)));
  console.log(row.join("\t"));
}
