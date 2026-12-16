# Spec: Grounded Actions & Unified Exit Gate (S5-A)

1. `CommitmentSpec` MUST capture structured `requiredActionId`, optional `targetLocationId`, optional `targetItemId`, optional `targetContainerId`, local `targetDayDate`, time window, and `requiredEffects[]`.
2. Fulfillment matching MUST verify every entry in `requiredEffects` against authenticated `EffectEvidence` records produced inside `world-kernel.sqlite` transactions. `rest`, `no_action`, unrelated strolls, generic `interact`, or `note` text MUST NEVER fulfill an item/location commitment.
3. Same-day `action_commitment` additions MUST append/replan incrementally into existing `daily_plans` without overwriting completed steps or resetting task budgets.
4. Every user-visible surface (`sendPersonaChatMessage`, `web/world.ts`, `qqbot/world.ts`, `world-dispatch.ts`, `autonomous-life.ts`) MUST validate physical claims against fresh authorized kernel snapshots, committed events, and valid plans prior to first visible output or persistence.
