# Relay workflow reference

## Phases and gates

| Phase | Command | Exit gate |
|---|---|---|
| Intake | `state init <feature-dir>` | informed clickable questions answered |
| Spec draft | `state spec-draft` | short, testable `spec.md` written with Spec Kit |
| Spec check, only large or risky specs | `state evidence --kind review --check spec ...` | findings fixed, questions are blockers |
| Blocked | `state block --kind product\|access\|dependency --reason "..."` | every blocker resolved with decision + rationale (`state resolve-blocker`) |
| Plan/tasks | `state plan-ready` (after Spec Kit `plan.md`, `tasks.md`) | tasks ordered and testable; refused if a file is missing or a spec check is due |
| Plan check, always | `state evidence --kind review --check plan ...` | recorded for the current files and not failed |
| Approval of spec and plan | `state approve --by <user>` | explicit user approval only; no open blockers; plan check done |
| Small correction of an approved file | `state amend`, then with `--by`, `--reason` and `--confirm` | the user approved exactly this diff; a new review covers it |
| Changes requested, any time before `done`; resolve open blockers first | `state request-changes --note "..."` | back to the spec draft: revise, `plan-ready`, checks, approval |
| Implementation | `state start-implement` | refused without approval, with open blockers or if an approved file changed |
| Implementation work | `state evidence --kind test\|command\|file\|diff ...` | real files read, tests executed, evidence recorded |
| Review | `state submit-review` (needs evidence), then `state review --verdict pass\|needs_fix` | PASS → `validated`; max 2 rounds then `escalated` |
| Pull request, after the review passed | `state evidence --kind pull-request --url <link> ...` | link recorded, or a deviation with its reason; never merged |
| Definition of Done | `state dod <feature-dir>` | approved files unchanged, tasks checked, verification evidence, review PASS, report, pull request, no blockers |
| Done | `state finish <feature-dir>` | only with complete DoD |
| Escalated | second needs-fix, or `state escalate --reason "..."` | the user's decision, recorded with `state resolve-blocker` |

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
- `plan-ready`, `approve` and `start-implement` fail with `blocked` while any
  blocker is open.

## Approval request

The user approves once, for spec and plan together. Ask after the plan check,
in the user's language, and keep it to one screen. Plain words, no internal
terms; leave out what does not apply, but never a risk.

```md
## Approval: <feature>

**Goal:** <one or two sentences: what will work afterwards, and for whom>

**Will be built**
- <behavior the user can see or check>

**Will not be built**
- <what stays out, so nobody expects it>

**Tasks**
| # | Task | Model |
|---|---|---|
| T001 | <result in plain words> | <implementer model> |

Afterwards <reviewer model> reviews the code independently.

**Checks:** <plan check: result and what was fixed; spec check: result, or why it was not needed>
**Assumptions:** <recorded technical defaults that matter to the user>
**Risks:** <what could go wrong or is hard to undo, and how the plan handles it>

Files: `specs/001-slug/spec.md`, `plan.md`, `tasks.md`

If you approve, I build, test and get the review without further questions, push
the branch and open a pull request. I do not merge it.
```

Take the models from `route --role implementer` and `route --role reviewer`,
using the effective one. Group the tasks if there are more than about ten. Offer
two options: **Approve** and **Request changes**.

**As an Orca worker** the user does not see your chat. Put the whole request
into the question, then end the turn:

```sh
orca orchestration ask --question "<approval request>" --options "Approve,Request changes"
```

Orca wakes you with the answer; continue from there without another prompt. Only
the user's own decision counts, also when the coordinator passes it on. If the
answer does not say that the user decided, ask back.

### What the approval covers

`state approve` stores a hash of `spec.md`, `plan.md` and `tasks.md`. Ticking
tasks off (`[ ]` to `[x]`) does not count as a change; everything else does, also
new tasks, for example from `speckit-converge`. After a change, `start-implement`,
`evidence`, `submit-review`, `review` and `finish` fail with `approval_required`
and name the file. Then restore the approved content, use `state amend` for a small
correction once the build has started, or, for every other change:

1. `state request-changes --note "..."`, also in the middle of the build.
2. Revise the spec or the plan and untick every task that has to be done again,
   then `state plan-ready`.
3. Repeat the plan check if one of the three files changed, and the spec check if
   there was one and `spec.md` changed. The commands refuse an outdated check.
4. Ask for the approval again and say first what changed.

Tests, report, pull request and reviews from before the change stay in the log but
no longer count, and the review rounds start at zero. If a pull request is already
open, update it and record its link again.

### Small corrections

Only for a change that leaves scope, behavior and data model as they are, for
example a wrong path or an example value. If in doubt, use `state request-changes`.

