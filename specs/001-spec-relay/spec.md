# Feature Specification: Spec Relay Skill Package

**Feature Branch**: `specs/001-spec-relay`

**Created**: 2026-12-16

**Status**: Implemented (dogfood spec for the initial release)

**Input**: Build an open-source generic agent skill **Spec Relay** (`spec-relay`) for reliable, verified feature work: informed clickable questions, Spec Kit spec/plan/tasks (default engine), blocker gate with explicit approval, autonomous cheap-model implementation with evidence, independent strong-model review (max 2 rounds), and Definition-of-Done finish backed by durable state. Works in Claude, Codex, OpenCode and Orca with auto/explicit harness selection, presets, custom OpenRouter models and an Orca configuration panel.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Gated relay workflow to verified completion (Priority: P1)

A developer describes a feature in Claude, OpenCode/Orca or Codex. The skill
briefly inspects relevant context, asks clickable clarifying questions, writes a
short testable Spec Kit spec, clarifies blockers in `blockers.md`, waits for
explicit approval, implements autonomously with the cheap model while recording
evidence, gets an independent strong-model review of the actual implementation,
and finishes only when the Definition of Done is complete.

**Why this priority**: This is the product core: the user must not chase the AI
to verify that work is actually done.

**Independent Test**: Run `relay smoke` offline and drive `relay state ...`
through intake → spec → blocker resolution → plan → plan check → approval →
implementation with evidence → review → pull request → DoD → finish; verify the
gates refuse missing or outdated approval, open blockers, missing evidence and
incomplete DoD.

**Acceptance Scenarios**:

1. **Given** a feature request, **When** intake runs, **Then** the skill asks structured questions covering scope, behavior, exceptions, acceptance criteria and open decisions using the host question adapter or numbered-text fallback.
2. **Given** an open product/access/dependency blocker, **When** approval, `plan_ready` or `start_implementation` is attempted, **Then** it fails with `blocked`; resolving requires a non-empty decision and rationale, updates `blockers.md` and resumes only after the last open blocker is resolved.
3. **Given** a spec and plan that are not approved, or that changed after the approval, **When** `start_implementation` or a later step is attempted, **Then** it fails with `approval_required`; ticked tasks are not a change.
4. **Given** implementation work, **When** `submit_review` is attempted without evidence, **Then** it fails with `evidence_required`; a `pass` review requires test/command evidence with status `pass` or `deviation`; `needs_fix` requires file-referenced findings.
5. **Given** a NEEDS_FIX verdict, **When** the cheap implementer fixes and resubmits, **Then** a second review decides; a second NEEDS_FIX escalates to the user instead of looping; only the user's recorded decision leads back to the build, with new review rounds and the same approval.
6. **Given** a reviewed implementation, **When** `state finish` runs, **Then** it only succeeds when all tasks in `tasks.md` are checked, verification evidence exists, review passed, report evidence and the pull request (or a deviation with its reason) are recorded and no blocker is open (`done`); otherwise `dod_incomplete`.
7. **Given** an interrupted or restarted session, **When** the skill runs `state show`, **Then** it resumes from persisted phase, evidence, blockers and reviews in `state.json` without losing progress.
8. **Given** a technical reversible default, **When** blocked as `technical`, **Then** it is recorded as an assumption and work continues.

---

### User Story 2 - Harness selection, presets and custom OpenRouter models (Priority: P1)

A user works with one or several installed harnesses (Claude, Codex, OpenCode,
Orca) and chooses via config: auto-detection with safe fallback or an explicit
harness override, plus per-role harness and models. Presets exist for Claude,
OpenCode/Orca and Codex; custom models/providers (especially OpenRouter) are
accepted. Hosts without subagents/cross-harness ability are mapped honestly to
what is actually available.

**Why this priority**: Model routing and host selection determine cost, quality
and whether instructions are executable at all.

**Independent Test**: Unit tests for `resolveHost`, config precedence and
`routeRole` on all hosts and presets; CLI `config set --harness`, `route`,
`detect`.

