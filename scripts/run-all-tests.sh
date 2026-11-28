#!/usr/bin/env bash
# Runs every automated suite and stores the REAL output under reports/testing/ (used as submission evidence).
# Requires: Postgres test DB up, stack running for e2e (scripts/dev-up.ps1). Usage: bash scripts/run-all-tests.sh [--skip-e2e]
set -u
cd "$(dirname "$0")/.."
OUT=reports/testing; mkdir -p "$OUT"
stamp() { date -u +"%Y-%m-%dT%H:%M:%SZ"; }
echo "started $(stamp)" > "$OUT/summary.txt"

run() { # name, command...
  local name=$1; shift
  { echo "# $name — started $(stamp)"; echo "# command: $*"; "$@" 2>&1; echo "# exit code: $?"; echo "# finished $(stamp)"; } > "$OUT/$name.txt"
  echo "$name: $(grep -E '^# exit code' "$OUT/$name.txt")" >> "$OUT/summary.txt"
}

export VITE_CONFIG_NATIVE_IGNORE_WARNING=true
run api-vitest          npx vitest run --root apps/api --reporter=verbose
run python-grading      python -m pytest apps/grading -v -s
(cd apps/analytics && run_dir=1 python -m pytest -v -s > "../../$OUT/python-analytics.txt" 2>&1; echo "# exit code: $?" >> "../../$OUT/python-analytics.txt")
echo "python-analytics: $(grep -E '^# exit code' $OUT/python-analytics.txt)" >> "$OUT/summary.txt"
run web-unit            npx vitest run --root apps/web --reporter=verbose
run typecheck-api       npx tsc --noEmit -p apps/api
run typecheck-web       npx tsc --noEmit -p apps/web
run openapi-sync        npx vitest run --root apps/api tests/api-docs.test.ts
if [ "${1:-}" != "--skip-e2e" ]; then
  (cd apps/web && npx playwright test --reporter=list > "../../$OUT/e2e-playwright.txt" 2>&1; echo "# exit code: $?" >> "../../$OUT/e2e-playwright.txt")
  echo "e2e-playwright: $(grep -E '^# exit code' $OUT/e2e-playwright.txt)" >> "$OUT/summary.txt"
fi
echo "finished $(stamp)" >> "$OUT/summary.txt"; cat "$OUT/summary.txt"