1. Commit the approved files right after the approval; the diff comes from the git
   history. Rewrite history only after the correction is confirmed.
2. Edit the file and run `state amend specs/001-slug`. It prints the diff and a code
   that is valid only for this diff, and records nothing.
3. Show the user the whole diff, say why it is needed, and ask as in "Approval request".
4. Only after their approval, record who approved it and why, without repeating a
   private value. Never approve it yourself: the command cannot tell who decided, so
   that would be a false entry.

```sh
node scripts/relay.mjs state amend specs/001-slug --by "<user>" --reason "Example value replaced" --confirm <code>
```

Evidence and review rounds stay; only failed reviews count towards the limit. The run goes back to `implementing`, because the
independent review has to cover the final files; tell the reviewer what was amended.

### Runs from an older version

Older `state.json` files keep working, nothing needs to be converted:

| Phase in the file | How it goes on |
|---|---|
| `implementing`, `reviewing`, `validated` | continues under the old approval, without the content lock; `finish` asks for the pull request |
| `spec_approved` (plan not written) | `plan-ready`, plan check, then approve spec and plan together |
| `planned` | a recorded plan check counts; approve spec and plan together, then start |
| `escalated` | record the user's decision with `resolve-blocker`; it returns to the phase found in the history |
| `done` | unchanged |

## Checks with fresh context

The author of a spec overlooks what only the chat explains. Two checks read the
files without that chat. They run as a separate `claude` process with Sonnet 5.6,
started from the project root; `<skill>` is the folder of `SKILL.md`.

```sh
fresh_check() {
  claude -p --model claude-sonnet-5-6 --effort high --safe-mode --restricted \
    --strict-mcp-config --no-session-persistence "$@"
}

# Spec check: before plan-ready. No tools, it sees only spec.md.
fresh_check --tools "" --system-prompt-file <skill>/references/check-spec.md < specs/001-slug/spec.md

# Plan check: after plan-ready, before the approval. Can only read, only in the project.
fresh_check --tools "Read,Grep,Glob" --system-prompt-file <skill>/references/check-plan.md \
  "Feature: specs/001-slug. Implementer: <model>, input limit <n> tokens."
```

- **Spec check:** only for large or risky specs (criteria in `SKILL.md`). Show
  the user its result in the approval request, or say why the check was not
  needed.
- **Plan check:** always. `approve` fails with `check_required` until it is
  recorded, and again if a file changed after it. Take the implementer from `route --role implementer` and the
  limit from its provider, for a local model `limit.input` in the OpenCode
  config.
- Verify findings against the files. Fix clear ones; turn each `question` into
  `state block --kind product`. The checker does not know earlier decisions; if
  it asks about one, write that decision into the file.
- **Repeated check:** commit the files before you change them, and give the checker
  the diff and the earlier decisions:

```sh
changes() { echo "Changes since the last check:"; git diff <commit of that check> -- "$@"; echo "Earlier decisions:"; cat specs/001-slug/blockers.md; }

# Spec check: { cat specs/001-slug/spec.md; changes specs/001-slug/spec.md; } | fresh_check ... as above
# Plan check: append $(changes specs/001-slug/{spec,plan,tasks}.md) to the prompt above
```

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

If a check fails twice, a product blocker opens: the user decides. Carry the
decision out, then ask for the approval; another run is refused with
`check_limit`. After `state request-changes` the count starts again; use it only for a change the user
wants, not to get another run.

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
- `state finish` and `state dod` require report evidence (kind `report`) and the
  pull request (kind `pull-request`).

Anti-hallucination rules for every role:

1. Read the actual code/state before changing or judging anything.
2. Never invent files, APIs, commands or test output.
3. Every claim includes evidence: file/line, executed command, test result or diff.
4. Run tests/checks for real and report failures; never say "should work".
5. If uncertain: read it, run it, or record a blocker — never guess.

## Accepting a task

1. Go through the tests the brief requires, one by one: does the test exist, and does
   it check the same input, the same value and as strictly as the brief says? Green
   checks and the worker's report do not answer that.
2. A missing or weakened check is a reason to return the task, also if the code is
   right. Send a small brief that names only the deviating points.
3. Run the checks yourself, then tick the task off.

**Time limit:** `route --role implementer` shows `limits.maxTaskMinutes` if it is set.
In Orca, wait in the background for the worker or the limit:

```sh
orca orchestration check --peek --wait --types worker_done,escalation --timeout-ms $((<minutes> * 60000))
```

It does not take the message out of the inbox. After every wake-up run a normal
`check` and compare the dispatch ID, so that an earlier task does not count for this one.
If the limit comes first, stop the worker (`orca orchestration worker-stop --dispatch
<id>`), commit what is there as work in progress, and give the task with this state
to a stronger model, by default the coordinator's. Name it in the final report.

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

