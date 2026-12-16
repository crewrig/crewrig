// grouped-steps.ts — the member capabilities of a grouped GitHub job (spec 0049 R33, spec 0283 R5), read
// from a parsed workflow job. A member is the `name:` of a `mode: run` ci-job step; the job is grouped
// when it holds a `mode: setup` ci-job step. The push checker evaluates a grouped job once per member.

const CI_JOB_USES = /\/actions\/ci-job$/;

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

/** The member names of a grouped job (in step order), or null when the job is not grouped. */
export function groupMembers(job: Record<string, unknown>): string[] | null {
  const steps = Array.isArray(job["steps"]) ? job["steps"] : [];
  const ciSteps = steps
    .map((s) => asRecord(s))
    .filter((r): r is Record<string, unknown> => r !== undefined)
    .filter((r) => typeof r["uses"] === "string" && CI_JOB_USES.test(r["uses"]))
    .map((r) => ({ name: r["name"], mode: asRecord(r["with"])?.["mode"] }));
  if (!ciSteps.some((s) => s.mode === "setup")) return null;
  return ciSteps
    .filter((s) => s.mode === "run" && typeof s.name === "string" && s.name !== "")
    .map((s) => s.name as string);
}
