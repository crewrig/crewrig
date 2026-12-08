# Forge commands

The `gh`, `glab` and `tea` equivalents of the reads the protocol names. GitHub is the default. On GitLab or Gitea, bind every call to the host of the checkout as the scripts do: `glab api --hostname <host>`, `tea api --remote <name>` or `tea api --login <name>`. `<path>` is the repository (`owner/repo`, or `group/subgroup/project` on GitLab); `<encoded>` is that path percent-encoded as one segment (`g%2Fs%2Fp`).

## CI watch (step 1)

- GitHub: `gh pr checks <pr> --watch`, one foreground call.
- GitLab and Gitea: `node scripts/ci-preflight.ts <pr> --wait <attempts> --interval <seconds> --json`, one foreground call; it repeats the query and reports the last result.

## Cancelled check (step 1)

A `cancelled` check with no newer push fails until proven otherwise, because `cancel-on-failure` cancels the run when any job fails. Name the failing job in the verdict.

- GitHub: the `failure` annotations, `gh api repos/<owner>/<repo>/check-runs/<id>/annotations`, or the run summary.
- GitLab: the job log, `glab ci trace <job-id>`.
- Gitea: the failing job's log on its run page in the Gitea Actions web view.

## Head-ref file read (grounding)

Read a file at the PR's head ref, never the working tree. `gh pr diff` alone is insufficient: it shows added lines, not the rule numbering they point to.

- GitHub: `gh api "repos/<owner>/<repo>/contents/<path>?ref=<headRef>" --header "Accept: application/vnd.github.raw"`
- GitLab: `glab api "projects/<encoded>/repository/files/<encoded path>/raw?ref=<headRef>"`
- Gitea: `tea api "repos/<path>/raw/<file path>?ref=<headRef>"`

## Transport (step 6)

`post-verdict.ts` chooses the transport; `--dry-run` shows it as `data.rung`.

- GitHub: a formal review when the authenticated login differs from the author; a `## Verdict:` comment when they are the same, since GitHub refuses a self-approval.
- Gitea: a formal review (`APPROVED`, `REQUEST_CHANGES` or `COMMENT`) when the logins differ; an issue comment with the `## Verdict:` header when they are the same.
- GitLab: always a merge-request note, rung `comment`, with the header. GitLab has no request-changes event, and the script never approves.
