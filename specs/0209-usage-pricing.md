---
id: "0209"
slug: usage-pricing
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 1172
version: 1.2.0
---

# Comparative pricing of usage — pinned public price list, model-id mapping, three timestamps, any currency

## Intent

This specification defines how a usage record already captured and stored
through the epic's earlier seams becomes a comparative price: a reference
figure, never an invoice, that lets a person see roughly what a period of
model consumption would have cost, computed from a price list the framework
pins to one identifiable snapshot and refreshes only when asked, corrected
where an organization needs its own entries. A person reading a price can
always tell which price-list snapshot, which exchange-rate date, and which
computation instant produced it; a model the price list cannot identify is
marked unpriced rather than silently costing nothing, and a cost a vendor
bills in a shape the price list cannot represent is flagged as an
under-estimate rather than dropped. The figure compares across vendors and
models, renders in whatever currency a person wants to see it in, and never
becomes part of the usage record or the journal entry it was computed from.

## Requirements

1. A computed price SHALL be computed from LiteLLM's
   `model_prices_and_context_window.json` price list as the primary source,
   pinned to one identifiable snapshot — a commit SHA when the source is
   fetched from its version-controlled origin, or a fetch instant paired
   with an ETag when a commit SHA cannot be resolved.
2. The pinned snapshot of requirement 1 SHALL change only in response to an
   explicit refresh action; no scheduled or unattended process SHALL replace
   it.
3. Every price computed from the primary source SHALL carry the identity of
   the pinned snapshot of requirement 1 that produced it, as provenance on
   the price.
4. A price entry's provenance SHALL include the primary source's own
   per-entry source URL when the primary source declares one for that
   entry.
5. OpenRouter's public price list SHALL be usable only as a manual,
   human-initiated cross-check against a price already computed from the
   primary source; no automated or scheduled request SHALL be made to
   OpenRouter's endpoint, and no figure read from OpenRouter SHALL be stored
   or reused as a computed price.
6. An org override table SHALL be able to add a price entry the primary
   source does not declare, or replace one or more fields of a
   primary-source entry, without altering the primary source's own pinned
   content.
7. Where the org override table and the primary source both declare an
   entry for the same model identifier, the org override table's entry
   SHALL be the one a price is computed from.
8. A price computed from an org-declared entry SHALL carry, as provenance,
   that it was sourced from the org override table rather than from the
   primary source.
9. The org override table SHALL be maintained as an artifact distinct from
   the primary source's own file, identifiable by the project's established
   organization-overlay naming convention, so that an organization's
   corrections are never mistaken for the pinned primary source's own
   content.
10. A record's model identifier SHALL be resolved to a priced entry
    through, in this order: a normalization pass accounting for letter
    case, `.`-versus-`-` separators, `-preview`/`-latest`/`:batch`
    suffixes, effort suffixes, and dated snapshots; an exact match against
    the pinned primary source's own identifier, canonical slug, or alias
    target; where the matched entry is an alias, re-resolution of its
    target at the same pinned snapshot; a same-family fallback; the org
    override table; or, failing every prior step, an explicit `unpriced`
    marker.
11. Every computed price SHALL name which step of requirement 10 produced
    it.
12. A record whose model identifier is Antigravity's automatic-selection
    placeholder, the `(unreported)` sentinel, or a display-label string
    that resolves to no entry under requirement 10, SHALL receive the
    `unpriced` marker; none of these three SHALL be resolved through any
    step beyond requirement 10's own pipeline.
13. A price produced by the same-family fallback step of requirement 10
    SHALL be visibly distinguishable, wherever the price is displayed or
    exported, from a price produced by an exact match or an alias
    resolution.
14. Cache-write pricing SHALL be computed from the pinned primary source's
    own per-tier fields when the resolved entry exposes more than one
    cache-write tier; cache-read pricing SHALL be computed from the pinned
    primary source's own cache-read field.
15. A vendor's cache-storage cost that the pinned primary source's schema
    cannot represent SHALL cause the computed price to carry a declared
    under-estimate flag naming the unrepresented cost; that cost SHALL NOT
    be treated as zero or omitted silently.
