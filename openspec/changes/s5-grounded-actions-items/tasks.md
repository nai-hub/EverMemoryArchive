# S5 Tasks (Converged v2.8)

Implementation & G1 isolated verification checklist aligned with `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.8, `产品核心理念.md`, and `docs/project/S5_EXECUTION_PLAN.md` §12. No production enablement without separate rollout approval.

- [x] P01: Freeze OpenSpec & S5 contracts (`docs/contracts/s5/`)
- [x] P02: Read-only baseline, migration manifest, capacity sheet & runbook (`docs/operations/s5-baseline-migration-runbook.md`)
- [x] P03: Converged S5 G1 acceptance criteria (`docs/quality/s5-acceptance-plan.md`, `MAX_L2_MENU_OPTIONS=16`, decoupled from G2 host bounds)
- [x] A01: Structured `CommitmentSpec` / `EffectEvidence` / `requiredEffects` & anti-fake-fulfillment tests
- [x] A02: Same-turn `ActorIntent` / `ema world kernel` integration in Web & QQ chat turns
- [x] A03: Same-day incremental `daily_plans` append/replan, windowing, reschedule & race recovery
- [x] A04: Grounded `<KernelRealityManifest>` & D0/memory/journal distinction (talked vs committed)
- [x] A05: Unified outbound claim validator across Web, QQ, defer, idle, proactive share & daily journal
- [x] B01: `item_definitions`, `world_items`, `item_placements`, `world_containers`, `item_reservations`, `item_ledger` & idempotent `obj:short-story-book` migration
- [x] B02: Single-placement invariant, `reserve/release`, atomic `take/place/use:read` & dual-process race tests
- [x] C01: Actor-scoped `item_observations` (`unknown/observed/stale`) & permission-before-enumeration
- [x] C02: Composite book reading journey (propose -> accept/decline/later -> desk -> take -> carry -> balcony -> read -> place/keep -> next-day recall) & isolated E2E continuity chain
- [x] C03: Authorized UI/Route/Life Moment projection & SSE invalidation refetch
- [x] D01: `world_capabilities` & read-only source availability contract (fake market negative tests)
- [x] D02: Bounded `WorldEvolutionProposal` lifecycle & replay idempotency
- [x] H01–H06: Household foundation (`s5-household.ts`), 9 items / 3 slots, bounded L2 options (`MAX_L2_MENU_OPTIONS=16`), choice adapter & persistence
- [x] E-01/E-02/E-03 (G1): Local lighting causality, authorized reading progress & resumption, 2-virtual-day synthetic autonomous continuity
- [x] Unified Budget (G1): Cross-persona/system asset ledger attribution, image route & max unit cost guard, full-route dream precheck
- [ ] V01 (G1 Final Sign-off): Isolated migration dry-run/apply/rollback drill (`ema_ops`) + final independent QA G1 review (`ema_qa`)
- [ ] G2+ (Deferred post-S5 G1): Upstream Penguin host hard per-call token enforcement, sparse live-model E-03 sampling, and production rollout
