---
id: "0207"
slug: usage-record-storage
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1170
version: 1.2.0
---

# Usage record storage — append-only local journal of record, MemPalace as indexed mirror

## Intent

This specification defines the storage contract every usage record reaches
after capture: a durable record of consumption an organization can trust
before it decides whether to run any shared memory service at all. Every
record the capture step hands over is written once, keyed by its own
identifier, to a local journal that alone constitutes the record of truth
and remains fully readable, correctable, and queryable with no other system
present. When the shared MemPalace daemon is reachable, the same record is
additionally mirrored into an indexed, cross-tool-visible copy inside the
project's own memory space — slimmed down and pointing back at the journal
for its full detail when the record carries a raw sub-object, unchanged when
it records a failed capture; when the daemon is not reachable, mirroring simply
waits, and nothing about writing or reading a record is affected. A person
operating without MemPalace never notices its absence; a person operating
with it gets the same journal plus a searchable index that catches up on
its own once the daemon returns. Retention stays in the operator's hands:
records persist until an explicit, period-scoped prune removes them from
the journal and its mirror together, and the storage layer never decides on
its own that a record has aged out, nor ever holds a conversation's own
text inside a usage record.

## Requirements

1. The storage contract SHALL accept only records that validate against the
   usage-record schema; a record that fails validation SHALL be rejected
   with a reason and SHALL NOT be stored in the journal or the mirror.
2. A write SHALL be idempotent on the record's own identifier: writing a
   record whose identifier already exists in the journal SHALL change
   nothing already stored for that identifier.
3. The journal SHALL be append-only: no journal entry SHALL be mutated in
   place, and a correction to a previously written record SHALL take the
   form of a new entry carrying the `corrects` field, never an edit of the
   entry it corrects.
4. A write SHALL NOT block or fail the capture step because the shared
   MemPalace daemon is unreachable; the storage contract SHALL return a
   write outcome to the capture step regardless of the daemon's
   reachability.
5. The journal write for a record SHALL complete before any attempt to
   mirror that same record.
6. The journal SHALL be partitioned per source CLI and per period, such
   that every record for a given CLI and period is locatable without
   scanning records outside that CLI and period.
7. Every journal entry SHALL hold the complete record exactly as the
   storage contract received it, including its raw sub-object.
8. The journal SHALL be fully readable, correctable by new entries, and
   queryable with no dependency on the shared MemPalace daemon or on
   MemPalace being installed at all.
9. The journal SHALL live under the framework's own user-space directory,
   and that location SHALL be overridable by the adopting organization.
10. When the shared MemPalace daemon is reachable, the storage contract
    SHALL create exactly one mirrored drawer per record, placed in the
    project's own memory space, in a room dedicated to usage records.
11. For a record of kind `captured`, a mirrored drawer's content SHALL
    carry the record's normalized fields with its raw status set to
    externalized and a reference pointing back at the record's own journal
    entry, and SHALL NOT carry the record's full raw sub-object.
12. The storage contract SHALL mark, in state local to the storage
    contract, whether each record has already been mirrored, so that a
    later catch-up can determine which records are still pending.
13. A catch-up, run either at the next write opportunity or on an explicit
    command, SHALL create exactly the mirrored drawers still pending for
    records already in the journal, creating none already mirrored. What a
    catch-up leaves behind SHALL stay pending for a later one, and no
    record SHALL be lost or mirrored twice.
    (a) A catch-up run at a write opportunity SHALL leave the shared
    daemon free for other callers most of the time: after each call it
    SHALL wait three times as long as that call took, it SHALL end at the
    first call that gets no answer in time, that cannot reach the daemon,
    or that shows that the daemon cannot serve the request at all, and it
    SHALL end after 10 minutes in all. The number of pending records MAY therefore grow on a
    day of very heavy use.
    (b) After a call that got no answer in time, the next catch-up at a
    write opportunity SHALL wait 2 minutes, because the daemon is busy, or
    the configurable delay when that one is shorter. After any other failure
    to reach the daemon it SHALL wait the configurable delay.
    (c) A catch-up run on an explicit command SHALL NOT wait between calls
    and SHALL attempt every record pending when it starts, while the daemon
    answers and unless a configurable number of records in a row are
    refused; the refused records then come last in the next catch-up. When it ends with records still pending, it SHALL say how many
    and SHALL NOT report the catch-up as complete. It SHALL report a failure
    when it could not start because another catch-up kept running.
    (d) Two catch-ups SHALL NOT run at the same time, however long one lasts.
