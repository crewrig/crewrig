// integration-inertness.ts — the inertness check of spec 0288 R39: an integration of
// `release/1822-distribution` into `main` SHALL NOT add or change anything a fork-mode
// adopter runs.
//
// Model. The integration is a merge commit `M` on `main` (the PR merge ref before the
// merge, the landed merge commit after it). The changes are `M^1..M`. A changed path is a
// FINDING when it reaches a fork mode adopter by one of three surfaces:
//  - workflow:       a `.github/workflows/*` file that is not provably inert: only
//                    `workflow_dispatch` and a push/PR trigger whose filter excludes `main`
//                    (a tags-only push included) are inert; any other event counts;
//  - sync:           any file, except documentation, specs and test suites, that
//                    `sync-from-upstream` copies into a fork (governed per
//                    `.crewrig/core-paths.txt`, any policy but `excluded`); a workflow is
//                    judged by its triggers instead;
//  - adoption-guide: an executable-class file named by `docs/adoption-guide.md`.
// Deletions count as changes. "Executable" is a path-class approximation, deliberately
// conservative: no per-file reachability analysis (spec 0288 R39 leaves the mechanism
// to the plan). Documentation, specs and test suites are inert.
//
// Acceptance (R39: "the owner accepts it in a comment on #1822"): a finding is accepted
// when `.crewrig/inertness-accepted.txt` at the head carries a line
// `<path><TAB><blob-sha|deleted><TAB><#1822 comment URL>` matching the head content, so
// any later edit of the accepted file re-opens the finding.
//
// Usage: evaluateInertness({ repoDir, base, head }); renderReport(result, label, sections?).
// The CI cost section (inertness-ci-cost.ts) is one of the optional `sections`.
// Exit codes: not applicable (library); scripts/check-integration-inertness.ts maps them.
// Finding-line format: `  FINDING <path> [<surface>[,<surface>]] — <reason>`.

import { load } from "js-yaml";
import { isGoverned, parseManifest } from "./core-paths-manifest.ts";
import { runGit } from "./git-run.ts";

export const ACCEPTED_FILE = ".crewrig/inertness-accepted.txt";
export const MANIFEST_FILE = ".crewrig/core-paths.txt";
export const ADOPTION_GUIDE = "docs/adoption-guide.md";
const ACCEPT_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/1822#issuecomment-\d+$/;

export type Surface = "workflow" | "sync" | "adoption-guide";

export interface Finding {
  path: string;
  status: string;
  surfaces: Surface[];
  reason: string;
  blob: string;
}

export interface InertnessResult {
  changed: number;
  findings: Finding[];
  accepted: Finding[];
  problems: string[];
}

/** Path classes a fork executes (commands, hooks, setup steps, workflows). */
export function isExecutableClass(p: string): boolean {
  if (p.startsWith("scripts/tests/")) return false;
  if (p.startsWith(".github/workflows/") || p.startsWith(".github/actions/")) return true;
  if (p.startsWith("scripts/") || p.startsWith("hooks/") || p.startsWith("taskfiles/")) {
    return !p.endsWith(".md");
  }
  if (/^Taskfile\.ya?ml$/.test(p) || p === "package.json" || p === "package-lock.json") return true;
  if (
    /^(\.githooks|\.gitlab-ci\.yml|docker|extensions|extension-skeleton|config\/launchd)(\/|$)/.test(
      p,
    )
  ) {
    return true;
  }
  return p.endsWith(".sh");
}

/** Paths a fork never executes: documentation, specs and test suites. */
export function isInertPath(p: string): boolean {
  return (
    p.endsWith(".md") ||
    p.startsWith("docs/") ||
    p.startsWith("specs/") ||
    p.startsWith("scripts/tests/")
  );
}

const MAIN_TRIGGERS = ["push", "pull_request", "pull_request_target"];

function filterAdmitsMain(cfg: unknown): boolean {
  if (cfg === null || typeof cfg !== "object") return true;
  const o = cfg as Record<string, unknown>;
  const has = (k: string): string[] | undefined =>
    Array.isArray(o[k]) ? (o[k] as string[]) : undefined;
  const branches = has("branches");
  const ignore = has("branches-ignore");
  const tags = has("tags");
  if (branches !== undefined) return branches.some((b) => b === "main" || b.includes("*"));
  if (ignore !== undefined) return !ignore.includes("main");
  // A tags-only filter never fires on a branch push (R26: tag-push + guards).
  if (tags !== undefined) return false;
  return true;
}

/** Why a workflow may run for a fork on `main`, or null when it provably cannot. */
export function workflowMainReach(text: string): string | null {
  let doc: unknown;
  try {
    doc = load(text);
  } catch {
    return "unparseable workflow, treated as reachable";
  }
  if (doc === null || typeof doc !== "object") return "no workflow document, treated as reachable";
  const d = doc as Record<string, unknown>;
  // js-yaml 4 keeps the bare key `on` a string; YAML 1.1 parsers would read it as `true`.
  const on = d.on ?? d["true"];
  if (on === undefined) return "no trigger found, treated as reachable";
  const names: Record<string, unknown> =
    typeof on === "string"
      ? { [on]: null }
      : Array.isArray(on)
        ? Object.fromEntries((on as string[]).map((n) => [n, null]))
        : (on as Record<string, unknown>);
  for (const [name, cfg] of Object.entries(names)) {
    // Allow-list: only a manual dispatch and a branch-filtered push/PR trigger are inert.
    // Any other event (issue_comment, release, schedule, workflow_call, ...) runs from the
    // default branch of a fork that synced the file.
    if (name === "workflow_dispatch") continue;
    if (MAIN_TRIGGERS.includes(name)) {
      if (filterAdmitsMain(cfg)) return `triggers on ${name}`;
      continue;
    }
    return `triggers on ${name}`;
  }
  return null;
}

