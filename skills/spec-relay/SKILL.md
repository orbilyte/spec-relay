---
name: spec-relay
description: >-
  Run feature work in relay mode with Spec Kit as the default spec engine:
  inspect context briefly, ask clarifying questions, write a short testable
  spec and a checked plan, get one explicit approval for both, then implement
  autonomously with a cheap model, verify with evidence and an independent
  strong-model review, and open a pull request. Finished only when the
  Definition of Done is complete. Works as a generic agent skill in Claude,
  Codex, OpenCode and Orca.
license: MIT
metadata:
  version: "0.2.0"
---

# Spec Relay

Spec Relay splits feature work across model roles while always finishing with a
verified result. Spec Kit is the concrete default engine for spec/plan/tasks;
the workflow itself is harness-neutral and uses only the capabilities the
current host actually has.

- **Coordinator / implementer (cheap, fast):** asks informed questions, writes
  briefs, implements tasks, runs tests/checks, records evidence, fixes findings.
- **Planner (strong):** hard design, spec and risk decisions.
- **Reviewer (strong):** independently checks the actual implementation and
  evidence against the acceptance criteria: **PASS** or **NEEDS_FIX**.

All roles and the execution harness come from one config
(`~/.config/spec-relay/config.json`, overridden by `.spec-relay.json`). Scripts
live beside this file in `scripts/`; run them with `node scripts/relay.mjs ...`
(no dependencies, no paid calls). Details: `references/`.

## Start: resolve host, config and engine

1. `node scripts/relay.mjs detect --json` and `route --role planner --json`.
   - `harness` in config is `auto` (detect running host, then installed CLIs,
     then safe unknown fallback) or an explicit `claude | codex | opencode | orca`.
   - Each role also has its own `harness`, `model` and `reasoning`.
   - Never claim capabilities the host lacks: outside Orca only the running
     harness can be used; roles configured for another harness fall back to the
     host preset model (`execution.mode: host-fallback`). Orca may launch
     Claude, Codex or OpenCode workers via `orca orchestration worker-start`.
   - No subagents/question tool available: continue in the current session with
     numbered options; do not pretend a worker was started.
2. If no config exists or the user wants other models, follow the setup flow
   in `references/config-and-presets.md`: propose the detected preset, ask with
   the host question adapter, then `setup --preset
   <claude|opencode-orca|codex|qwen4-local>
   [--harness ...]` or `config set ...`. Orca users can use the Spec Relay
   plugin panel (`references/orca-plugin.md`).
3. Ensure Spec Kit is initialized: `node scripts/relay.mjs speckit-init`.
4. Install this skill/agents if needed: `node scripts/relay.mjs install --harness all --scope project`.
5. **Resume after restart/compaction:** find the feature and run
   `node scripts/relay.mjs state show specs/<nnn>-<slug>`. Continue from the
   recorded phase; never restart from scratch or forget recorded evidence.

## Workflow (binding gates)

State is durable and machine-readable in `specs/<nnn>-<slug>/state.json`;
blockers and assumptions are mirrored in `specs/<nnn>-<slug>/blockers.md`.
Drive it with `state ...`: `init`, `spec-draft`, `block`, `resolve-blocker`,
`plan-ready`, `approve`, `amend`, `request-changes`, `start-implement`,
`evidence`, `submit-review`, `review`, `dod`, `finish`, `escalate`.

The user is asked twice at most in a normal run: the questions at the start and
one approval of spec and plan. Everything after that runs without them.

### 1. Feature intake with clickable questions

- Read only the minimal relevant context first so questions are informed.
- Ask **clickable questions** via the host adapter (`references/harness-adapters.md`):
  Claude `AskUserQuestion`, OpenCode `question`, Orca `orca orchestration ask
  --options` or item questions (`--ask/--option`) when available; Codex/unknown
  uses numbered options in text. If a tool is disabled, use the numbered fallback.
- Clarify scope, behavior, exceptions, acceptance criteria and open product
  decisions. Never silently assume a product decision.

### 2. Spec, plan, blocker gate and one approval

- Create the feature with Spec Kit (`.specify/scripts/bash/create-new-feature.sh`
  and `spec-template.md`, or the installed Spec Kit command):
  `specs/<nnn>-<slug>/spec.md`, short, checkable, testable (Given/When/Then).
- `state init specs/<nnn>-<slug>`, then `state spec-draft`. Record technical,
  reversible defaults as assumptions:
  `state block --kind technical --reason "..."`.
- **Blocker gate:** collect real blockers before the approval — missing
  access/credentials, unclear product decisions, dependencies, contradictory
  requirements. Record each with `state block --kind product|access|dependency
  --reason "..."` and clarify them with the user. Resolve with a decision and
  rationale: `state resolve-blocker --decision "..." --rationale "..."`.
  `state.json` and `blockers.md` keep open/resolved status, decision and
  rationale. **No implementation starts while any blocker is open**; only
  technical reversible defaults may continue as documented assumptions.
- Use the strong planner for hard decisions; pass only spec excerpts/context.
- **Spec check** for large or risky specs only (new data model, permissions,
  stopping processes, deleting files): a fresh Sonnet 5.6 context reads just
  `spec.md`. Commands and rules: `references/workflow.md`, "Checks with fresh context".
- Do not present the spec on its own. Generate `plan.md` and `tasks.md` with
  Spec Kit: at most 4 exact tests per task, known edge cases decided. Then `state plan-ready`.
- **Plan check, always:** a fresh read-only Sonnet 5.6 context judges whether the
  implementer model can do every task as written and within its context. Record
  it as described there; without it `state approve` is refused.