16. Where the pinned primary source reports a resolved entry's
    reasoning-token field as a duplicate of its completion field, reasoning
    tokens SHALL be priced as output tokens, and SHALL NOT be added as a
    separate cost on top of the completion cost.
17. A regional surcharge SHALL be applied to a computed price only when the
    record names a pinned region; no regional surcharge SHALL be applied
    when the record names none.
18. Where the pinned primary source declares a long-context override
    threshold for a resolved entry and a record's token counts cross that
    threshold, the override rate SHALL be applied to the whole request's
    price, not only to the tokens above the threshold.
19. A price component for which the pinned primary source exposes no field
    SHALL cause the computed price to carry an unpriced-component flag
    naming that component; the component SHALL NOT be treated as zero.
20. A Copilot CLI record from a current-billing account SHALL be priced
    from the CLI's own first-party per-token figures when those figures are
    present for the record's model and instant; the pinned primary source
    SHALL be used for that record only when the CLI's own figures are
    absent.
21. A Copilot CLI record from a legacy premium-request plan SHALL be priced
    from the pinned primary source's reference figures, and every such
    price SHALL carry a prominent caveat naming it a legacy-plan reference
    price rather than the account's own billed cost.
22. A price converted to a currency other than USD SHALL be converted at
    the European Central Bank's daily reference rate whose fixing date is
    the most recent one on or before the computation date; no conversion
    SHALL use a fixing dated after the computation date.
23. Every currency-converted price SHALL carry the European Central Bank as
    its rate of record, with attribution.
24. Frankfurter (`api.frankfurter.dev`) SHALL be usable only as an optional
    mirror of the same European Central Bank fixing used under requirement
    22, never as an independent or alternative rate.
25. The pinned primary source's own prices SHALL be treated as denominated
    in USD.
26. A price SHALL be convertible into any currency for which the European
    Central Bank publishes a daily reference rate, identified by its ISO
    4217 code.
27. Every computed price SHALL carry three timestamps: the identity of the
    price-list snapshot of requirement 1 it was computed from, the fixing
    date of requirement 22 used for its currency conversion when converted,
    and the computation instant in UTC.
28. A request to recompute a price as of today SHALL re-resolve all three
    timestamps of requirement 27 from their live sources; none SHALL be
    carried over from an earlier computation.
29. No default computation path SHALL price a record at a price-list
    snapshot, fixing date, or computation instant other than the one
    currently pinned or currently live, unless a past snapshot, fixing
    date, or instant is explicitly named by the request.
30. A price for a period covering more than one record SHALL be the sum of
    the per-record prices computed from exactly one price-list snapshot; no
    period price SHALL sum prices computed from two different snapshots.
31. Every rendered price SHALL carry a statement that it is a reference
    figure and not an invoice, alongside the three timestamps of
    requirement 27.
32. A rollup of prices over a period SHALL sum the prices of records
    declaring `per-request` fidelity, SHALL sum the prices of records
    declaring `run-total` fidelity, and SHALL take, for records declaring
    `session-cumulative` fidelity, only the price of each session's last
    snapshot over the whole session — never a sum of that session's
    snapshots, and never a snapshot chosen from among only those falling
    within the period — counted in the period holding that last snapshot's
    `timing.requestInstant` and in no other period (requirements 43 through
    45).
33. A rollup that combines more than one fidelity SHALL carry a mixed
    marker naming every fidelity it combines.
34. A record of kind `uncaptured`, a record whose model identifier
    resolved to the `unpriced` marker, and a record whose currency
    conversion failed (requirement 51) SHALL each be counted in a rollup
    separately from priced records and from one another — in the
    `uncaptured`, `unpriced`, and `unconverted` tallies respectively
    (requirements 53 and 54) — and SHALL NOT be counted as a zero-cost
    record.
35. A computed price SHALL be stored, when stored at all, outside the usage
    record and outside the journal entry it was computed from; no write of
    a computed price SHALL modify a usage record or a journal entry.
