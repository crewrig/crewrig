---
id: "0047"
slug: ci-capability-reference
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 371
version: 1.3.0
---

# CI capability reference contract

## Intent

The realization of multi-engine CI/CD parity needs one agreed description
of what the project's continuous-integration actually does, independent of
any engine, before either engine's pipeline can be derived or checked.
After this change, every continuous-integration capability the project
relies on is enumerated once in a single platform-neutral reference — one
entry per job, each with a stable identity, the conditions that trigger it
drawn from a fixed neutral vocabulary, and a mark saying whether it is
portable across engines or specific to one — accompanied by a normative
description of the reference's own shape so that a candidate reference can
be judged valid or invalid and a further engine can be added later by
describing only its mapping.

## Requirements

1. The reference SHALL enumerate each continuous-integration capability of
   the project as a single unit at the granularity of one job, identified
   by a stable identifier that is unique across the reference. A capability
   remains the unit of the reference and of the GitLab job; on GitHub it SHALL
   be realized either as one job or as one named step of a grouped job, the
   step carrying `name: <capability id>`.
2. Each capability SHALL declare its triggering conditions drawn from a
   fixed neutral vocabulary comprising: push, pull-or-merge request, tag,
   scheduled, and manual.
3. The neutral triggering vocabulary SHALL admit the portable filters that
   qualify a trigger — branch set, path set, and tag pattern — as
   normalized attributes of that trigger.
4. Each capability SHALL carry a mark stating whether it is portable across
   engines or specific to a single engine.
5. Every capability marked engine-specific SHALL carry an exception that
   names the engine and states evidence that the mechanism has no faithful
   equivalent on the other supported engines; a bot-mention trigger (an
   issue or review comment) SHALL be treated as engine-specific, never as
   portable.
6. Each capability SHALL expose a stable traceability identifier by which a
   job in any engine's pipeline can be attributed unambiguously to exactly
   one capability.
7. The reference SHALL be accompanied by a normative description of its own
   shape, against which a candidate reference can be judged valid, and which
   allows a further engine to be supported by describing only that engine's
   mapping of the capabilities — without altering any capability definition.
8. The reference SHALL be able to describe every portable
   continuous-integration capability currently present in the project's
   pipeline.
9. The reference and its format description SHALL ship as part of the
   framework's core layer delivered to adopting organisations.

10. Each capability marked portable SHALL declare the business invocation
    command that realizes the job — the work the job performs, distinct from
    any engine-specific setup boilerplate (checkout, runtime setup) — such
    that a supported engine's pipeline for that capability can be derived
    from the reference alone, with no other source.
11. A capability marked engine-specific SHALL NOT be required to declare an
    invocation command; its body remains hand-authored under its
    evidence-backed exception.
12. Each capability marked portable SHALL declare its engine-agnostic
    execution requirements — the runtime and version, the additional tools,
    and the source-history depth needed to run its invocation command — such
    that a supported engine's pipeline for that capability can be derived
    from the reference alone. The execution requirements describe the need,
    not the mechanism: the engine-specific setup boilerplate that satisfies
    them is produced by the derivation, never stored in the reference.

## Scenarios

**Scenario:** A portable capability is described and resolves

```text
Given the reference enumerates a portable capability with a stable
      identifier and a trigger taken from the neutral vocabulary
When the reference is judged against its format description
Then the capability is accepted as valid, its identifier and trigger
     resolve, and any pipeline job bearing that traceability identifier
     attributes to exactly that capability
```

**Scenario:** A trigger outside the neutral vocabulary is rejected

```text
Given a capability declares a triggering condition that is not part of the
      neutral vocabulary
When the reference is judged against its format description
Then it is rejected, naming the unrecognized trigger
```

**Scenario:** An engine-specific capability without evidence is rejected

```text
Given a capability is marked engine-specific but carries no exception or no
      evidence that the mechanism lacks a faithful equivalent
When the reference is judged against its format description
Then it is rejected, requiring the evidence before the capability is
     accepted as a known exception
```

**Scenario:** A missing or duplicated identifier is rejected

```text
Given two capabilities share one identifier, or a capability has none
When the reference is judged against its format description
Then it is rejected, because the traceability identifier must be present
     and unique
```

**Scenario:** A portable capability yields an executable job

```text
Given a portable capability declares its invocation command
When a supported engine's pipeline for that capability is derived from the
     reference
Then the derived job runs that command wrapped in the engine's setup
     boilerplate, using no source other than the reference
```

**Scenario:** A portable capability missing its command is rejected

```text
Given a capability is marked portable but declares no invocation command
When the reference is judged against its format description
Then it is rejected, requiring the command before the capability is
     accepted as portable
```

**Scenario:** A portable capability's execution need is satisfied per engine

```text
Given a portable capability declares an execution requirement (a runtime
      version, a tool, a history depth)
When a supported engine's pipeline for that capability is derived from the
     reference
Then the derived job sets up that engine's boilerplate satisfying the
     declared requirement, with no execution need taken from any source
     other than the reference
```

**Scenario:** A portable capability missing a needed execution requirement is rejected

```text
Given a portable capability whose invocation command needs a runtime or
      tool that the capability does not declare as an execution requirement
When the reference is judged against its format description
Then it is rejected, requiring the execution requirement before the
     capability is accepted as derivable
```

## Out of scope

- Deriving either engine's pipeline from the reference — that is sub-spec B
  (`#372`).
- The divergence (drift) check across reference and engines — that is
  sub-spec C (`#373`).
- The knowledge skill and configuration/parity agents — that is sub-spec D
  (`#374`).
- Executing any pipeline on a live engine.
- The serialization format and the exact key and annotation syntax of the
  reference and the traceability identifier — those are design choices for
  this sub-spec's PLAN stage, recorded in its architecture decision record.
- The mechanism by which the new top-level `ci/` location is registered for
  delivery to adopters (the core-layer manifest edits) — an implementation
  detail of realizing Requirement 9, owned by the PLAN and implementation
  stages. `ci/` is a new location; there are no pre-existing reference
  instances to migrate.

## Open questions

- _None. The capability granularity (one job), the neutral trigger
  vocabulary with portable filters, the bot-mention exception, and the
  core-layer delivery are all resolved._
