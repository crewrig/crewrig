// merge-spec-pr.ts — exclusive merge mechanism for spec-PRs (spec 0262, routing of issue #2462).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/merge-spec-pr.ts [<pr>] [--repo|-R <repo>] [--match-head-commit <sha>] [gh pr merge flags...]
//
// Refuses a spec-PR whose spec file is `status: draft`, and any draft pull request. Then the base
// of the pull request, read once with `gh pr view`, picks the route:
//   - a base listed in ci/queue-protected-bases.txt: enqueues the pull request on the merge queue
//     (GraphQL enqueuePullRequest, bound to --match-head-commit or to the head read from the pull
//     request). Only <pr>, --repo/-R and --match-head-commit are accepted; any other argument is
//     refused, and nothing falls back to `gh pr merge`, --admin or auto-merge.
//   - any other base: `gh pr merge --squash` with every argument passed through.
// Fails closed: when `gh pr view` fails or returns unusable output, nothing is merged or enqueued.
// Exit: 0 enqueued or merged; 1 refused or failed; 127 when gh cannot be spawned; otherwise the
// exit status of `gh pr merge` on the delegate route.

import { runMergeSpecPr } from "./lib/governance/merge-spec-pr.ts";

process.exitCode = runMergeSpecPr(process.argv.slice(2));