36. A stored price SHALL be recomputable from its own three timestamps of
    requirement 27 and the record it was computed from, with no dependency
    on any other stored state.
37. A stored price for a period SHALL be removed by the same explicit,
    period-scoped prune that removes the usage records of that period, and
    SHALL NOT be removed by any automatic expiry.
38. A continuous-integration suite SHALL verify, against a pinned fixture
    price list and with no network access, every step of the model-id
    resolution pipeline of requirement 10: an exact match, an alias
    re-resolution, a family fallback correctly flagged, an org override
    taking precedence over the fixture list, and an unresolvable identifier
    receiving the `unpriced` marker.
39. That suite SHALL verify the cache-tier arithmetic of requirement 14,
    the reasoning-as-output rule of requirement 16, and the long-context
    override threshold of requirement 18, each against at least one
    fixture entry that exercises it.
40. That suite SHALL verify currency conversion against a fixed fixture
    exchange rate, including the most-recent-fixing-on-or-before-the-
    computation-date rule of requirement 22, exercised against a
    computation date the fixture declares no fixing for.
41. That suite SHALL verify that every computed price carries the three
    timestamps of requirement 27, and that a recompute-as-of-today request
    re-resolves all three per requirement 28.
42. The organization-facing documentation for this pricing contract SHALL
    state what a computed price is and is not, the primary source's
    identity and licence, how to add or correct an entry through the org
    override table, how to trigger an explicit refresh, and the known
    under-estimates named by requirements 15 and 19.
43. A rollup of prices over a period — a calendar month, or any other span
    of time a rollup is scoped to — SHALL count each `session-cumulative`
    session's contribution in exactly one period: the period holding the
    `timing.requestInstant` of that session's last snapshot; no other
    period SHALL receive any part of that session's contribution.
44. A period holding only snapshots of a `session-cumulative` session that
    are not that session's last snapshot SHALL receive nothing from that
    session — no price, no priced count, and no `unpriced` count; the
    `unpriced` tally of requirement 34 for such a session SHALL be counted
    only in the period that requirement 43 places the session in.
