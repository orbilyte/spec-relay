# Data Model: Spec Relay

## RelayConfig (config file / plugin storage)

```json
{
  "version": 1,
  "preset": "claude | opencode-orca | codex",
  "harness": "auto | claude | codex | opencode | orca",
  "roles": {
    "planner":     { "harness": "claude|opencode|codex|mock", "model": "string", "reasoning": "string" },
    "reviewer":    { "harness": "...", "model": "...", "reasoning": "..." },
    "implementer": { "harness": "...", "model": "...", "reasoning": "..." },
    "coordinator": { "harness": "...", "model": "...", "reasoning": "..." }
  },
  "limits": { "maxReviewRounds": 2, "maxTaskMinutes": 30 }
}
```

`maxTaskMinutes` is optional; only `qwen4-local` sets it.

- Validation: allowed top-level keys (`$schema`, `version`, `preset`,
  `harness`, `roles`, `limits`); `harness` must be one of
  `auto|claude|codex|opencode|orca`; role harness one of
  `claude|opencode|codex|mock`; unknown keys/presets/empty model/reasoning or
  invalid `maxReviewRounds` fail `config_invalid`.
- Partial docs (global/project overrides) may omit most fields (`harness` is
  optional, default `auto` after normalization).
- Precedence: preset base < global roles/limits/harness < project overrides. A
  project setting `preset` starts from a clean preset (global tweaks ignored).

## HostInfo (`lib/host.mjs`)

`{ configured, host, source, fallbackFrom, detection, availableHarnesses,
commands, capabilities, warnings }`

- `source`: `config` | `detected` | `installed-fallback` | `safe-fallback`.
- `host`: `claude | codex | opencode | orca | unknown`.
- `capabilities`: `{ questions, questionTool, clickableQuestions, subagents,
  subagentMode, crossHarness, workerHarnesses }`.
- `unknown` safe fallback: numbered text questions, no subagents, current
  session only.

## RoleRoute (`lib/router.mjs`)

Output of `routeRole`/`route --role`:

- configured assignment: `role`, `harness`, `model`, `reasoning`, `notes`;
- `host` summary;
- `effective { harness, model, reasoning, mode }`;
- `execution { mode, executable, targetHarness, model, reasoning, command,
  requested?, notes }`; `mode` is one of `orca-worker`, `claude-subagent`,
  `opencode-subagent`, `codex-process`, `host-fallback`, `current-session`,
  `mock`;
- `launch { orcaWorkerStart, cli }`, `subagent`.

## RelayState (`specs/<feature>/state.json`)

| Field | Type | Meaning |
|---|---|---|
| `version` | `1` | State schema version |
| `feature` | string | Feature name |
| `phase` | enum | `intake`, `spec_draft`, `planned`, `implementing`, `reviewing`, `validated`, `blocked`, `escalated`, `done`; `spec_approved` only in state files of older versions |
| `previousPhase` | string \| null | Phase to resume to after blockers or an escalation are resolved |
| `specRevisions` | number | Count of `request_changes` events |
| `reviewRounds` | number | Review verdicts recorded |
| `maxReviewRounds` | number | Default 2, configurable 1–10 |
| `approvedAt`, `approvedBy` | string \| null | Explicit approval of spec and plan |
| `approvedFiles` | `{ file: sha256 }` \| null | Approved content of `spec.md`, `plan.md` and `tasks.md` (task checkboxes ignored); missing in state files of older versions |
| `amendments[]` | `{ at, by, reason, files }` | Small corrections the user confirmed after the approval |
| `evidenceFrom` | number | Index of the first evidence entry since the last requested change; earlier entries stay in the log but no longer count |
| `assumptions[]` | `{ text, kind, at }` | Technical defaults (`technical-default` for technical blocks) |
| `blockers[]` | `{ id, kind, reason, status: open\|resolved, decision, rationale, at, resolvedAt? }` | Product/access/dependency blockers and escalations (`escalation`); resolved entries carry decision + rationale |
| `evidence[]` | `{ id, kind, summary, command?, result?, status?, check?, content?, files?, path?, url?, at }` | Kinds: `test`, `command`, `file`, `diff`, `review`, `report`, `pull-request`; test/command require command+result+status; file/diff require files; review with `check` (`spec` or `plan`) requires status and stores the checked `content` as hashes; pull-request requires `url`, or status `deviation` with the reason as summary |
| `reviews[]` | `{ round, verdict: pass\|needs_fix, note, at }` | Review history (`note` required for needs_fix) |
| `history[]` | `{ at, event, phase, note? }` | Audit trail |

