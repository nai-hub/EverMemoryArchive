#!/usr/bin/env bash
# 从审计基线所在的工作区运行。仅使用本地锁定依赖和隔离夹具。
set -euo pipefail
cd "$(dirname "$0")/../../.."
sandbox=''
finish_audit() {
  local rc=$?
  trap - EXIT
  if [[ -n "$sandbox" ]] && ! rm -rf -- "$sandbox"; then
    printf 'temporary directory cleanup failed\n' >&2
    rc=1
  fi
  printf 'exit=%s\n' "$rc"
  exit "$rc"
}
trap finish_audit EXIT
manifest=docs/project/rebuild/02-审计基线.sha256
digest=dc971aee290cc60b98032aeb7d89580b43e7068f0f0ab181f938d48217ca6624
printf '%s  %s\n' "$digest" "$manifest" | sha256sum --check -
sha256sum --quiet --check "$manifest"
printf 'baseline=%s files=%s\n' "$digest" "$(wc -l < "$manifest")"
sandbox=$(mktemp -d /tmp/ema-phase2.XXXXXXXXXX)
mkdir "$sandbox/tmp"
run_isolated() {
  env -i PATH="$PATH" HOME="$sandbox" USERPROFILE="$sandbox" TMPDIR="$sandbox/tmp" \
    CI=true TZ=Asia/Shanghai EMA_LIVE_TEST=0 NO_COLOR=1 "$@"
}
cd EMA正式版
run_isolated node -v
for pkg in ema ema-world-qqbot use-ema; do
  run_isolated node_modules/.bin/tsc -p "packages/$pkg"
done
run_isolated node_modules/.bin/tsc -p packages/use-ema/tsconfig.ui.json --noEmit
(cd packages/ema && run_isolated ../../node_modules/.bin/vitest run --maxWorkers=2 --minWorkers=1 \
  tests/{activities,budget-autonomous,personal-memo,formal-multi-living,s5-a-acquisition,s5-a-grounded-commitments,s5-a-plan-fencing,s5-a-reading-facts,s5-a-shared-budget,s5-b-items,s5-c-book-journey,s5-d-sources,s5-e-reading,s5-household,s5-intent-goals}.spec.ts)
(cd packages/use-ema && run_isolated ../../node_modules/.bin/vitest run --maxWorkers=2 --minWorkers=1 \
  tests/{backup-export,decoupled-three-tier-life,formal-tool-life,life-display,m6-living,m7-cognition,memory-plan-fulfillment,persona-residence,qq-commitment-share,s5-a-channel-exit-gate,s5-bounded-text-transport,s5-c-routes,s5-e-continuity,s5-reading-lease,s5-unified-budget,thinking-level-ui,world-chance}.spec.ts)
run_isolated node ../docs/project/rebuild/02-隔离对照.mjs
