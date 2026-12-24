# Relay workflow reference

## Phases and gates

| Phase | Command | Exit gate |
|---|---|---|
| Intake | `state init <feature-dir>` | informed clickable questions answered |
| Spec draft | `state spec-draft` | short, testable `spec.md` written with Spec Kit |
| Spec check, only large or risky specs | `state evidence --kind review --check spec ...` | findings fixed, questions are blockers |
| Changes requested | `state request-changes --note "..."` | spec revised and presented again |
| Blocked | `state block --kind product\|access\|dependency --reason "..."` | every blocker resolved with decision + rationale (`state resolve-blocker`) |
| Spec approved | `state approve --by <user>` | explicit user approval only; no open blockers |
| Plan/tasks | `state plan-ready` (after Spec Kit `plan.md`, `tasks.md`) | tasks ordered and testable |
| Plan check, always | `state evidence --kind review --check plan ...` | recorded and not failed |
| Implementation | `state start-implement` | refused before approval, with open blockers or without the plan check |
| Implementation work | `state evidence --kind test\|command\|file\|diff ...` | real files read, tests executed, evidence recorded |
| Review | `state submit-review` (needs evidence), then `state review --verdict pass\|needs_fix` | PASS → `validated`; max 2 rounds then `escalated` |
| Definition of Done | `state dod <feature-dir>` | tasks checked, verification evidence, review PASS, report, no blockers |
| Done | `state finish <feature-dir>` | only with complete DoD |
| Escalated | second needs-fix, or `state escalate --reason "..."` | concrete blocker report to the user |

## Blocker gate

Before autonomous implementation starts, clarify all real blockers: missing
access or credentials, unclear product decisions, dependencies, contradictory
requirements.

```sh
node scripts/relay.mjs state block specs/001-slug --kind product --reason "Export PDF or CSV?"
node scripts/relay.mjs state resolve-blocker specs/001-slug \
  --decision "CSV only" --rationale "User confirmed CSV is the only required format for v1"
node scripts/relay.mjs state block specs/001-slug --kind technical --reason "Use Node built-in test runner"
```

- `blockers.md` mirrors every blocker with ID, kind, status (`open`/`resolved`),
  reason, decision, rationale and timestamps; `state.json` is authoritative.
- `resolve-blocker` requires both a non-empty decision and rationale. When the
  last open blocker is resolved, the workflow returns to its previous phase.
  With several open blockers pass `--id B1` etc.
- Purely technical, easily reversible defaults are recorded as assumptions via
  `--kind technical` (or `state assume --text "..."`) — they do not block.
- `approve`, `plan-ready` and `start-implement` fail with `blocked` while any
  blocker is open; `start-implement` also fails with `approval_required` before
  explicit approval.

## Checks with fresh context

The author of a spec overlooks what only the chat explains. Two checks read the
files without that chat. They run as a separate `claude` process with Sonnet 5.6,
started from the project root; `<skill>` is the folder of `SKILL.md`.

```sh
fresh_check() {
  claude -p --model claude-sonnet-5-6 --effort high --safe-mode --restricted \
    --strict-mcp-config --no-session-persistence "$@"
}

# Spec check: before presenting the spec. No tools, it sees only spec.md.
fresh_check --tools "" --system-prompt-file <skill>/references/check-spec.md < specs/001-slug/spec.md

# Plan check: after plan-ready, before start-implement. Can only read, only in the project.
fresh_check --tools "Read,Grep,Glob" --system-prompt-file <skill>/references/check-plan.md \
  "Feature: specs/001-slug. Implementer: <model>, input limit <n> tokens."
```

- **Spec check:** only for large or risky specs (criteria in `SKILL.md`). Show
  the user its summary of what gets built with the spec, or say why the check
  was not needed.
- **Plan check:** always. `start-implement` fails with `check_required` until it
  is recorded. Take the implementer from `route --role implementer` and the
  limit from its provider, for a local model `limit.input` in the OpenCode
  config.
- Verify findings against the files. Fix clear ones; turn each `question` into
  `state block --kind product`. The checker does not know earlier decisions; if
  it asks about one, write that decision into the file. After approval, change
  only `plan.md` and `tasks.md` on your own; a change to `spec.md` needs the
  user's decision through a product blocker.
- Then record one entry; the summary names the findings and what was done:

```sh
node scripts/relay.mjs state evidence specs/001-slug --kind review --check plan \
  --status pass --summary "Sonnet 5.6, fresh context: no findings"
```

| Status | Meaning | Next |
|---|---|---|
| `pass` | no findings | continue |
| `deviation` | small findings fixed, questions decided by the user | continue |
| `fail` | large changes needed | change the files, repeat the check once |

A second `fail` opens a product blocker: the user decides. Carry the decision
out before you continue; a third run is refused with `check_limit`.

On a Codex or OpenCode host outside Orca, or if `claude` does not work, use a
fresh read-only subagent of the current host with the same prompt file and name
its model in the summary. If that is not possible either, record an `access`
blocker; do not check your own plan.

