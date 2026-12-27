<!-- Extracted from AGENTS.md. Cross-references to other sections refer to AGENTS.md. -->

# Pull Request Format

<!-- crewrig-doc: published=false -->

Every PR must follow this structure:

## Title

A concise, descriptive title.

## Body

```markdown
<Two sentences maximum explaining the purpose of this PR for a human reader.>

## How to read this PR?

<A reading guide to help reviewers navigate the changeset. Highlight key files,
the order in which to read them, and any non-obvious design decisions.>

## How to test this PR?

<Step-by-step instructions to test the proposed changes locally.
Include prerequisites, commands to run, and expected outcomes.>

## Detailed description (for agents)

<A thorough, structured description of every change made in this PR.
This section is intended for AI agents that will analyze the PR.
Be explicit about what was added, modified, or removed and why.

Folded bugs: <on a bug-type issue, list each folded item with its status
(`docs/logbook-issues.md` → Rule D), or state not applicable.>>
```

## Spec-PRs open as Draft PRs

A spec-PR is opened as a Draft PR/MR (`gh pr create --draft`,
`glab mr create --draft`) while the spec is `status: draft`, then marked ready
after the approval flip. See
[`spec-pr-workflow.md`](spec-pr-workflow.md) → *Draft-PR procedure*.

Before a PR is marked ready or opened as a non-draft, run `task ci:pre-ready`
first; see [`pre-push-guard.md`](pre-push-guard.md) → *Before a pull request is ready*.

An implementation PR opens as a draft (`gh pr create --draft`,
`glab mr create --draft`); REVIEW runs at draft tier; then `task ci:pre-ready`
and `gh pr ready` (`glab mr update --ready`). Let the draft run go green before
`gh pr ready`: on GitHub the ready run then reuses it instead of repeating the
draft set, runs only the three delta jobs of spec 0329 R39, and cites its run id
(see [`ci-budget.md`](ci-budget.md)). A red ready run is a fix pass.

## Continuous Integration directives

GitHub concatenates all branch commit bodies into the default squash commit
message when merging a PR. Continuous integration platforms (including GitHub
Actions) honor skip directives (such as `[skip ci]`, `[ci skip]`, `[skip actions]`)
appearing **anywhere** within a push commit message on `main`.

**Rule — never write unescaped CI skip directives.** Branch commit messages and
PR bodies SHALL NOT contain literal unescaped CI skip directives (e.g. `[skip ci]`).
When referring to CI skip behaviors in prose, documentation, or commit descriptions,
always use an escaped or descriptive form (such as `skip-ci` or `[skip-ci]`) to
prevent accidental suppression of build, test, analysis, and release pipelines
on `main`.
