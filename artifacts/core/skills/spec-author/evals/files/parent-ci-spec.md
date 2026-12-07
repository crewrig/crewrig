---
id: "0061"
slug: ci-gate-layout
status: approved
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 90
version: 1.0.0
---

# Gate group layout

## Intent

Maintainers can see which checks gate a pull request and which run after merge.

## Requirements

1. **R1.** The gate group SHALL run 14 jobs, one per gate capability.
2. **R2.** The gate jobs SHALL finish before any job of another group starts.

## Scenarios

### Happy path

- **Given** a pull request,
- **When** the staged layout runs,
- **Then** the 14 gate jobs finish before any other group starts.

## Out of scope

- The content of each job.

## Open questions

(none)
