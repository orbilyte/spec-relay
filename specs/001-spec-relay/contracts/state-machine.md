# Contract: Workflow State Machine

Module: `skills/spec-relay/scripts/lib/state.mjs`

- `createState(feature, { maxReviewRounds = 2, now }) -> state`
- `transition(state, { type, payload? }, { now, documents } = {}) -> { state, result }`
  (pure, never mutates the input; `documents` is the current text of `spec.md`,
  `plan.md` and `tasks.md`, see `readDocuments(dir)`)
- `evaluateDefinitionOfDone(state, { documents }) -> { ok, checks, tasks }`
- `previewAmendment(dir, state, documents) -> { changed, diff, confirm }` reads the
  approved text from the git history and records nothing
- `loadState(dir)`, `saveState(dir, state)` use `<dir>/state.json` and mirror
  `<dir>/blockers.md` (`renderBlockersMarkdown`)
- Errors are `RelayError` with `code`:
  - `approval_required` — `start_implementation` without recorded approval, or this
    and every later step after an approved file changed
  - `confirmation_required` — `amend_approval` without the code of the current diff
  - `approved_text_missing` — `previewAmendment` cannot find an approved file in the git history
  - `diff_failed` — git could not show the diff for `previewAmendment`
  - `blocked` — `plan_ready`, `approve_spec` or `start_implementation` with
    open blockers
  - `check_required` — `approve_spec` without a plan check, or a check that failed
    or whose files changed since (also `plan_ready` for the spec check and
    `start_implementation` after a failed plan check)
  - `check_limit` — another run after a check failed twice since the last requested change
  - `files_missing` — `plan_ready` or `approve_spec` without spec, plan or tasks
  - `evidence_required` — `submit_review` without reviewable evidence or a
    `pass` verdict without test/command evidence status pass/deviation
  - `dod_incomplete` — `finish` with any failing DoD check (details list checks)
  - `invalid_transition` — event not allowed in current/terminal phase
  - `invalid_event`, `invalid_payload` — malformed event, evidence, blocker
    resolution (decision/rationale required), verdict or needs_fix findings
  - `state_missing`, `state_invalid` — file problems

Invariants (covered by `tests/state.test.mjs` and `relay smoke`):

1. No path reaches `implementing` from `intake`/`spec_draft` without
   `plan_ready`, a plan check, `approve_spec` for the current files and zero open
   blockers.
2. A blocker cannot be resolved without a non-empty decision and rationale; the
   workflow resumes only after the last open blocker is resolved; `blockers.md`
   mirrors status/decision/rationale and technical assumptions.
3. A needs-fix review requires findings, returns to `implementing` while
   fewer than `maxReviewRounds` reviews failed since the rounds last started; the
   one that reaches the limit goes to `escalated`.
4. A pass review moves to `validated`; only `finish` with a complete DoD
   (approved files unchanged, tasks.md all checked, verification evidence, review
   pass, report evidence, pull request or documented deviation, no open blockers)
   moves to `done`.
5. `done` is terminal. `escalated` accepts only `resolve_blocker` with decision and
   rationale and returns to `implementing` after failed reviews, otherwise to the
   phase before `escalate`; approval and earlier findings stay.
6. `state.json` is durable: save/load mid-workflow preserves phase, approval,
   blockers, assumptions, evidence, reviews and history.
7. `request_changes` clears the approval; earlier evidence no longer counts.
8. `amend_approval` binds the approval to the current files only with name, reason and
   the code of the shown diff. Evidence, reviews and rounds stay; it returns to
   `implementing`, and only a review after it counts for the Definition of Done.
9. State files of older versions load: a running build continues, a build that has
   not started needs the approval of spec and plan.
