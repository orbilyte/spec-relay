#!/usr/bin/env bash
# Offline verification for spec-relay. No paid LLM calls, no network required.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "==> Node tests (config, presets, host resolution, routing, adapters, state machine, CLI, docs)"
node --test tests/*.test.mjs

echo "==> Mock dry run (relay smoke)"
node skills/spec-relay/scripts/relay.mjs smoke --json >"$TMP_DIR/smoke.json"
node -e "const r=require('$TMP_DIR/smoke.json'); if(!r.ok) process.exit(1); console.log('   ok: ' + r.scenarios.length + ' scenarios, preset ' + r.preset)"

echo "==> Spec and docs presence"
for f in specs/001-spec-relay/spec.md specs/001-spec-relay/plan.md specs/001-spec-relay/tasks.md skills/spec-relay/SKILL.md README.md LICENSE; do
  test -s "$f" || { echo "missing or empty: $f" >&2; exit 1; }
done
echo "   ok"

if command -v orca >/dev/null 2>&1; then
  echo "==> Orca plugin validate"
  orca plugin validate orca-plugin --json >"$TMP_DIR/validate.json"
  node -e "const r=require('$TMP_DIR/validate.json'); if(!r.ok){console.error(JSON.stringify(r.error)); process.exit(1)}; console.log('   ok: ' + r.result.plugin.pluginKey + ' v' + r.result.plugin.version)"

  echo "==> Orca plugin tests"
  if ! orca plugin test orca-plugin --json >"$TMP_DIR/test.log" 2>&1; then
    cat "$TMP_DIR/test.log"
    exit 1
  fi
  if ! grep -q '"ok": true' "$TMP_DIR/test.log"; then
    cat "$TMP_DIR/test.log"
    exit 1
  fi
  echo "   ok: plugin tests green"

  echo "==> Orca plugin check (panel render scenarios, isolated config path)"
  if ! SPEC_RELAY_CONFIG="$TMP_DIR/missing-config.json" orca plugin check orca-plugin --json >"$TMP_DIR/check.json" 2>&1; then
    cat "$TMP_DIR/check.json"
    exit 1
  fi
  node -e "const r=require('$TMP_DIR/check.json'); if(!r.ok){console.error(JSON.stringify(r.error)); process.exit(1)}; const panels=r.result.panels||[]; if(!panels.length){console.error('no panels rendered'); process.exit(1)}; console.log('   ok: ' + panels.length + ' panel scenario(s) rendered')"
else
  echo "==> orca not found; skipping Orca plugin validate/test/check"
fi

echo "All checks passed."
