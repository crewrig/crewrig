## PLAN — issue #91 (no spec, ADR-0024)

### Approach

The ticket asks for a p95 latency of the search endpoint under 200 ms. We add a cache in front of the index, then rewrite the ranking step, and both should make the endpoint much faster.

### Steps

1. Edit `search/cache.ts` to add an in-process cache of 1,000 entries.
2. Edit `search/rank.ts` to replace the ranking loop by a heap.
3. Edit `search/index.ts` to load the index in parallel.

### Blast radius

- `search/`, no public contract. Build outputs: none.

### Alternatives considered and rejected

- A shared Redis cache: a new datastore for one endpoint.

### Rollback strategy

Revert the commits; the cache holds no state that outlives the process.
