# Contract: relay.mjs CLI

Invocation: `node skills/spec-relay/scripts/relay.mjs <command> [options]`.
All commands accept `--json` and emit `{ ok: true, ... }` or
`{ ok: false, error: { code, message, details? } }`; failures exit with code 1.

| Command | Options | Output highlights |
|---|---|---|
| `detect` | — | `detection`, `host` (configured/host/source/capabilities/warnings), `suggestedPreset`, `commands`, `config` paths/effectivePreset/configuredHarness |
| `presets` | — | `presets[]` (incl. `harness: auto`, roles, limits) |
| `models` | `--harness <claude\|codex\|opencode>` | `result[harness] = { source: orca\|catalog, models[] }` |
| `config show` | `--config <p> --project-dir <d>` | effective `config`, `preset`, `sources`, `paths` |
| `config path` | `--config <p>` | `globalPath`, `projectPath` |
| `config set` | `--preset`, `--harness auto\|claude\|codex\|opencode\|orca`, `--strong-{harness,model,reasoning}`, `--fast-*`, `--<role>-{harness,model,reasoning}`, `--max-review-rounds`, `--max-task-minutes`, `--scope global\|project`, `--config`, `--project-dir` | `path`, `config` |
| `config import` | `--file <f> --scope --config --project-dir` | imports complete or partial JSON |
| `config validate` | `--file <f>` | `partial`, `config` |
| `route` | `--role <planner\|implementer\|reviewer\|coordinator>` | `host` (HostInfo), `route { role, harness, model, reasoning, execution { mode, targetHarness, model, reasoning, command, requested?, notes }, effective, maxTaskMinutes?, launch, notes }` |
| `state init` | `<feature-dir> [--feature <name>] [--max-review-rounds <n>]` | writes `state.json` + `blockers.md` |
| `state show` | `<feature-dir>` | `status`, `state`, `paths {state, blockers}` |
| `state spec-draft` / `plan-ready` / `approve --by` / `request-changes --note` / `start-implement` / `submit-review` / `review --verdict pass\|needs_fix [--note]` | `<feature-dir>` | `result`, `status` |
| `state amend` | `<feature-dir>`, then `--by <name> --reason <text> --confirm <code>` | without options `changed[]`, `diff`, `confirm`, nothing recorded; with them `result`, `status` |
| `state block` | `<feature-dir> --kind product\|access\|dependency\|technical --reason <text>` | technical → assumption; others → blocked |
| `state resolve-blocker` | `<feature-dir> [--id B1] --decision <text> --rationale <text>` | resolves blocker; resumes after last open blocker |
| `state assume` | `<feature-dir> --text <text> [--kind]` | appends assumption |
| `state evidence` | `<feature-dir> --kind test\|command\|file\|diff\|review\|report\|pull-request --summary <text>` plus `--command --result --status` (test/command), `--files a,b` (file/diff), `--check spec\|plan --status` (review), `--url` or `--status deviation` (pull-request), `--path` | appends evidence `En` |
| `state dod` | `<feature-dir> [--tasks <tasks.md>]` | `dod { ok, checks[], tasks }` (defaults to `<feature-dir>/tasks.md`) |
| `state finish` | `<feature-dir> [--tasks <tasks.md>]` | evaluates DoD and transitions validated → done or `dod_incomplete` |
| `state escalate` | `<feature-dir> --reason <text>` | phase escalated; `state resolve-blocker` records the user's decision and resumes |
| `state event` | `<feature-dir> --event <type> [--payload <json>]` | generic transition |
| `smoke` | `--preset <name>` | offline mock dry run, `scenarios[]`, `route` |
| `setup` | `--preset <name> --harness <auto\|...> --scope global\|project --with-speckit --project-dir --config` | writes config, optionally initializes Spec Kit |
| `speckit-init` | `--dir <dir> --harnesses <csv> --dry-run --specify-bin` | idempotent Spec Kit + integrations |
| `install` | `--harness all\|csv --scope project\|user --dir <dir> [--no-agents]` | copies skill folders; writes four OpenCode agents with host-preset fallback for non-opencode roles |

Error codes include `config_invalid`, `unknown_preset`, `unknown_flag`,
`unknown_command`, `missing_flag`, `invalid_flag`, `invalid_scope`,
`invalid_payload`, `unknown_role`, `unknown_harness`, `approval_required`, `confirmation_required`, `approved_text_missing`, `diff_failed`,
`blocked`, `check_required`, `check_limit`, `files_missing`, `evidence_required`, `dod_incomplete`, `invalid_transition`,
`invalid_event`, `state_missing`, `state_exists`, `speckit_missing`,
`speckit_failed`, `skill_missing`.