## Evidence (no claims without proof)

```sh
node scripts/relay.mjs state evidence specs/001-slug --kind test \
  --summary "unit tests" --command "node --test tests/*.test.mjs" --result "32 passed" --status pass
node scripts/relay.mjs state evidence specs/001-slug --kind file --summary "src/app.ts implements FR-002" --files src/app.ts,src/util.ts
node scripts/relay.mjs state evidence specs/001-slug --kind diff --summary "Diff reviewed: 3 files" --files src/app.ts
node scripts/relay.mjs state evidence specs/001-slug --kind report --summary "Final report: result, evidence, assumptions, open points, verdict PASS"
```

- `test`/`command` require `--command`, `--result` and `--status pass|fail|deviation`.
- `file`/`diff` require a non-empty `--files` list.
- `submit-review` requires at least one test/command/file/diff entry; a `pass`
  review requires test/command evidence with status `pass` or `deviation`.
- `state finish` and `state dod` require report evidence (kind `report`).

Anti-hallucination rules for every role:

1. Read the actual code/state before changing or judging anything.
2. Never invent files, APIs, commands or test output.
3. Every claim includes evidence: file/line, executed command, test result or diff.
4. Run tests/checks for real and report failures; never say "should work".
5. If uncertain: read it, run it, or record a blocker — never guess.

## Independent review

The reviewer must not rely on the implementer's summary. It inspects the actual
diff and relevant files, compares them to the spec acceptance criteria and
evidence, and re-runs or samples the relevant checks where possible. Answer:

```
Verdict: PASS
```
or
```
Verdict: NEEDS_FIX
- tests/a.test.mjs:14: missing edge case for empty input (evidence: command output ...)
```

`state review --verdict needs_fix` requires `--note` with concrete,
file-related findings. The implementer fixes, records new evidence, and calls
`submit-review` again. Maximum 2 review rounds (configurable 1–10 via
`limits.maxReviewRounds`); the second needs-fix sets phase `escalated` and is
reported to the user with the findings.

## Autonomous completion and resume

After approval, continue on your own until the Definition of Done is complete.
Diagnose and fix failures; only real product/access/dependency blockers or the
exhausted review loop go back to the user. Keep the user interruptions to
milestone updates and real blockers.

Progress is persisted in `specs/<feature>/state.json` (phase, approval,
blockers, assumptions, evidence, reviews, history) and mirrored to
`blockers.md`. After context compaction, interruption or restart:

```sh
node scripts/relay.mjs state show specs/<feature>
node scripts/relay.mjs state dod specs/<feature>
```

Continue from the recorded phase and evidence; do not start over and do not
drop recorded assumptions/blockers/reviews.

## Definition of Done checklist (`state dod` / `state finish`)

1. `tasks_complete` — every `- [ ]`/`- [x]` checklist item in `tasks.md` is `[x]`.
2. `verification_evidence` — at least one `test`/`command` evidence entry with
   status `pass` or `deviation` (documented deviation).
3. `independent_review` — last review verdict is `pass`.
4. `report_recorded` — evidence kind `report` recorded.
5. `no_open_blockers` — zero open blockers.

`state finish` fails with `dod_incomplete` listing every failing check. Only a
passing `finish` moves the workflow to `done`.

## Brief templates

### Planner brief

```md
Role: planner (strong model)
Feature: specs/001-slug/spec.md (excerpt below)
Question: <specific decision or risk>
Constraints: <stack, compatibility, budget, deadlines>
Relevant context: <file paths + short excerpts; read the actual code before deciding>
Deliver: decisions with evidence (file paths), risks, open questions (max ~15 lines). Do not guess.
```

### Implementer brief

```md
Role: implementer/coordinator (cheap model)
Spec: specs/001-slug/spec.md (relevant section)
Tasks: T012, T013 (from tasks.md)
Relevant files: <paths> — read them before editing.
Tests to run: <commands>
Rules: do not expand scope; report files changed, commands + actual results, assumptions.
No claim without evidence; if unsure read/run or report a blocker.
```

### Reviewer brief

```md
Role: reviewer (strong model)
Spec acceptance criteria: <paste criteria>
Tasks claimed done: <list>
Implementer evidence: <pasted evidence IDs / summary, not full logs>
Inspect yourself: <diff/files to read, test commands to re-run or sample>
Answer:
Verdict: PASS | NEEDS_FIX
Findings (required for NEEDS_FIX): <file:line, problem, evidence>
```

## Final report template

```md
## Result
<what was built, short>

## Evidence
- `<test command>` → <pass/fail result> (evidence En in state.json)
- Spec: specs/001-slug/spec.md | Tasks: <done/total> | DoD: `state dod` complete

## Review
Verdict: PASS (round N/2) — <short reviewer summary with file references>

## Assumptions
- <recorded technical defaults / decisions>

## Open points
- <nothing, or escalated items with concrete blocker>
```