14. A failure to mirror a record, for any reason including the shared
    MemPalace daemon becoming unreachable during the attempt, SHALL NOT
    alter, remove, or roll back that record's own journal entry.
15. The storage contract SHALL provide retrieval of records by session
    identifier, by agent identifier together with that agent's parent
    session, by period, by task-handoff key, and by external asset
    reference.
16. A retrieval SHALL accept an optional fidelity filter that narrows the
    returned records to one declared fidelity.
17. Every record a retrieval returns SHALL carry the schema version that
    record was written under.
18. No journal entry or mirrored drawer SHALL ever be removed by an
    automatic expiry; removal SHALL occur only through an explicit prune
    naming the period to remove.
19. An explicit prune of a period SHALL remove the journal entries for that
    period, their mirrored drawers, and every item any registered derived
    store holds for that period, together, leaving none of them behind on
    its own.
20. Once a period has been pruned, that period SHALL be recorded as
    pruned, so that a later backfill over the same source history does not
    silently repopulate it without an explicit instruction to do so.
21. The organization-facing documentation for this storage contract SHALL
    carry a personal-data note stating the nature of the data the journal
    and its mirror hold, who can read that data, and how an organization
    purges it.
22. A continuous-integration suite SHALL verify, with no shared MemPalace
    daemon present, that a batch of schema-valid records written through
    the storage contract yields a journal whose every entry validates
    against the usage-record schema; that rewriting the same batch adds no
    entry; that a correction adds an entry and mutates none; that reads
    by session, by agent, by period, by task-handoff key, and by external
    asset reference each return exactly the records expected for that
    read; that a read narrowed by a fidelity filter returns only the
    records declaring that fidelity; and that records written concurrently
    for one partition each yield exactly one whole entry and each writer
    receives the outcome for its own record.
23. A continuous-integration suite SHALL verify, against a fake shared
    MemPalace daemon conforming to the readiness and teardown precedent
    already established for this repository's daemon test fixtures, that
    N records written while the daemon is unreachable — at least one of
    them of kind `uncaptured` — are all journaled, that the daemon
    subsequently becoming reachable produces a catch-up creating exactly N
    mirrored drawers, that each drawer of a `captured` record carries an
    externalized raw status with a reference back to its own journal
    entry, and that each drawer of an `uncaptured` record carries the
    record unchanged with no raw status and no reference added.
24. The storage contract SHALL report, for every record it is handed, a
    write outcome that is exactly one of: stored, duplicate, or
    rejected-with-reason.
25. The storage contract SHALL NOT persist any conversation text; it
    SHALL write only the fields the capture step hands it, unaltered, and
    since the capture step already excludes conversation text, no
    conversation text SHALL ever reach the journal or the mirror through
    this contract.
26. Two or more writers handing records to the storage contract at the
    same time for the same journal partition — a parent session and its
    subordinate agents completing together being the ordinary case —
    SHALL NOT corrupt, interleave within, or lose one another's entries;
    every journal entry SHALL be present whole or not at all, and the
    write outcome returned to each writer SHALL describe that writer's own
    record.
27. A record of kind `uncaptured` — which carries no raw sub-object and no
    raw status — SHALL be mirrored as exactly one drawer carrying the
    record unchanged, so that a failed capture is as visible in the mirror
    as in the journal; the slimming of requirement 11 applies to `captured`
    records only.
28. An explicit prune of a period SHALL also remove, together with that
    period's journal entries and mirrored drawers, every item that any
    derived store registered with the storage contract holds for that
    period, leaving no such item behind on its own.
29. No item a registered derived store holds SHALL ever be removed by an
    automatic expiry; such items SHALL be removed only through the explicit
    prune naming their period.
30. Registering a derived store with the storage contract SHALL NOT alter
    any journal entry, sidecar, marker, or mirrored drawer already written;
    a later specification registers a derived store by declaring it to the
    storage contract, not by writing through any of those journal-owned
    paths, so requirement 3's append-only guarantee for the journal stays
    whole.
31. The explicit prune's own report SHALL name each registered derived store
    it reached and, for each, how many of that store's items it removed.
