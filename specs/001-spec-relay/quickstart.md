# Quickstart

```sh
# 1. Verify the repository offline (no model calls)
./scripts/verify.sh

# 2. Install the skill into your project
node skills/spec-relay/scripts/relay.mjs install --harness all --scope project

# 3. Initialize Spec Kit with Claude, Codex and OpenCode integrations
node skills/spec-relay/scripts/relay.mjs speckit-init

# 4. Detect host and choose a preset/harness
node skills/spec-relay/scripts/relay.mjs detect
node skills/spec-relay/scripts/relay.mjs setup --preset opencode-orca
node skills/spec-relay/scripts/relay.mjs config set --harness orca

# 5. Check routing (host resolution, execution mode, effective model)
node skills/spec-relay/scripts/relay.mjs route --role planner --json
node skills/spec-relay/scripts/relay.mjs route --role implementer --json

# 6. Optional: Orca panel
orca plugin inspect orca-plugin --json
orca plugin install orca-plugin --approve <fingerprint>
orca plugin open local.spec-relay --panel config
```

Try the full workflow offline:

```sh
node skills/spec-relay/scripts/relay.mjs smoke --json
```

Drive a feature state through every gate. `spec.md`, `plan.md` and `tasks.md` must
exist before `plan-ready`, and all tasks must be ticked off before `finish`:

```sh
relay state init specs/001-demo
relay state spec-draft specs/001-demo
relay state block specs/001-demo --kind product --reason "CSV or PDF?"
relay state resolve-blocker specs/001-demo --decision "CSV" --rationale "User confirmed CSV for v1"
relay state plan-ready specs/001-demo
relay state evidence specs/001-demo --kind review --check plan --status pass --summary "no findings"
relay state approve specs/001-demo --by user
relay state start-implement specs/001-demo
relay state evidence specs/001-demo --kind test --summary "unit tests" \
  --command "node --test tests/*.test.mjs" --result "32 passed" --status pass
relay state submit-review specs/001-demo
relay state review specs/001-demo --verdict pass
relay state evidence specs/001-demo --kind pull-request --summary "Demo" --url https://github.com/acme/shop/pull/7
relay state evidence specs/001-demo --kind report --summary "Final report: result, evidence, assumptions, open points"
relay state dod specs/001-demo --tasks specs/001-demo/tasks.md
relay state finish specs/001-demo --tasks specs/001-demo/tasks.md
```

After a restart/compaction, continue with `relay state show specs/001-demo`.