**Acceptance Scenarios**:

1. **Given** top-level `harness: "auto"`, **When** the skill runs inside Orca/Claude/Codex/OpenCode, **Then** that running host is selected; without markers the first installed CLI is used; with none an `unknown` safe fallback (numbered questions, current session only) is reported.
2. **Given** an explicit `harness` value, **When** that harness is available, **Then** it overrides detection; when unavailable the CLI warns, sets `fallbackFrom` and falls back to auto.
3. **Given** a role configured for another harness outside Orca, **When** routed, **Then** execution mode is `host-fallback` using the host preset model (requested vs effective model reported); no cross-harness launch is claimed. Inside Orca such roles use `orca-worker` (Claude, Codex, OpenCode supported).
4. **Given** a host without question tool (Codex/unknown), **Then** numbered options are used; when OpenCode's question tool is disabled, the fallback is used automatically.
5. **Given** custom OpenRouter model IDs, **Then** validation accepts them and OpenCode agent files use `provider/model#reasoning`; OpenCode agents generated for non-opencode roles carry the documented fallback model and note.

---

### User Story 3 - Configure harness and models in Orca with a plugin panel (Priority: P2)

An Orca user opens the Spec Relay sidebar panel, selects the execution harness
(auto/Claude/Codex/OpenCode/Orca), a preset or the two model groups
(planner/reviewer and implementer/coordinator), and saves. The selection
persists in Orca storage and is written to `~/.config/spec-relay/config.json`;
a save-dialog JSON export is the fallback.

**Why this priority**: Required for Orca users; the CLI path still works without it.

**Independent Test**: `orca plugin validate/test/check` and panel tests for load,
preset switch, harness select, save, failed-write fallback and group harness switch.

**Acceptance Scenarios**:

1. **Given** the panel opens with no config, **When** the worker answers, **Then** the default OpenCode/Orca preset with Kimi K3.1 Pro and DeepSeek V4.1 Flash 1214 and harness `auto` is shown.
2. **Given** the user selects a preset/harness/custom model and presses Save, **Then** the worker validates, stores it in plugin storage and writes the configured file path.
3. **Given** an invalid harness or incomplete config, **Then** save is rejected with an error.
4. **Given** the file cannot be written, **Then** the panel warns and offers Export JSON via `files.saveAs`.
5. **Given** the plugin tests/checks run, **Then** no approval/activation is needed or performed.

---

### User Story 4 - Initialize Spec Kit once for all harnesses (Priority: P2)

A maintainer initializes Spec Kit reproducibly with Claude, Codex and OpenCode
integrations. This repository contains its own dogfood spec, plan and tasks
under `specs/001-spec-relay/`.

**Why this priority**: Spec Kit is the default engine for spec/plan/tasks in
every harness; the skill itself remains generic.

**Independent Test**: `relay speckit-init --dry-run` and a real temp-dir init;
dogfood artifacts exist and `.specify/init-options.json` records specify 1.5.0.

**Acceptance Scenarios**:

1. **Given** an empty project and installed `specify`, **When** `speckit-init` runs, **Then** `.specify/`, `.claude/skills/speckit-*`, `.agents/skills/speckit-*` and `.opencode/commands/speckit.*.md` exist.
2. **Given** an already initialized project, **When** `speckit-init` runs again, **Then** existing files are kept and only missing integrations are added.

---

### User Story 5 - Durable progress, evidence and independent validation (Priority: P1)

A long-running task survives context compaction, interruption or restart. The
state file holds phase, approval, blockers, assumptions, evidence, review rounds
and history. The reviewer inspects actual code/diff and evidence, not just the
implementer summary. Definition of Done is machine-checkable.

**Why this priority**: Directly addresses the "don't chase the AI" problem and
prevents hallucinated completion.

**Independent Test**: State tests for evidence validation, blockers.md content,
DoD evaluation, `finish` gate and save/load resume; CLI test across separate
processes.

**Acceptance Scenarios**:

1. **Given** recorded evidence entries, **When** saved and reloaded mid-workflow, **Then** phase, blockers, assumptions, evidence and reviews are preserved and the workflow continues.
2. **Given** a malformed evidence entry (missing command/result/status/files), **Then** `add_evidence` fails with `invalid_payload`.
3. **Given** all DoD checks satisfied, **When** `state finish --tasks tasks.md` runs, **Then** phase becomes `done`; with any missing check it fails `dod_incomplete` listing failing checks.

---

### User Story 6 - Verify everything offline and read clear docs (Priority: P3)

A contributor runs one verification command without paid LLM calls and reads a
README covering purpose, harness selection, installation per harness,
configuration, presets, usage, Orca plugin, blocker/evidence/DoD gates, limits
and license — all under the general `spec-relay` name.

**Independent Test**: `scripts/verify.sh` runs Node tests, mock smoke and Orca
plugin validate/test/check; README covers all sections.

**Acceptance Scenarios**:

1. **Given** a fresh checkout, **When** `scripts/verify.sh` runs, **Then** tests, smoke and Orca plugin gates pass offline.
2. **Given** the repo, **Then** all project names, paths, plugin texts, skill ID (`spec-relay`), config paths and links use `spec-relay` / "Spec Relay" (Spec Kit's own `speckit-*` commands stay as generated by Spec Kit).

### Edge Cases

- OpenCode question tool disabled (`OPENCODE_ENABLE_QUESTION_TOOL=false`) → numbered-text fallback.
- Explicit config harness unavailable → warning + auto fallback, never silent.
- No harness markers and no CLI on PATH → `unknown`: numbered questions, current session only, no fake worker.
- Non-Orca host with roles configured for another harness → `host-fallback` to host preset models, reported clearly.
- Orca `worker-start` takes `--effort` for OpenCode too (verified in 1.4.320); OpenCode agent files carry the variant `#reasoning`.
- Orca plugin cannot write config file → plugin storage + Export JSON via save dialog.
- Project config selects a preset → clean preset base without global tweaks.
- Multiple open blockers → `resolve-blocker --id Bn` required; resume only after last resolution.
- Review never passes → escalation after `maxReviewRounds` (default 2).
- Tasks file missing/unchecked, missing report, pull request or verification evidence → `finish` fails `dod_incomplete`.
- Invalid config JSON/keys/harness → explicit `config_invalid`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The package MUST ship a standard Agent Skill at `skills/spec-relay/SKILL.md` with valid `name: spec-relay`/description frontmatter, `references/` and `scripts/` (progressive disclosure) that works in Claude, Codex, OpenCode and Orca without core dependency on one harness.
- **FR-002**: The core workflow MUST be generic; Spec Kit is the default spec engine, not a name/functional lock-in.
- **FR-003**: The workflow MUST ask informed clarifying questions via the host adapter (Claude `AskUserQuestion`, OpenCode `question`, Orca `orchestration ask --options`/item `--ask/--option` when available, numbered-text fallback).
- **FR-004**: The workflow MUST create Spec Kit spec/plan/tasks artifacts and require one explicit approval of spec, plan and tasks together before implementation.
- **FR-005**: Before implementation, real blockers (product, access, dependency, contradictions) MUST be recorded in an explicit list (`state.json` + `blockers.md`) with status, decision and rationale; implementation/approval/plan gates MUST refuse while blockers are open.
- **FR-006**: Technical, easily reversible defaults MUST be recordable as assumptions without blocking.
- **FR-007**: Implementation MUST require evidence: test/command evidence requires command, result and status (pass/fail/deviation); file/diff evidence requires files; `submit_review` requires evidence; a `pass` review requires verification evidence.
- **FR-008**: The review loop MUST be independent of the implementer summary (inspect diff/files/evidence, re-run or sample checks), return PASS or NEEDS_FIX with concrete file-referenced findings (required for NEEDS_FIX), and escalate after at most 2 rounds (`maxReviewRounds`). An escalated run MUST only continue with a decision and rationale of the user (`resolve_blocker`), in the phase it came from (`implementing` after failed reviews).
- **FR-009**: Definition of Done MUST include: all `tasks.md` tasks checked, verification evidence pass or documented deviation, review PASS, report evidence, pull request link or documented deviation, unchanged approved files, no open blockers. `state finish` MUST enforce DoD and be the only path to `done`.
- **FR-010**: Durable state in `specs/<feature>/state.json` MUST hold phase, approval, blockers, assumptions, evidence, reviews and history so the workflow resumes after compaction/interruption/restart.
- **FR-011**: After approval, the skill MUST work autonomously until DoD is verified, fixing errors itself; only an open product decision, missing access, an outside dependency or exhausted review rounds interrupt the user; no routine intermediate questions.
- **FR-012**: Config MUST live at `~/.config/spec-relay/config.json` (overridable via `SPEC_RELAY_CONFIG`, XDG respected), with project `.spec-relay.json` overriding global and presets.
- **FR-013**: Config MUST support top-level `harness: auto|claude|codex|opencode|orca` (auto detection from running host, then installed CLIs, then safe unknown fallback; explicit override with warning fallback when unavailable) and per-role `harness|model|reasoning`.
- **FR-014**: Built-in presets MUST exist for Claude, OpenCode/Orca and Codex using verified model IDs with per-harness role model presets; custom models/providers including OpenRouter MUST be accepted.
- **FR-015**: Host resolution and role routing MUST NOT fake cross-harness capabilities: outside Orca only the running host is used with documented host-preset fallback for mismatched roles; Orca may launch Claude/Codex/OpenCode workers; unknown host uses current session and numbered text.
- **FR-016**: Setup flow (`detect`, `setup`, `config set`, `route`, `models`) MUST detect host/harness/CLIs/config, suggest preset, and write config including harness selection.
- **FR-017**: Orca plugin MUST provide a panel with execution harness selector, presets, models for planner/reviewer, implementer and coordinator, custom model IDs and reasoning; persist in plugin storage; write the shared config file; export JSON via save dialog as fallback; never auto-approve/enable.
- **FR-018**: Spec Kit MUST be initialized reproducibly with claude, codex and opencode integrations and an idempotent `speckit-init` wrapper.
- **FR-019**: Repository MUST contain its dogfood `specs/001-spec-relay/{spec,plan,tasks,research,data-model,quickstart,contracts}` artifacts.
- **FR-020**: OpenCode agent files MUST be generated for all four roles on install; OpenCode roles use configured model#variant; non-opencode roles use documented OpenCode/OpenRouter fallback models with a note; read-only permissions for planner/reviewer/coordinator, edit/shell for implementer.
- **FR-021**: Tests MUST cover config precedence/validation, presets, harness detection and override/fallback, host capabilities, role routing (incl. host-fallback/current-session/orca-worker), question adapters, blocker gate + blockers.md, evidence validation, review loop, DoD/finish, durable state/resume, CLI, docs/plugin consistency.
- **FR-022**: A mock dry run (`relay smoke`) MUST exercise happy path with blocker resolution, fix-then-pass, max-round escalation, approval/blocker gates, evidence/DoD gates, resume after restart and preset routing without model calls.
- **FR-023**: `scripts/verify.sh` MUST run Node tests, smoke, spec/docs presence and Orca plugin validate/test/check.
- **FR-024**: README MUST document purpose/verified-completion problem, harness selection (auto/override, capability matrix, no fake cross-harness), installation in Claude/OpenCode-Orca/Codex, config with `harness`, presets, custom OpenRouter, plugin, blockers/evidence/DoD/resume, security/limits and MIT license (English main + German summary).
- **FR-025**: All names/titles/paths/plugin texts/links MUST use `spec-relay` / "Spec Relay"; Spec Kit's own `speckit-*` integration files stay as generated.
- **FR-026**: No secrets, no paid-call test dependencies, no unnecessary build dependencies; MIT license retained.
- **FR-027**: A fresh context without the chat MUST check plan and tasks before the approval, and `spec.md` before the plan is ready if the spec is large or risky. The checker can only read. `approve_spec` MUST fail with `check_required` without a plan check of the current files. A check may fail at most twice per requested change (`check_limit`); the second failure opens a product blocker for the user.
- **FR-028**: The approval MUST record the content of `spec.md`, `plan.md` and `tasks.md` and hold for exactly that content; ticking tasks off is not a change. `request_changes` MUST lead back to the spec draft from every active phase without open blockers, and make the approval, outdated checks and earlier results due again. State files from older versions MUST keep working.
- **FR-029**: After a passed review the coordinator MUST open a pull request and record its link; where none is possible, a deviation with its reason. If the code has to change after the review, `start_implementation` MUST lead back to the build and require a new review. The skill MUST never merge.
- **FR-030**: For a correction without effect on scope, behavior or data model, `state amend` MUST show the diff to the approved files and bind the approval to the new content only with the name of the approving user, a reason and the code of that diff. Evidence and review rounds stay; the final review MUST cover the amended files. The agent MUST never approve it itself.
- **FR-031**: The time limit per implementer task (`limits.maxTaskMinutes`) MUST be configurable and default to 30 minutes in `qwen4-local`. When it is reached, the coordinator stops the task, keeps the partial work and hands it to a stronger model.

### Key Entities

- **RelayConfig**: version, preset, harness (auto/override), roles, limits.
- **RoleAssignment**: harness, model, reasoning.
- **RelayState**: feature, phase, previousPhase, specRevisions, reviewRounds, maxReviewRounds, approval, assumptions, blockers (id/status/decision/rationale), evidence (id/kind/summary/command/result/status/files), reviews, history.
- **HostInfo**: configured, host, source (config/detected/installed-fallback/safe-fallback), availableHarnesses, capabilities, warnings.
- **RoleRoute**: configured assignment, host, execution mode/target/model/command, effective model, notes.
- **BlockerMirror**: `blockers.md` table with open/resolved, decision, rationale + assumptions.
- **DoD**: checks approval_current, tasks_complete, verification_evidence, independent_review, report_recorded, pull_request, no_open_blockers.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: `node --test tests/*.test.mjs` passes with 0 failures offline (no network/LLM calls).
- **SC-002**: `relay smoke` passes for all three presets with >= 7 scenarios.
- **SC-003**: `orca plugin validate`, `orca plugin test` and `orca plugin check` exit successfully.
- **SC-004**: All preset model IDs match the verified catalogs of 2026-12-16.
- **SC-005**: `specs/001-spec-relay/` contains complete spec/plan/tasks/contracts and all task checkboxes are `[x]`.
- **SC-006**: Pre-approval implementation, open-blocker gates, missing evidence, bad review findings and incomplete DoD are each rejected in automated tests.
- **SC-007**: Unknown host and cross-harness fallback produce no fabricated launch commands in tests; Orca host produces worker-start commands for all three harnesses.
- **SC-008**: State save/load mid-workflow continues with evidence, blockers and phase intact in unit and CLI tests.
- **SC-009**: Repository uses `spec-relay` / "Spec Relay" consistently in skill ID, paths, plugin id/title, config paths and docs (old name absent from authored files).
- **SC-010**: README documents harness selection, blocker/evidence/DoD gates, plugin and all harness install steps.

## Assumptions

- Model availability may change; `MODEL_CATALOG`/presets are snapshots verified on 2026-12-16 and refreshable with `relay models`.
- Orca plugin worker runs out-of-process Node with file access (trusted-worker); export fallback covers write failures.
- Spec Kit CLI 1.5.0 is the pinned baseline; integrations are multi-install safe.
- The Orca installation is not approved/enabled by tests or CI; approval stays manual.
- Outside Orca, cross-harness launching is not assumed even if other CLIs are installed; only the running host is used, with explicit host-preset fallback.