## After an escalation

The run stands still in `escalated` until the user has decided. Show the findings
of both reviews, what was tried, and two or three options with your
recommendation. Then record what the user decided and why:

```sh
node scripts/relay.mjs state resolve-blocker specs/001-slug \
  --decision "Drop the footer, fix only the header" --rationale "User: the footer is not needed in v1"
```

- After two failed reviews the run returns to `implementing` with two new review
  rounds; after `state escalate` it returns to the phase it came from and
  keeps the count.
- The approval stays valid. If the decision changes the spec, the plan or the
  tasks, run `state request-changes` next.
- Findings and decision stay in `state.json` and `blockers.md`.
- Never record a decision the user did not make. The command cannot tell the
  difference, so an own decision here would be a false entry.

## Pull request

The last step before `finish`, only possible once the review passed:

1. Commit exactly the reviewed state on the feature branch.
2. Check what leaves the machine: no secrets, no private data, no unrelated files.
3. Push the branch and open the pull request, for example with `gh pr create`.
   Description: goal, what changed, test evidence, review verdict, assumptions.
4. Record the link. Merge requests on other hosts count too.
5. If a push hook or a check of the pull request fails and the code has to change:
   `state start-implement` again, fix, record evidence, new review. The approval
   stays valid, the recorded link too. Do this before `finish`; if checks are still
   running then, say so in the final report.

```sh
node scripts/relay.mjs state evidence specs/001-slug --kind pull-request \
  --summary "CSV export" --url https://github.com/acme/shop/pull/7
```

If a pull request is impossible, because the project has no remote or its host has
none, record a deviation. The summary is the reason, and the final report names it:

```sh
node scripts/relay.mjs state evidence specs/001-slug --kind pull-request \
  --status deviation --summary "The project has no remote; the work is on branch 001-slug"
```

Missing access or a failed push is not a deviation: record an `access` blocker.
Never merge and never enable auto-merge, whatever the state of the checks. After
`finish`, commit and push `state.json` and `blockers.md` too.

## Autonomous completion and resume

After approval, continue on your own until the pull request is open and the
Definition of Done is complete. Diagnose and fix failures yourself. Interrupt the
user only for an open product decision, missing access, an outside dependency, or
after two failed reviews. Do not ask whether to continue and do not ask for
confirmation of progress.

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

1. `approval_current` — spec, plan and tasks are still what the user approved.
2. `tasks_complete` — every `- [ ]`/`- [x]` checklist item in `tasks.md` is `[x]`.
3. `verification_evidence` — at least one `test`/`command` evidence entry with
   status `pass` or `deviation` (documented deviation).
4. `independent_review` — last review verdict is `pass`.
5. `report_recorded` — evidence kind `report` recorded.
6. `pull_request` — link recorded, or status `deviation` with the reason.
7. `no_open_blockers` — zero open blockers.

`state finish` fails with `dod_incomplete` listing every failing check. Only a
passing `finish` moves the workflow to `done`.

## Brief templates

### Planner brief

```md
Role: planner (strong model)
Feature: specs/001-slug/spec.md (excerpt below)
Question: <specific decision or risk>
Constraints: <stack, compatibility, budget, deadlines>
Tasks: at most 4 exact tests each, otherwise split. Decide known edge cases here, not in the build. Invent example values, never copy measured ones.
Relevant context: <file paths + short excerpts; read the actual code before deciding>
Deliver: decisions with evidence (file paths), risks, open questions (max ~15 lines). Do not guess.
```

### Implementer brief

```md
Role: implementer (cheap model)
Spec: <the relevant section, pasted>
Task: T012 (from tasks.md)
Read only: <paths>. Open no other files and do not search the web. If something is missing, stop and report it.
Change only: <paths>
Edge cases, already decided: <case: expected result>
Tests: <numbered; name, input, exact expected result>. Do not weaken or leave out any. If one cannot be met, report which and why.
Run: <commands>
Report: files changed, commands with actual results, deviations, assumptions. No claim without evidence.
When done, run this command in your shell. It is not a tool; ending without it counts as failure:
orca orchestration send --from <your session ID> --type worker_done --task-id <task ID> --dispatch-id <dispatch ID> --outcome <succeeded, or failed if you could not finish> --subject '<status>' --body '<report>'
The same command with your three IDs filled in is at the top of this chat. Copy it from there completely and adjust only outcome, subject and body.
```

Orca assigns the IDs when the worker starts, so the brief itself cannot contain them.
Outside Orca, leave out the last three lines.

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
Pull request: <link, not merged> | <or: none, because ...>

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
