---
id: "0149"
slug: daemon-credential-hardening
status: implemented
complexity: small
interaction-mode: MINIMAL
related-issue: 913
version: 1.1.0
---

# Daemon credential-path hardening

## Intent

The residual credential-exposure items batched by issue #913 after the #880
lifecycle are closed or routed: the two proven-escapable weaknesses of the
anti-argv test guard are fixed, the rotation disclosure tells the operator
what to do about the window it names, the one deliberate bearer-in-argv
exception in the repository is marked as deliberate where it lives, and the
structural elimination of the replacement window — which requires the
upstream MemPalace server to accept an inherited listening socket — is
formally requested upstream instead of silently deferred.

## Requirements

1. The anti-argv guard in the daemon test suite SHALL match bearer-carrying
   argv flags case-insensitively; a lower-case `authorization: bearer` header
   passed through an argv flag SHALL fail the guard.
2. The guard's comment filter SHALL exclude only lines that are comments —
   anchored to the line-number prefix of the match output — so a genuine
   violation line carrying a trailing comment SHALL still fail the guard.
3. The replacement-window disclosure printed by the rotation path SHALL tell
   the operator the recovery action: evict any squatter process bound to the
   port, verify that the port is released, and only then rotate the token. A
   disclosure that names the risk without naming the evict-then-rotate recovery
   action SHALL be non-conformant.
4. The one deliberate bearer-in-argv occurrence in the repository
   (`scripts/tests/test-setup-org-mcp.sh`, which asserts the org-MCP
   configuration shape on purpose) SHALL carry an adjacent comment naming it
   deliberate and pointing at this spec; a reader sweeping the repository for
   the pattern SHALL find the justification at the site. No other
   bearer-in-argv occurrence SHALL exist in `scripts/` at merge time.
5. The structural elimination of the replacement window SHALL be requested on
   the upstream MemPalace repository as an issue describing the bind-race
   window, the socket-inheritance capability needed (accepting a
   supervisor-held listening socket across process replacement), and the
   CrewRig context; the issue URL SHALL be recorded on issue #913 before it
   closes. Until upstream ships that capability, the R5 disclosure of spec
   0139 delta-01 SHALL remain the in-force treatment; no local proxy component
   SHALL be introduced.
6. When `mcp_daemon_replace_process` replaces the running daemon process, it
   SHALL verify that any process listening on `${host}:${port}` is the
   expected supervised daemon process before probing it with the newly minted
   token. If a squatter process (a process whose PID does not match the
   supervised daemon PID) is detected holding the port, the replacement path
   SHALL terminate the squatter process, verify that the port is freed, and
   allow the supervisor to start the legitimate daemon before issuing probes
   carrying the fresh token.
7. Before probing with the new credential, the replacement path SHALL verify
   that the port is either cleanly released or bound exclusively by the
   supervised daemon process. If the port remains occupied by an unauthorized
   process or if the squatter cannot be evicted, the replacement path SHALL fail
   visibly and SHALL NOT transmit the new token over the unverified socket.
8. The test suite SHALL be able to exercise the squatter eviction and port-free
   verification paths hermetically using simulated listener and supervisor PID
   controls without requiring a real OS supervisor or destructive system kills.

## Scenarios

**Scenario:** a lower-case bearer header in argv fails the guard

Given the daemon test suite's anti-argv guard
When  a script line passes `-H "authorization: bearer $token"` through curl argv
Then  the guard reports the violation and the suite fails

**Scenario:** a violation with a trailing comment still fails the guard

Given a code line passing a bearer through an argv flag that also carries a trailing comment containing a colon-hash sequence
When  the guard's comment filter runs
Then  the line is not excluded and the guard reports the violation

**Scenario:** the disclosure names the evict-then-rotate recovery

Given an operator rotating the token on a machine with a running daemon
When  the replacement-window disclosure prints
Then  it names both the risk and the evict-then-rotate recovery action (evict the squatter, verify port release, then rotate the token)

**Scenario:** the upstream request is traceable

Given issue #913 at closing time
When  a reader looks for the structural fix's status
Then  the issue carries the URL of the upstream MemPalace request describing the socket-inheritance capability

**Scenario:** Evicting a squatter during daemon process replacement

Given a local process is squatting the daemon port `${host}:${port}`
And the squatter process PID differs from the supervisor-managed daemon PID
When  `mcp_daemon_replace_process` runs
Then  the squatter process is terminated
And   the port is verified to be released before the new daemon binds
And   the fresh token is only probed against the verified daemon

**Scenario:** Failing safely when a squatter cannot be evicted

Given a squatter process is bound to `${host}:${port}`
And the squatter process cannot be terminated or the port remains occupied
When  `mcp_daemon_replace_process` runs
Then  it fails visibly with an error
And   it does not send the newly minted token to the unverified port

## Out of scope

- Implementing socket activation locally — a Linux-only
  `systemd-socket-proxyd` (or any proxy holding the port) adds a component
  and a platform asymmetry to mitigate a risk that is already disclosed and
  recoverable; rejected in favour of the upstream request (requirement 5).
- Any change inside the upstream MemPalace package; the upstream issue is the
  boundary of this spec.
- A repository-wide CI guard for bearer-in-argv patterns — one deliberate
  exception exists and the daemon suite's guard covers the credential-bearing
  surface; a CI-wide lint is not warranted by a single site.
- The runbook prose refresh — tracked as issue #914.

## Open questions
