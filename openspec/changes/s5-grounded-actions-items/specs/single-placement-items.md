# Spec: Single-Placement Item, Container & Observation Authority (S5-B / S5-C)

1. Every active `Item` instance has exactly one row in `item_placements` (`actor_held` | `place_surface` | `container_object` | `consumed`).
2. `reserve`, `release`, `observe`, `take`, `place`, `use:read` MUST run inside short SQLite transactions verifying `expectedFactToken`, item/placement/container revisions, capacity, acyclicity, and actor permissions.
3. `item_observations` tracks `(actorId, targetRef)` independently as `unknown | observed | stale`. Container/place mutations advance revision and invalidate prior observations to `stale`.
4. `obj:short-story-book` migrates idempotently via default `dryRun: true` mapping into a single canonical item instance (`item:short-story-book`), leaving `obj:short-story-book` as a read-only projection.