45. The last snapshot of requirements 43 and 44 SHALL be chosen from every
    snapshot of that session present in the store that the rollup's
    selection admits — the selection being every filter other than a
    placement bound, that is the session, the agent and parent session, the
    task-handoff key or external asset reference (with the attribution
    ledger applied, spec 0208 requirement 15), the source CLI, and the
    fidelity — and a placement bound (the period or span of time the rollup
    is scoped to, and, on spec 0210's dashboard, the model filter) SHALL
    NOT restrict that choice but only decide, afterwards, whether the
    chosen snapshot is counted; a snapshot the selection admits that falls
    outside the period and is later than every in-period snapshot of the
    same session SHALL therefore supersede them. Among the admitted
    snapshots of one session, the last SHALL be the one with the latest
    `timing.requestInstant`, ties broken by the latest
    `timing.captureInstant`, then by the greatest `recordId`.
46. For any set of disjoint periods, computed under the same price-list
    snapshot (requirement 30), the same currency and fixing date
    (requirement 27), and the same selection (requirement 45), the sum of
    the periods' `session-cumulative` price contributions SHALL equal the
    sum, over every session those periods count, of the price of that
    session's last snapshot among the snapshots that same selection admits
    (requirement 45); no session SHALL be counted in more than one of those
    periods.
47. Given an identical period, selection (requirement 45), currency, and
    price-list snapshot, and, record by record, the same fixing date
    carried by each record's price on both surfaces — no fixing date for a
    conversion that failed because no fixing was available (requirement
    51) — a rollup of prices over a period SHALL report, for its
    `session-cumulative` records, the same price contribution, the same
    priced count, the same `unpriced` count, and the same `unconverted`
    count as spec 0210's dashboard reports for that same period, a record
    whose currency conversion failed included; this extends to the pricing
    contract's own period rollup the agreement spec 0210 requirement 2
    already requires among the dashboard's three delivery forms.
48. A period's `session-cumulative` price contribution SHALL be computed
    from the snapshots present in the store at computation time; it SHALL
    change after the period has ended when a session straddling the
    period's end records a later snapshot, and when an explicit prune of a
    later period (spec 0207 requirement 19 as reworded by spec 0207
    delta-01, together with requirement 37 for that period's stored prices)
    removes the snapshot that was that session's last, making its last
    *surviving* snapshot the one requirement 43 places; no rollup SHALL
    report an earlier figure retained for an ended period in place of the
    one so computed.
49. The organization-facing documentation of requirement 42 SHALL state the
    placement rule of requirements 43 through 45 and the two ways
    requirement 48 lets an ended period's `session-cumulative` figure
    change: a straddling session still recording snapshots, and an explicit
    prune of a later period; and no organization-facing documentation of
    the usage feature SHALL describe a divergence, on the placement of a
    `session-cumulative` session, between a period rollup and spec 0210's
    dashboard that the implementation does not exhibit.
50. A continuous-integration suite SHALL verify, with no network access and
    against a pinned fixture price list, over a fixture holding one
    `session-cumulative` session wholly inside a period P (snapshots at
    100, 300, and 500 tokens) and one `session-cumulative` session
    straddling the end of P (a 700-token snapshot in P's last hour and a
    900-token snapshot in the following period P+1), with no selection
    filter applied to the period rollups: that the rollup of prices over P
    counts only the first session, at the price of its 500-token snapshot;
    that the rollup over P+1 counts the straddling session at the price of
    its 900-token snapshot; that the P and P+1 contributions sum to the
    prices of the two sessions' last snapshots, as each session's own
    session-scoped rollup reports them; that each figure equals spec 0210's
    dashboard figure for the same period; and that, after an explicit prune
    of P+1, the rollup over P counts the straddling session at the price of
    its 700-token snapshot, now its last surviving one.
51. When a price is requested in a currency other than USD and its
    conversion cannot be made — because no European Central Bank fixing
    dated on or before the computation date is available to the
    computation (requirement 22), whether none has been retrieved, the
    retrieval failed, or the computation runs without network access; or
    because the fixing selected under requirement 22 lists no rate for the
    requested currency (requirement 26) — the price SHALL keep its amount
    in USD, SHALL state USD as the currency that amount is denominated in,
    and SHALL carry a conversion status naming which of the two failures
    occurred and which currency was requested. A failed conversion SHALL
    carry, as its fixing date (requirement 27), the date of the fixing it
    consulted when the failure is a missing rate for the requested
    currency, and SHALL carry no fixing date when the failure is that no
    fixing was available. No price SHALL state, as the currency of its
    amount, a currency that amount is not denominated in. A price requested
    in USD needs no conversion, and SHALL NOT carry a failed conversion
    status.
52. A stored price whose conversion status names a failure is not a price
    in the currency requested, and SHALL NOT be served from the store in
    answer to any later request for a record's price in a currency — USD
    when the request names none — whatever currency that request names,
    whether the request comes from the per-record pricing path, from a
    rollup of prices, or from spec 0210's dashboard; the price SHALL be
    computed again, so that a request made after a fixing dated on or
    before the computation date has become available — for instance after
    an explicit exchange-rate refresh — receives the converted price rather
    than the earlier failure. This applies equally to a stored price
    written before this requirement took effect, whose amount is USD but
    whose stated currency is the one requested. A raw read of stored
    prices, which returns what the store holds and computes no price, is
    not such a request and MAY return a stored failure, since requirement
    51 already labels it truthfully.
53. A rollup of prices SHALL count a record whose price is not `unpriced`
    and whose currency conversion failed (requirement 51) in a separate
    `unconverted` tally, reported in that record's fidelity bucket and,
    when the rollup emits a combined total (requirement 33), in the
    combined total; that record's amount SHALL NOT enter any sum the rollup
    reports, and the record SHALL NOT be counted as a priced record or as a
    zero-cost record. The `unconverted` tally SHALL be distinct from the
    `uncaptured` and `unpriced` tallies of requirement 34, and SHALL be
    reported even when it is zero. A failed conversion SHALL NOT cause the
    rollup to fail as a whole, nor to withhold the sums of the records
    whose conversion succeeded.
54. In each fidelity bucket of a rollup of prices, every contributing
    record of kind `captured` SHALL be counted in exactly one of three
    tallies — priced, `unpriced`, or `unconverted` — so that the three sum
    to the bucket's record count; a record whose model identifier resolved
    to the `unpriced` marker SHALL be counted as `unpriced`, never as
    `unconverted`, since it carries no amount to convert; the priced tally
    SHALL count exactly the records whose amount entered the bucket's sum;
    and a record of kind `uncaptured` SHALL remain in the `uncaptured`
    tally and in none of the three.
55. The organization-facing documentation of requirement 42 SHALL state
    what a price whose conversion failed carries (its USD amount, labelled
    USD, and the failure status of requirement 51), that a rollup of prices
    counts such a record in its `unconverted` tally and never in a sum, and
    that the conversion is re-attempted on the next request rather than
    served from the store (requirement 52).
56. A continuous-integration suite SHALL verify, with no network access and
    against a pinned fixture price list and a fixed fixture exchange rate:
    that a price requested in a currency the fixture fixing does not list,
    and a price requested in a non-USD currency at a computation date on or
    before which no fixture fixing is available, each keep their USD amount
    labelled USD and carry the failure status of requirement 51, the first
    carrying the consulted fixture fixing's date and the second no fixing
    date; that a rollup of prices in such a currency, over a fixture period
    holding at least one priced `per-request` record and at least one
    priced `session-cumulative` session, reports no sum containing any of
    those records' amounts, counts each of them in its fidelity bucket's
    `unconverted` tally and in the combined total's, and satisfies
    requirement 54's partition in every bucket; that the
    `session-cumulative` bucket's `unconverted` count equals spec 0210's
    dashboard's for the same period, selection, currency, and price-list
    snapshot, both surfaces reading the same fixture fixings and each
    record's price carrying the same fixing date on both, as requirement 47
    requires; and that, once the missing fixture fixing is made available,
    a second request for the same record and currency receives the
    converted price rather than the stored failure, while a request in USD
    for a record whose stored price is a failure — on the per-record
    pricing path and in spec 0210's dashboard's USD view alike — receives a
    price carrying no failed conversion status and counts that record as
    priced, with an `unconverted` count of zero.

## Scenarios

**Scenario:** Primary price resolved from the pinned snapshot

```text
Given a usage record naming a model present verbatim in the pinned LiteLLM
      price-list snapshot identified by its commit SHA
When  a price is computed for that record
Then  the price is computed from that snapshot's own per-token fields, and
      the price carries the snapshot's commit SHA as provenance
```

**Scenario:** OpenRouter is never queried automatically

```text
Given a scheduled or background process computing prices for a batch of
      records
When  that process runs
Then  no request reaches OpenRouter's price-list endpoint, and any
      OpenRouter-sourced figure used for cross-checking was entered by a
      person rather than fetched by the process
```

**Scenario:** An org override takes precedence over the primary source

```text
Given the primary source prices a model at one rate and the org override
      table declares a different rate for the same model identifier
When  a price is computed for a record naming that model
Then  the computed price uses the org override table's rate, and carries
      provenance naming the org override table as its source
```

**Scenario:** Exact match resolves a model identifier

```text
Given a record's model identifier matches, after normalization, an
      identifier the pinned snapshot declares verbatim
When  the model-id resolution pipeline runs
Then  the price is computed from that exact entry, and the price names the
      exact-match step as the one that produced it
```

**Scenario:** An unresolvable model identifier receives the unpriced marker

```text
Given a record whose model identifier is Antigravity's automatic-selection
      placeholder
When  the model-id resolution pipeline runs
Then  the record's price is set to unpriced, and no fallback or heuristic
      guess is substituted for that marker
```

**Scenario:** A family fallback price is flagged

```text
Given a record's model identifier has no exact match, no alias resolution,
      and no org override, but shares a recognized family with a priced
      entry
When  the model-id resolution pipeline runs
Then  the price is computed from that family's entry, and the resulting
      price is visibly flagged as a family fallback wherever it is
      displayed or exported
```

**Scenario:** Tiered cache-write pricing is applied

```text
Given a record reporting a 1-hour cache write for a model whose pinned
      entry exposes both a 5-minute and a 1-hour cache-write field
When  the price is computed
Then  the 1-hour field's rate is used, not the 5-minute field's rate
```

**Scenario:** An unrepresentable storage cost is flagged, not omitted

```text
Given a record for a model whose vendor bills a per-hour cache-storage cost
      that the pinned primary source's schema exposes no field for
When  the price is computed
Then  the computed price carries a declared under-estimate flag naming the
      unrepresented cost, and the cost itself is not silently treated as
      zero
```

**Scenario:** A current-billing Copilot record is priced from first-party
figures

```text
Given a Copilot CLI record from a current-billing account, and the CLI's
      own usage-output file reporting a per-token price for that record's
      model and instant
When  the price is computed
Then  the CLI's own first-party figure is used, not the pinned primary
      source
```

**Scenario:** A legacy premium-request price carries a caveat

```text
Given a Copilot CLI record from a legacy annual premium-request plan
When  the price is computed
Then  the price is computed from the pinned primary source's reference
      figures, and carries a prominent caveat naming it a legacy-plan
      reference price
```

**Scenario:** A non-USD price is converted at the most recent fixing on or
before the computation date

```text
Given a computation date that falls on a day the European Central Bank
      publishes no fixing
When  a price is converted to a non-USD currency
Then  the conversion uses the most recent fixing dated on or before the
      computation date, not a fixing dated after it
```

**Scenario:** Every computed price carries its three timestamps

```text
Given any computed price
When  the price is inspected
Then  it carries the price-list snapshot identity, the fixing date used
      when converted, and the computation instant in UTC
```

**Scenario:** A period price never mixes two snapshots

```text
Given a period whose records were previously priced under an older
      price-list snapshot, and the primary source has since been refreshed
When  the period's total price is recomputed
Then  every record's price in that total is computed from the same, single
      price-list snapshot, and no total sums prices computed from two
      different snapshots
```

**Scenario:** A mixed-fidelity rollup is marked, not silently summed

```text
Given a rollup period containing per-request priced records and
      session-cumulative priced records for the same task
When  the rollup computes a total
Then  the total carries a mixed marker naming both fidelities, the
      session-cumulative records contribute only their last snapshot's
      price, and no cumulative price is summed record-by-record
```

**Scenario:** Uncaptured and unpriced records are counted separately, never
as zero

```text
Given a rollup period containing a priced record, an uncaptured record, and
      a record whose model identifier resolved to unpriced
When  the rollup is computed
Then  the priced record contributes its price, and the uncaptured and
      unpriced records are each counted in a separate tally rather than
      contributing a zero to the price total
```

**Scenario:** A stored price never modifies its source record

```text
Given a usage record already written to the journal
When  a price is computed and stored for that record
Then  the journal entry for the record is unchanged, and the stored price
      lives in a location distinct from the record and the journal entry
```

**Scenario:** Pruning a period removes its stored prices with it

```text
Given a period holding both usage records and their stored computed prices
When  an explicit prune is requested for that period
Then  the period's stored prices are removed together with its usage
      records, and no automatic expiry removes a stored price on its own
```

**Scenario:** A straddling session is placed in the later period

```text
Given a session-cumulative session with a 700-token snapshot in the last
      hour of period P and a 900-token snapshot in the first hours of the
      following period P+1
When  a rollup of prices is computed over P, then over P+1
Then  the rollup over P receives nothing from that session, neither a
      price nor an unpriced count, and the rollup over P+1 counts that
      session once, at the price of its 900-token snapshot
```

**Scenario:** The periods sum to the whole

```text
Given a store holding a session-cumulative session whose snapshots all
      fall in period P, and a second session straddling the end of P into
      P+1, and no other record
When  a rollup of prices is computed over P, over P+1, and over each
      session on its own, under the same price-list snapshot and currency
Then  the P and P+1 session-cumulative contributions sum to the two
      session-scoped contributions, each session counted exactly once,
      and each period's figure equals the dashboard's figure for that
      period
```

**Scenario:** Pruning the later period moves the straddling session back

```text
Given the store of the previous scenario, whose rollup over P counts only
      the session lying wholly inside P
When  an explicit prune of P+1 removes the straddling session's 900-token
      snapshot and the rollup over P is computed again
Then  the rollup over P also counts the straddling session, at the price
      of its 700-token snapshot, now its last surviving snapshot, and no
      earlier figure for P is reported in its place
```

**Scenario:** The selection applies before the choice, the period after it

```text
Given a session-cumulative session with a 400-token snapshot in period P
      attributed to task A, and a 600-token snapshot in period P+1 that
      an attribution-ledger entry scoped to P+1 attributes to task B
When  a rollup of prices is computed for task A over P, and for task B
      over P+1
Then  the rollup for task A over P counts that session at the price of
      its 400-token snapshot, the last snapshot task A's selection admits,
      and the rollup for task B over P+1 counts it at the price of its
      600-token snapshot; the snapshot task A's selection does not admit
      never supersedes one it does
```

**Scenario:** A period holding only a superseded snapshot receives nothing

```text
Given a session-cumulative session whose last snapshot resolved to the
      unpriced marker and falls in period P+1, and whose earlier, priced
      snapshot falls in period P
When  a rollup of prices is computed over P
Then  P reports neither a price nor an unpriced count for that session, and
      the session's unpriced count appears only in the rollup over P+1
```

**Scenario:** A failed conversion is tallied apart, not summed

```text
Given a period holding two priced per-request records, the first whose
      price converts to EUR and the second whose conversion to EUR fails
When  a rollup of prices over that period is computed in EUR
Then  the per-request bucket's sum is the first record's EUR amount alone,
      its priced count is 1, its unconverted count is 1, its unpriced count
      is 0, and the second record's USD amount appears in no sum
```

**Scenario:** A failed conversion is labelled with the currency it is in

```text
Given a captured record priced at 0.42 USD from the pinned price list
When  its price is requested in a currency the fixing lists no rate for
Then  the price states an amount of 0.42 in USD, carries a conversion
      status naming the missing currency, carries as its own fixing date
      (requirement 27) the date of the fixing it consulted, and states no
      other currency as the denomination of its amount
```

**Scenario:** A stored failure is not served after the fixing arrives

```text
Given a record whose EUR price was stored after its conversion failed
      because no fixing dated on or before the computation date was
      available to the computation
When  an explicit exchange-rate refresh makes such a fixing available and
      the record's EUR price is requested again
Then  the conversion is re-attempted and the request receives a price in
      EUR carrying the European Central Bank as its rate of record, not the
      stored failure
```

**Scenario:** A USD rollup never counts a record as unconverted

```text
Given a record whose stored price is a failed conversion to EUR
When  a rollup of prices over its period is computed in USD
Then  the record is counted as priced, its USD amount enters the USD sum,
      and every bucket's unconverted count is 0
```

## Out of scope

- The dashboard and tracked-asset navigation surface — seam (f), issue
  #1173.
- Attribution semantics themselves — the declaration channel and its
  precedence, the retroactive attribution ledger, and the per-fidelity
  rollup rule's own definition — seam (d), issue #1171; this specification
  consumes that per-fidelity rollup rule for price aggregation only
  (requirements 32 through 34).
- Invoicing, budget alerts, or any spend-limit enforcement.
- Vendor billing reconciliation — verifying a computed price against an
  actual vendor invoice or account statement.
- Any change to MemPalace itself, or to the storage or mirroring behavior
  defined by spec 0207.
- Any change to the usage record contract defined by spec 0205, including
  the prohibition on a price field within a record (spec 0205 requirement
  15).
- A written permission request to OpenRouter for automated, scheduled
  access, and any change to the primary source that request's outcome
  might warrant; pursuing it is independent of this specification, and
  switching the primary source on a granted permission is an adapter
  change, not a change to this specification's contract.
- Historical backfill of prices for usage records captured before this
  specification's implementation lands.
- The concrete file format, directory layout, or query interface of the
  stored-price artifact of requirements 35 through 37; this specification
  constrains only its observable behavior.
- Any change to the four CLIs' own behavior, output format, or billing
  display.
- Rollups not scoped to a period — a rollup for a session, a task-handoff
  key, or an external asset reference — are unchanged by requirements 43
  through 50; they keep consuming spec 0208's per-fidelity rollup over the
  records that selection names.
- The placement of `per-request` records, `run-total` records, and
  `uncaptured` records is unchanged: each is counted in the period holding
  its own `timing.requestInstant`.
- The ordering requirement 45 states is the one the storage contract's
  per-fidelity rollup already applies; spec 0208 names the last snapshot
  (requirements 20 and 22) without stating an ordering, and requirement 45
  makes it normative for price rollups without changing which snapshot any
  existing rollup designates.
- The rollup is not required to report, in any form, the USD amounts of
  the records it counts as `unconverted`; requirement 53 forbids only their
  entry into a sum the rollup reports.
- How a fidelity bucket holding no priced record renders its sum.
- Agreement with spec 0210's dashboard for `per-request` and `run-total`
  records stays outside requirement 47, which covers the `session-cumulative`
  records only.
- The conversion rule itself — the rate of record, the most-recent-fixing-
  on-or-before rule, and the set of convertible currencies (requirements 22
  through 26); requirements 51 through 56 state only what a failed
  conversion yields and how a rollup counts it.

## Open questions

(none)

## Price source alternatives (informative)

This section is informative and non-normative — it records why the primary
source of requirements 1 through 9 was chosen over two alternatives the
epic's research digest identified, so a future reader does not re-litigate
a choice already made. The owner approved the primary-source decision
recorded here at the `user-validate` gate (logbook comment on issue #1172,
"Price-source decision: option B", approved without annotation).

**Rejected — OpenRouter's public price list as the primary, automatically
refreshed source.** OpenRouter's Terms of Service, section 7 (Prohibited
Conduct), verified against the live page, bans:

> "software, devices, scripts, robots or any other means or processes (such
> as crawlers, browser plugins, add-ons or any other automated technology)
> to scrape or copy any information on the Site or the Services"

