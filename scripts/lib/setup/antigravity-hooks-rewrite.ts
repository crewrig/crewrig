// antigravity-hooks-rewrite.ts — the per-run rewrites of an installed Antigravity CLI hook registration (spec 0256
// requirement 29, spec 0243 R23): the worktree git guard and the transcript command of the hooks file are brought to
// the direct form before the question, and the unused copy is reported. Split from antigravity-hooks.ts to keep that
// module under the setup line limit; the messages are the shell's, byte for byte.

import fs from "node:fs";
import path from "node:path";

import { rewriteAntigravityGuardFile } from "../hook-antigravity-write.ts";
import { rewriteAntigravityTranscriptFile } from "../hook-antigravity-transcript.ts";
import { requireNodeFloor, type AgyCtx, type AgyPaths } from "./antigravity-hooks.ts";
import type { Spawner } from "./context.ts";
import { skipLinkedConfig } from "./home-link-guard.ts";
import { reportStaleEntries } from "./hooks-rewrite.ts";

/** Per-run guard and transcript rewrites plus the unused-copy notice; none fails the run. */
export function rewriteInstalledAntigravityHooks(
  ctx: AgyCtx,
  spawn: Spawner,
  paths: AgyPaths,
): void {
  const { hooksJson } = paths;
  const text = fs.existsSync(hooksJson) ? fs.readFileSync(hooksJson, "utf8") : "";
  const mentions = (needle: string): boolean => text.includes(needle);
  // Not rewritten under a link (home-link-guard.ts, issue #2347): both rewrites are skipped, the file named once.
  const linked =
    (mentions("worktree-git-guard") || mentions("mempalace-transcript")) &&
    skipLinkedConfig(ctx, hooksJson);
  if (!linked && mentions("worktree-git-guard")) {
    if (requireNodeFloor(ctx, spawn, "this step")) {
      rewriteAntigravityGuardFile(hooksJson, { platform: ctx.platform }, ctx.io.out, ctx.io.err);
    } else {
      ctx.io.err("  Installed worktree git guard command left as it is.");
      reportStaleEntries(ctx, hooksJson, "worktree-git-guard", "Worktree git guard");
    }
  }
  if (!linked && mentions("mempalace-transcript")) {
    if (requireNodeFloor(ctx, spawn, "this step")) {
      const io = { log: ctx.io.out, warn: ctx.io.err };
      rewriteAntigravityTranscriptFile(
        hooksJson,
        { repo: ctx.repoDir, platform: ctx.platform },
        io,
      );
    } else {
      ctx.io.err("  Installed session-recording commands left as they are.");
      reportStaleEntries(ctx, hooksJson, "mempalace-transcript", "Session recording");
    }
  }
  const copy = path.join(paths.agyHome, "hooks", "mempalace-transcript.sh");
  if (fs.existsSync(copy) && fs.statSync(copy).isFile()) {
    ctx.io.out(`  No longer used (left on disk): ${copy} — session recording now runs the`);
    ctx.io.out("  hook from this checkout.");
  }
}