- **Present spec and plan together, once, and wait for explicit approval.** Use
  the short template in `references/workflow.md`, "Approval request", in the
  user's language. Do not write code yet. Approval: `state approve --by <user>`.
  As an Orca worker, ask with `orca orchestration ask --options`, end the turn
  and continue on your own when the answer arrives.
- Changes: `state request-changes --note "..."`, revise spec or plan, then
  `plan-ready`, the checks that are due again, and a new approval.
- **The approval holds for exactly this content** of `spec.md`, `plan.md` and
  `tasks.md`; commit them. After any change except ticking tasks off, every later
  step refuses with `approval_required`. Never edit them on your own. For a correction
  that leaves scope, behavior and data model alone, show the user the diff of `state amend`;
  only they can approve it, never you (`references/workflow.md`, "Small corrections").

### 3. Autonomous implementation with evidence

- `state start-implement` right after the approval, on a feature branch, never
  on the default branch.
- Work autonomously until the pull request is open and the Definition of Done is
  verified. Diagnose and fix failures yourself; never ask for routine decisions,
  progress or permission to continue. **Interrupt only for** an open product
  decision, missing access, an outside dependency, or after two failed reviews.
- One task or small bundle per fresh subagent/worker context where the host
  supports it (`references/harness-adapters.md`), with the implementer brief from
  `references/workflow.md`. No giant logs. If `route --role implementer` shows a time
  limit, stop the task when it is reached and hand it to a stronger model.
- **Accept a task only** after comparing every required test with the brief, point by
  point. Return it if a check is missing or weaker (`references/workflow.md`, "Accepting a task").
- **Evidence, not claims:** read the actual code before editing. Never invent
  files, APIs, commands or test results. Every claim in a plan, task report or
  final report needs evidence: file/line, executed command, test result or diff.
  Run tests/checks for real and report failures too; never say "should work".
  If unsure: read, run, or mark a blocker — do not guess.
- Record evidence as you go:
  `state evidence --kind test --summary "..." --command "..." --result "..." --status pass|fail|deviation`
  (also `command`, `file` with `--files`, `diff`, `review`, `report`).

### 4. Independent validation and bounded review loop

- `state submit-review` requires recorded test/command/file/diff evidence.
- The strong reviewer checks the **actual implementation**, not just the
  implementer's summary: inspect the diff and relevant files, compare against
  the spec acceptance criteria and evidence, and re-run relevant checks itself
  (or sample them) where possible.
- Verdict format: `Verdict: PASS` or `Verdict: NEEDS_FIX` plus concrete,
  file-referenced findings with evidence. `NEEDS_FIX` requires findings; the
  implementer fixes, records new evidence and resubmits. Maximum **2 review
  rounds** (`limits.maxReviewRounds`); a second needs-fix escalates to the user
  with concrete points. Only their decision resumes the run, never your own:
  `state resolve-blocker` (`references/workflow.md`, "After an escalation").
- `state review --verdict pass|needs_fix [--note "..."]`; a pass moves to
  `validated` and requires test/command evidence with status pass or deviation.

### 5. Pull request, Definition of Done and final report

- **After the review passed,** push the reviewed state and open the pull request
  (`gh pr create`, or what the project's host uses). Record the link:
  `state evidence --kind pull-request --summary "..." --url <link>`.
- No pull request possible, code that still has to change, or failing CI:
  `references/workflow.md`, "Pull request". Never skip this step silently.
- **Never merge,** and never turn on auto-merge. Merging is the user's step.
- Write the final report and record it:
  `state evidence --kind report --summary "..."`.
- Verify DoD with `state dod specs/<nnn>-<slug>`; finish only when complete:
  `state finish specs/<nnn>-<slug>` (reads `tasks.md`). DoD checks:
  1. all Spec Kit tasks in `tasks.md` are checked `[x]`,
  2. verification evidence exists (test/command status `pass` or documented `deviation`),
  3. independent review verdict is `PASS`,
  4. report evidence is recorded,
  5. the pull request link or a documented deviation is recorded,
  6. the approved files are unchanged and no blocker is open.
- Only `finish` moves to `done`. Push the final `state.json` and `blockers.md` to
  the pull request, then send one short final report: pull request link, result,
  evidence (test command/result, spec/tasks files), assumptions, open points and
  the reviewer verdict (template in `references/workflow.md`).

## Hard rules

- No approval of spec and plan, no code; no start with an open blocker.
- A changed spec, plan or task list needs a new approval.
- Every run ends with a pull request or a documented deviation. Never merge.
- Never hide a product decision; record technical defaults as assumptions.
- No claim without evidence; run checks for real; do not trust the implementer's
  summary during review.
- Strong model only for planning, real blocker decisions and review.
- Max 2 review rounds, then escalate. Autonomous until DoD verified.
- Progress lives in `state.json`/`blockers.md`; resume from them after a restart.
- Never put secrets/API keys in config files, prompts, logs or commits.
- Tests/CI must not require paid LLM calls (`relay smoke` is the offline dry run).

## References

- `references/workflow.md` — phases, blocker/evidence commands, briefs, DoD, report.
- `references/config-and-presets.md` — schema (`harness`, roles), presets, OpenRouter, CLI.
- `references/harness-adapters.md` — host resolution, adapters, execution modes, limits.
- `references/spec-kit.md` — Spec Kit engine installation and multi-harness setup.
- `references/orca-plugin.md` — Orca panel, install/approve, fallback export.
