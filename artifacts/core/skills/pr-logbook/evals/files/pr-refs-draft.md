The widget client now retries HTTP 429 and 5xx responses up to three times, so
a brief outage of the widgets service no longer fails the caller. Fixes #12.

## How to read this PR?

Start with `src/retry.ts`. The guide `docs/old-guide.md` is removed because it
described the client without retries, and the new behaviour is documented in
`docs/retry-guide.md`.

## How to test this PR?

Run `task test`. To see how many calls each request made, run
`task usage:capture`, which records the call counts.

## Detailed description (for agents)

- Changed `src/retry.ts`: `maxRetries` is 3 and `shouldRetry` accepts 429 and
  any 5xx status.
- Removed `docs/old-guide.md`.
- Added `docs/retry-guide.md` describing the retry behaviour and the
  `task usage:capture` command.

Folded bugs: not applicable.