32. An explicit prune of a period for which no derived store has anything
    recorded SHALL behave exactly as a prune over the journal entries and
    mirrored drawers alone, with no derived store named in the report.
33. A continuous-integration suite SHALL verify, with no shared memory
    service present and under the same root override the storage contract
    already reads, that an explicit prune of a period removes the items of
    two registered derived stores for that period together with the journal
    entries and mirrored drawers, and reports each store with the count of
    items it removed; and that an explicit prune of a period for which no
    registered derived store has anything recorded behaves exactly as a
    prune over the journal entries and mirrored drawers alone, with no
    derived store named in the report.

## Scenarios

**Scenario:** Happy path write persists a valid record

```text
Given a schema-valid captured usage record handed to the storage contract
When  the record is written
Then  a journal entry for that record appears, and the entry validates
      against the usage-record schema
```

**Scenario:** Duplicate recordId is a no-op

```text
Given a record already written to the journal under its own recordId
When  the storage contract receives a record carrying that same recordId
      a second time
Then  no new journal entry is added, and the existing entry is unchanged
```

**Scenario:** A correction adds a new entry without touching the original

```text
Given a record already written to the journal
When  a correction record carrying the corrects field pointing at that
      record is written
Then  a new journal entry appears for the correction, and the original
      entry remains exactly as it was written
```

**Scenario:** An invalid record is rejected

```text
Given a candidate record that fails validation against the usage-record
      schema
When  the candidate is handed to the storage contract
Then  the storage contract rejects it with a reason, and no journal entry
      or mirrored drawer is created for it
```

**Scenario:** The shared MemPalace daemon is unreachable

```text
Given the shared MemPalace daemon is unreachable when a record is written
When  the storage contract writes that record
Then  the journal entry is written, the record is marked pending for the
      mirror, and the write returns to the capture step without waiting
      for the daemon or reporting the daemon's absence as a failure
```

**Scenario:** The shared MemPalace daemon returns and catch-up runs

```text
Given N records were written to the journal while the shared MemPalace
      daemon was unreachable, none of them mirrored, and at least one of
      them an uncaptured record
When  the shared MemPalace daemon becomes reachable and a catch-up runs
Then  exactly N mirrored drawers are created; each drawer of a captured
      record carries the record's normalized fields, an externalized raw
      status and a reference back to its own journal entry, and each
      drawer of an uncaptured record carries the record unchanged
```

**Scenario:** A catch-up at a write opportunity leaves the daemon free for readers

```text
Given several records pending for the mirror and a reachable shared
      MemPalace daemon
When  a write opportunity starts a catch-up
Then  the catch-up waits, after each call, three times as long as that
      call took; and when the same records are caught up by the explicit
      command, it does not wait between calls
```

**Scenario:** A write that gets no answer in time ends the catch-up and lands once

```text
Given three pending records, and a shared MemPalace daemon that answers
      the first call in time and answers the second one too late, after
      storing its drawer
When  a write opportunity starts a catch-up
Then  no third call follows, the second and third records stay pending,
      and no catch-up starts at a write opportunity for 2 minutes; and
      once a later catch-up has run against a daemon that answers in time,
      each of the three records has exactly one mirrored drawer
```

**Scenario:** An explicit catch-up says what it leaves

```text
Given several pending records and a shared MemPalace daemon that stops
      answering before the last of them
When  the explicit catch-up command runs
Then  it states how many records are still pending and does not report
      the catch-up as complete
```

**Scenario:** Records are read by period and by session

```text
Given a journal holding records from more than one session and spanning
      more than one period
When  a read is requested for one period and, separately, for one
      session
Then  the period read returns exactly the records written in that
      period, and the session read returns exactly the records carrying
      that session identifier
```

**Scenario:** Pruning a period removes the journal entries and the mirror together

```text
Given a period holding journal entries, some of which already have a
      mirrored drawer
When  an explicit prune is requested for that period
Then  the journal entries for that period and their mirrored drawers are
      both removed, and the period is recorded as pruned
```

**Scenario:** Pruning removes registered derived stores together with the journal and mirror

```text
Given a period holding journal entries, mirrored drawers, and items in
      two derived stores registered with the storage contract
When  an explicit prune is requested for that period
Then  the journal entries, the mirrored drawers, and both derived
      stores' items for that period are all removed together, the
      period is recorded as pruned, and the prune's report names both
      derived stores with the count of items it removed from each
```