### State transitions

| Event | From | To | Notes |
|---|---|---|---|
| `spec_draft` | intake | spec_draft | after intake questions |
| `request_changes` | spec_draft, planned, implementing, reviewing, validated | spec_draft | increments `specRevisions`; clears the approval, resets `reviewRounds` and sets `evidenceFrom` |
| `block` technical | any active | unchanged | records an assumption |
| `block` product/access/dependency | any active | blocked | stores `previousPhase`; creates blocker `Bn` |
| `resolve_blocker` | blocked, escalated | unchanged or previousPhase | requires decision + rationale; `id` needed if several open; resumes when last resolved; resets `reviewRounds` if the review limit was reached |
| `plan_ready` | spec_draft | planned | fails `blocked` with open blockers, `files_missing` without spec, plan or tasks, `check_required` after a failed or outdated spec check |
| `approve_spec` | planned | planned | fails `blocked` with open blockers, `check_required` without a plan check of the current files or with an outdated spec check; records approval and content |
| `amend_approval` | implementing, reviewing, validated | implementing | needs `by`, `reason` and `confirm` (code of the current diff, else `confirmation_required`); updates `approvedFiles`, keeps evidence, reviews and `reviewRounds` |
| `start_implementation` | planned, validated | implementing | from `validated` it resets `reviewRounds`, so a new review is due; fails `approval_required` without approval or if an approved file changed, `blocked` with open blockers |
| `add_assumption` | any active | unchanged | appends assumption |
| `add_evidence` | any active | unchanged | validates evidence kind-specific fields; a check only in `spec_draft` (`spec`) or `planned` (`spec`, `plan`), also while blocked from there; a second `fail` since the last requested change moves to blocked, after that `check_limit`; `pull-request` only in `validated` |
| `submit_review` | implementing | reviewing | fails `evidence_required` without test/command/file/diff evidence |
| `review_result` pass | reviewing | validated | requires verification evidence (test/command pass or deviation) |
| `review_result` needs_fix | reviewing | implementing, or escalated once `maxReviewRounds` reviews failed | requires findings note; the escalation opens a blocker with the findings |
| `finish` | validated | done | requires full DoD; else `dod_incomplete` |
| `escalate` | any active | escalated | stores `previousPhase` and opens a blocker with the reason |

From `implementing` on, `add_evidence`, `submit_review`, `review_result` and
`finish` fail with `approval_required` if an approved file changed.

`escalated` only accepts `resolve_blocker`; the terminal phase `done` rejects every transition with
`invalid_transition`. Unknown events fail with `invalid_event`.

## Definition of Done (`evaluateDefinitionOfDone`)

Checks: `approval_current` (approved, and the files are unchanged), `tasks_complete` (checklist in `tasks.md` all `[x]`, at least one task),
`verification_evidence` (test/command with status `pass|deviation`),
`independent_review` (last verdict `pass`, and not back in the build since), `report_recorded` (evidence kind
`report`), `pull_request` (link or documented deviation), `no_open_blockers`. `{ ok, checks[], tasks }`.

## blockers.md

Human-readable mirror regenerated on every save: blockers table (`ID | Kind |
Status | Reason | Decision | Rationale | Opened | Resolved`) plus recorded
assumptions table. `state.json` is authoritative; `blockers.md` documents
status, decision and rationale for the user/reviewer.

## Orca plugin IPC

- Request `config.load` → `{ config, source: 'file'|'storage'|'default', path }`
- Request `config.save` with `{ config }` → `{ saved, path, config, error? }`
- Plugin storage key: `config` (RelayConfig incl. optional `harness`).
- Shared file path: `SPEC_RELAY_CONFIG` if set, else
  `$XDG_CONFIG_HOME/spec-relay/config.json` or
  `~/.config/spec-relay/config.json`.