/** Repository paths named in the adoption guide's code spans and blocks. */
export function adoptionGuideTokens(text: string): string[] {
  const out = new Set<string>();
  const code = text.match(/`[^`\n]+`|```[\s\S]*?```/g) ?? [];
  for (const chunk of code) {
    for (const tok of chunk.match(/[\w.\-/]+\/[\w.\-/]+|Taskfile\.ya?ml|package\.json/g) ?? []) {
      out.add(tok.replace(/\/+$/, ""));
    }
  }
  return [...out];
}

function git(repoDir: string, args: string[]): { ok: boolean; out: string } {
  const r = runGit(args, { cwd: repoDir });
  return { ok: r.status === 0, out: r.stdout.toString("utf8") };
}

function blobAt(repoDir: string, rev: string, p: string): string {
  const r = git(repoDir, ["rev-parse", `${rev}:${p}`]);
  return r.ok ? r.out.trim() : "deleted";
}

/** Parse the acceptance file; malformed lines are reported as problems. */
export function parseAccepted(text: string, problems: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const [p, blob, url] = line.split("\t");
    if (
      p === undefined ||
      blob === undefined ||
      url === undefined ||
      !ACCEPT_URL.test(url.trim())
    ) {
      problems.push(
        `${ACCEPTED_FILE}: malformed line (need path, blob, #1822 comment URL): ${line}`,
      );
      continue;
    }
    map.set(`${p}\t${blob}`, url.trim());
  }
  return map;
}

export function evaluateInertness(opts: {
  repoDir: string;
  base: string;
  head: string;
}): InertnessResult {
  const { repoDir, base, head } = opts;
  const problems: string[] = [];
  const diff = git(repoDir, ["diff", "--name-status", "--no-renames", "-z", base, head]);
  if (!diff.ok) {
    return {
      changed: 0,
      findings: [],
      accepted: [],
      problems: [`git diff ${base} ${head} failed`],
    };
  }
  const parts = diff.out.split("\0").filter((s) => s !== "");
  const changes: { status: string; path: string }[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    changes.push({ status: (parts[i] as string).charAt(0), path: parts[i + 1] as string });
  }
  const show = (p: string): string => {
    const r = git(repoDir, ["show", `${head}:${p}`]);
    return r.ok ? r.out : "";
  };
  const manifest = parseManifest(show(MANIFEST_FILE));
  if (manifest.length === 0) problems.push(`${MANIFEST_FILE} is missing or empty at the head`);
  const guide = new Set(adoptionGuideTokens(show(ADOPTION_GUIDE)));
  const named = (p: string): boolean => [...guide].some((g) => p === g || p.startsWith(`${g}/`));
  const accepted = parseAccepted(show(ACCEPTED_FILE), problems);

  const findings: Finding[] = [];
  const waived: Finding[] = [];
  for (const c of changes) {
    if (c.path === ACCEPTED_FILE || isInertPath(c.path)) continue;
    const syncs = !c.path.startsWith(".github/workflows/") && isGoverned(manifest, c.path);
    if (!isExecutableClass(c.path) && !syncs) continue;
    const surfaces: Surface[] = [];
    const reasons: string[] = [];
    if (c.path.startsWith(".github/workflows/")) {
      // A deleted workflow no longer runs; only an added or changed one can fire.
      const reach = c.status === "D" ? null : workflowMainReach(show(c.path));
      if (reach !== null) {
        surfaces.push("workflow");
        reasons.push(reach);
      }
    }
    if (syncs) {
      surfaces.push("sync");
      reasons.push("copied into a fork by sync-from-upstream");
    }
    if (named(c.path) && isExecutableClass(c.path)) {
      surfaces.push("adoption-guide");
      reasons.push("named by the adoption guide");
    }
    if (surfaces.length === 0) continue;
    const f: Finding = {
      path: c.path,
      status: c.status,
      surfaces,
      reason: reasons.join("; "),
      blob: blobAt(repoDir, head, c.path),
    };
    (accepted.has(`${f.path}\t${f.blob}`) ? waived : findings).push(f);
  }
  return { changed: changes.length, findings, accepted: waived, problems };
}

/** The Markdown comment posted on epic #1822; `sections` are Markdown blocks before the footer. */
export function renderReport(r: InertnessResult, label: string, sections: string[] = []): string {
  const ok = r.findings.length === 0 && r.problems.length === 0;
  const lines = [`**R39 inertness check — ${ok ? "PASS" : "FINDINGS"}** — ${label}`, ""];
  lines.push(
    `${r.changed} changed path(s) examined; ${r.findings.length} open finding(s), ${r.accepted.length} accepted.`,
  );
  if (ok)
    lines.push("", "The integration adds nothing a fork-mode adopter runs. No further action.");
  for (const f of r.findings) {
    lines.push(`- \`${f.path}\` (${f.status}) [${f.surfaces.join(", ")}] — ${f.reason}`);
  }
  for (const p of r.problems) lines.push(`- problem: ${p}`);
  for (const s of sections) lines.push("", s);
  if (!ok) {
    lines.push(
      "",
      `Fix on the release branch, or accept in a comment here and record it in \`${ACCEPTED_FILE}\` (\`path<TAB>blob<TAB>comment URL\`). No integration is merged or opened meanwhile.`,
    );
  }
  return lines.join("\n");
}
