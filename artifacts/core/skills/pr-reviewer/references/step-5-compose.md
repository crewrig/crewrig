# Step 5: compose the verdict

The verdict opens with the seat line `seat: <surface>/<ticket>[#<generation>]`. Its placement depends on the transport step 6 selects, so decide the transport before composing: a formal review (GitHub or Gitea, distinct identities) puts the seat line on the first line; a plain comment (GitHub or Gitea, same identity) or a GitLab note puts it on the line right after `## Verdict: …`. Either draft is accepted: `post-verdict.ts` moves a `seat:` line found among the first three non-empty lines to the placement of the rung it selects, so a verdict drafted seat-first or header-first posts correctly on both transports. `lint-verdict.ts --transport review` or `--transport comment` still checks the placement of the draft as written.

From the seat's second pass onward, the first section is a prior-finding audit: for each finding identifier in the seat's dossier, whether this pass accepts the recorded disposition. A prior finding judged unaddressed prevents an approving verdict. A mismatch between the seat ledger and the seat's own verdicts, or an `examined:` revision later than the latest verdict's, is recorded here with its cause. When the seat is vacant, this section records the vacancy and its cause instead.

The audit sits under a heading that contains "Prior-finding audit" (`## Prior-finding audit`, or `### Prior-finding audit` under the verdict heading). Each prior identifier is written bare (`s1-F1`), in backticks (`` `s1-F1` ``) or in bold (`**s1-F1**`, or `**Finding 1 (s1-F1)**`), followed by its disposition, one entry per line. An audit entry is a reference, never a finding header, and carries no `class:` line. `lint-verdict.ts` reads an audit line as a reference when it sits in the audit section and its ordinal is below `--ordinal` (or `--ordinal` is absent), or, anywhere in the verdict, when its identifier without a sub-finding suffix is in `--prior-ids` (a prior id never opens a new finding). New findings follow the audit and carry the current ordinal (`i<N>-F<M>`, `s<N>-F<M>` or `v<N>-F<M>` with N the current pass) with their `class:` line; a finding of the current ordinal filed inside the audit is still linted as a header.

Then five sections, in this order:

- **CI status**: `data.ci_line` from step 1 on one line, then each failing or pending check by name. A skipped check is never reported as passed, and the skipped names are not listed. When a check fails or is pending, or when nothing ran, this section drives the verdict; do not bury it.
- **Correctness**: does the code do what the PR claims? Cite the file path and line range of each claim.
- **Convention compliance**: does the change follow the rules collected in step 2? Cite the rule and the offending location.
- **Test coverage**: are the changes covered, and do the added tests exercise the new behaviour? Cite test file paths.
- **Linter findings**: one subsection per script that exited `1`, its stdout quoted verbatim.

Every technical claim cites a verifiable source (a file path with a line, or a specific assertion from the diff); without one, write "see diff" or leave the claim out. The verdict stays within 12 KB: `scripts/check-comment-size.ts` and `post-verdict.ts` enforce it, and bulk moves to a linked artifact.

The three verdict events: `APPROVE` when nothing blocks (nits welcome, not required); `REQUEST CHANGES` when at least one finding must be fixed before merge; `COMMENT` for observations without a verdict, such as a change outside the reviewer's domain or a verdict deferred on pending CI.
