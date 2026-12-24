# Contract: Workflow State Machine

Module: `skills/spec-relay/scripts/lib/state.mjs`

- `createState(feature, { maxReviewRounds = 2, now }) -> state`
- `transition(state, { type, payload? }, { now } = {}) -> { state, result }`
  (pure, never mutates the input)
- `evaluateDefinitionOfDone(state, { tasksMarkdown }) -> { ok, checks, tasks }`
- `loadState(dir)`, `saveState(dir, state)` use `<dir>/state.json` and mirror
  `<dir>/blockers.md` (`renderBlockersMarkdown`)
- Errors are `RelayError` with `code`:
  - `approval_required` — `start_implementation` without recorded approval
  - `blocked` — `approve_spec`, `plan_ready` or `start_implementation` with
    open blockers
  - `check_required` — `start_implementation` without a plan check, or a failed
    check that was neither repeated nor decided by the user (also `approve_spec`)
  - `check_limit` — third run of the same check
  - `evidence_required` — `submit_review` without reviewable evidence or a
    `pass` verdict without test/command evidence status pass/deviation
  - `dod_incomplete` — `finish` with any failing DoD check (details list checks)
  - `invalid_transition` — event not allowed in current/terminal phase
  - `invalid_event`, `invalid_payload` — malformed event, evidence, blocker
    resolution (decision/rationale required), verdict or needs_fix findings
  - `state_missing`, `state_invalid` — file problems

Invariants (covered by `tests/state.test.mjs` and `relay smoke`):

1. No path reaches `implementing` from `intake`/`spec_draft` without
   `approve_spec` + `plan_ready`, a recorded plan check and zero open blockers.
2. A blocker cannot be resolved without a non-empty decision and rationale; the
   workflow resumes only after the last open blocker is resolved; `blockers.md`
   mirrors status/decision/rationale and technical assumptions.
3. A needs-fix review requires findings, returns to `implementing` while
   `reviewRounds < maxReviewRounds`; the review at `reviewRounds >= maxReviewRounds`
   goes to `escalated`.
4. A pass review moves to `validated`; only `finish` with a complete DoD
   (tasks.md all checked, verification evidence, review pass, report evidence,
   no open blockers) moves to `done`.
5. `done` and `escalated` are terminal for transitions.
6. `state.json` is durable: save/load mid-workflow preserves phase, approval,
   blockers, assumptions, evidence, reviews and history.
