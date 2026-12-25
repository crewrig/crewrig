# Agent Team Protocol — Worker brief template

<!-- crewrig-doc: published=false -->

Reusable brief a coordinator sends to each worker session of a multi-ticket
run (see _Coordinator playbook_ in [`orchestrator.md`](orchestrator.md)). Fill
every placeholder before sending it; a worker never decides a field left open.

```markdown
# Worker brief — <ticket or ticket group>

Implement <issue URL>. The issue body is the contract.

## Sizing (decided by the coordinator, do not re-decide)

- Tier: <trivial | small | standard | large>
- Spec: <none | spec required | amendment of <spec id>>
- Interaction mode: <FULL | INTERMEDIATE | MINIMAL | AUTO>
- Branch: <prefix>/<NNNN>-<slug>

## Scope

- You may edit: <paths>
- Out of bounds: <paths, files, and anything that needs a question first>
- If another file must change for consistency, ask the coordinator first.

## Paid-eval budget

- One measurement per changed skill: <N> in total.
- Read the grading output before any re-run.
- Ask the coordinator before going beyond the budget.

## Hygiene rules

The sections _Waiting rules in a worker brief_ (four rules, including reading
the annotations of a `cancelled` job before any rerun) and _Output hygiene and
stage-scoped sessions in a worker brief_ of
`docs/agent-team-protocol/orchestrator.md` apply in full. The coordinator
pastes their bullets here verbatim; no paraphrase.
A `pr-reviewer` the worker spawns receives none of them in its brief: a seated
brief holds references only, and the skill carries the rules of the pass.

<verbatim bullets of both sections>

## Merge: report merge-ready, never merge

You do not merge and you do not enqueue. When ALL hold, report the PR as
merge-ready and stop:

- the latest review pass has no blocking finding, and every later commit has an
  accepted reading (`docs/retroactive-loop.md` → *Termination*);
- every required check is green (a ghost check counts as resolved);
- the branch is up to date with <target branch>, re-verified in CI.

On a queue-protected base (`ci/queue-protected-bases.txt`, today `main`) the
three conditions become exactly: no blocking finding in the latest review
pass (later commits read, as above), `ci-result` green on the ready head, and the queue run green
(forge-enforced). You report "enqueue-ready" with the head SHA instead of "merge-ready"
(`docs/merge-queue.md`). Any other base keeps "merge-ready".

If CI is still pending when your longest foreground wait ends, report "merge-ready
pending CI" with the head SHA; the coordinator takes the wait and the merge.

The coordinator, the session that holds the owner's authorisation, asks the owner for permission, then executes the merge or the enqueue. After
the merge, follow `docs/post-merge-flow.md` and close the issue only if the
coordinator asks you to.

## Final report: evidence list

- PR number and merge SHA.
- Links to each review verdict.
- Tests shown failing before and passing after: command and one-line result.
- Version bumps.
- Paid measurements: count, status, cost.
- Frictions met.
- A PR that cannot become merge-ready (red CI you cannot fix, review cap hit)
  is a failed task: report it with the blocker.
```