**Scenario:** Pruning with no registered derived store touches the journal and mirror only

```text
Given a period holding journal entries and mirrored drawers, and no
      derived store has anything recorded for that period
When  an explicit prune is requested for that period
Then  the journal entries and mirrored drawers are removed together and
      the period is recorded as pruned, with no derived-store removal
      attempted and no derived store named in the report
```

**Scenario:** An organization without MemPalace operates on the journal alone

```text
Given an organization that never runs the shared MemPalace daemon
When  records are written, read, and pruned over time
Then  every one of those operations succeeds using only the journal, and
      no operation depends on a mirror ever having existed
```

**Scenario:** Filtered reads by external asset and by fidelity

```text
Given a journal holding records attributed to two different external
      asset references and declaring two different fidelities
When  a read is requested for one external asset reference and,
      separately, a read narrowed to one fidelity
Then  the first read returns exactly the records carrying that reference,
      and the second returns exactly the records declaring that fidelity
```

**Scenario:** Concurrent writers to one partition lose nothing

```text
Given a parent session and two of its subordinate agents each handing one
      record to the storage contract for the same CLI and period at the
      same instant
When  the three writes proceed concurrently
Then  the partition holds exactly three whole entries, each writer receives
      the outcome for its own record, and no entry is truncated,
      interleaved, or missing
```

**Scenario:** A writer that meets a peer's housekeeping lock still writes its record

```text
Given a writer handing one record to the storage contract while another
      process holds, or has just released, the lock that single-flights the
      journal's housekeeping, on any supported platform and whatever error
      code that platform reports for this state
When  the writer's write proceeds
Then  the writer skips the housekeeping, the record is stored whole, and
      the writer receives the outcome `stored` for its own record
```

**Scenario:** An uncaptured record is mirrored unchanged

```text
Given an uncaptured record (no raw sub-object, no raw status) written to
      the journal while the shared MemPalace daemon is reachable
When  the storage contract mirrors it
Then  exactly one drawer is created carrying the record unchanged, and no
      raw status or raw reference is added to it
```

## Out of scope

- Capture and its per-CLI triggers, addressed by the capture-adapters
  specification for seam (b), issue #1169.
- Attribution semantics and rollups across records remain out of scope —
  seam (d), issue #1171 — except that the attribution ledger's own
  entries, once registered as a derived store under requirement 28, fall
  under the prune obligation of requirement 28.
- Pricing computation and any monetary value remain out of scope — seam
  (e), issue #1172 — except that stored prices, once registered as a
  derived store under requirement 28, fall under the prune obligation of
  requirement 28.
- The dashboard and tracked-asset navigation surface — seam (f), issue
  #1173.
- The transcripts wing and the transcript hook that writes to it; this
  contract's mirror lives in a dedicated room of the project's own memory
  space, never in that wing.
- MemPalace's own retention policy, and any change to MemPalace itself.
- Encryption at rest for the journal or the mirror; this specification
  relies on the operating system's own user-directory permissions for
  protection and introduces no cryptographic mechanism of its own.

## Open questions

(none)

## Storage layout (informative)

This section is informative and non-normative — a starting point for the
implementation, not a constraint any requirement above depends on.

Journal path pattern, one file per source CLI and calendar month, one
record per line, append-only:

```text
<user-space directory>/usage/<cli>/<YYYY-MM>.journal
```

Local state tracking what the mirror still owes and what has already been
pruned:

```text
<user-space directory>/usage/.state/mirror-pending.json   # recordIds awaiting a mirrored drawer
<user-space directory>/usage/.state/pruned-periods.json   # {cli, period} pairs already pruned
```

Mirrored drawer content shape — the record's normalized fields, its raw
sub-object replaced by a pointer back at the journal:

```json
{
  "schemaVersion": "...",
  "kind": "captured",              // an uncaptured record is mirrored unchanged (R27)
  "recordId": "...",
  "fidelity": "...",
  "provenance": { "...": "..." },
  "identity": { "...": "..." },
  "timing": { "...": "..." },
  "modelId": "...",
  "interaction": "...",
  "tokens": { "...": "..." },
  "attribution": { "...": "..." },
  "rawStatus": "externalized",
  "rawRef": "<cli>/<period>#<recordId>"
}
```