with no carve-out for the public, unauthenticated `/api/v1/models`
endpoint. A scheduled or unattended poll of that endpoint is exposed to a
literal reading of that clause even though the endpoint is documented and
requires no key; requirement 5 above keeps every use of OpenRouter manual
and human-initiated for exactly this reason.

**Rejected — manually committing periodic OpenRouter snapshots into the
repository.** This shares the same Terms-of-Service exposure as the first
alternative for the one-time copy, and additionally grows stale as soon as
it is committed, with no mechanism to keep a committed snapshot current; it
was judged grey and stale-prone rather than a durable primary source.

**Not rejected, deferred.** A written request for permission to poll
OpenRouter automatically may be pursued independently of this
specification. If granted, switching the primary source to OpenRouter is an
adapter change against the contract this specification defines, not a
change to the contract itself.

**Resolved at the content gate — prune reconciliation with spec 0207.**
Requirement 37 asks the explicit period-scoped prune to remove a period's
stored prices, while spec 0207's requirements 18 through 20 name only
journal entries and their mirrored drawers. The owner settled the
reconciliation at the `user-validate` gate (approved without annotation):
a **delta-spec of spec 0207** (`0207-delta-01`) extends the prune to the
derived stores that later seams declare; it is opened at the PLAN stage of
this specification and merges before its implementation starts. The
implementation realizing this specification does not extend spec 0207's
prune behavior without that delta.
