---

description: "Task list for Spec Relay"
---

# Tasks: Spec Relay Skill Package

**Input**: Design documents from `specs/001-spec-relay/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

**Tests**: Included; this feature requires offline automated tests (constitution III).

## Phase 1: Setup (Shared Infrastructure)

- [x] T001 Initialize Spec Kit 1.5.0 with Claude, Codex and OpenCode integrations in `.specify/`, `.claude/`, `.agents/`, `.opencode/`
- [x] T002 Write project constitution in `.specify/memory/constitution.md`
- [x] T003 Create dogfood feature directory `specs/001-spec-relay/` with `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/`
- [x] T004 Add repository layout directories `skills/spec-relay/{references,scripts/lib}`, `tests/`, `examples/`, `orca-plugin/`, `scripts/`

## Phase 2: Foundational (Core libraries)

- [x] T005 [P] Implement presets and verified model catalog in `skills/spec-relay/scripts/lib/presets.mjs`
- [x] T006 [P] Implement harness detection and executable discovery in `skills/spec-relay/scripts/lib/detect.mjs`
- [x] T007 Implement config schema, validation, precedence merge and writers in `skills/spec-relay/scripts/lib/config.mjs`
- [x] T008 Implement question adapters and numbered fallback in `skills/spec-relay/scripts/lib/adapters.mjs`
- [x] T009 Implement role router and OpenCode agent renderer in `skills/spec-relay/scripts/lib/router.mjs`
- [x] T010 Implement workflow state machine with approval gate, blockers, assumptions and review loop in `skills/spec-relay/scripts/lib/state.mjs`
- [x] T011 Implement offline mock dry run in `skills/spec-relay/scripts/lib/mock.mjs`
- [x] T012 Implement Spec Kit init and skill/agent installer in `skills/spec-relay/scripts/lib/speckit.mjs`

## Phase 3: User Story 1 — Relay workflow (P1)

- [x] T013 [US1] Implement CLI entry with detect, presets, models, config, route, state, smoke, setup, speckit-init, install in `skills/spec-relay/scripts/relay.mjs`
- [x] T014 [US1] Write skill instructions with gates, role routing, token discipline and hard rules in `skills/spec-relay/SKILL.md`
- [x] T015 [P] [US1] Document workflow phases, question bank, brief and report templates in `skills/spec-relay/references/workflow.md`
- [x] T016 [US1] Add state machine tests (happy path, changes, review loop, escalation, blockers, assumptions) in `tests/state.test.mjs`

## Phase 4: User Story 2 — Config, presets and custom models (P1)

- [x] T017 [US2] Add config and preset tests (precedence, defaults, custom OpenRouter, invalid configs, writers) in `tests/presets-config.test.mjs`
- [x] T018 [P] [US2] Add routing, detection and question adapter tests in `tests/routing-detect.test.mjs`
- [x] T019 [US2] Add config examples and generated OpenCode agent files under `examples/`
- [x] T020 [P] [US2] Document config schema, presets, setup flow and custom models in `skills/spec-relay/references/config-and-presets.md`

## Phase 5: User Story 3 — Orca plugin panel (P2)

- [x] T021 [US3] Create plugin manifest, protocol, model catalog and OpenCode-format types in `orca-plugin/orca-plugin.json`, `orca-plugin/src/protocol.ts`, `orca-plugin/src/models.ts`
- [x] T022 [US3] Implement plugin worker (config.load/config.save, storage + shared file write, fallback error) in `orca-plugin/src/worker.ts`
- [x] T023 [US3] Implement components panel (presets, two group editors, custom models, reasoning, save, export, preview) in `orca-plugin/src/panel.tsx`
- [x] T024 [US3] Add plugin check scenarios and unit tests in `orca-plugin/src/panel.check.ts`, `orca-plugin/src/worker.test.ts`, `orca-plugin/src/panel.test.tsx`
- [x] T025 [P] [US3] Document Orca plugin install/approval, config path and fallback in `skills/spec-relay/references/orca-plugin.md` and `orca-plugin/README.md`
- [x] T026 [US3] Verify plugin with `orca plugin validate`, `orca plugin test`, `orca plugin check` (no approval/enablement)

## Phase 6: User Story 4 — Multi-harness Spec Kit (P2)

- [x] T027 [US4] Add `relay speckit-init` idempotent wrapper and dry-run test coverage in `skills/spec-relay/scripts/lib/speckit.mjs`, `tests/cli.test.mjs`
- [x] T028 [P] [US4] Document Spec Kit installation and multi-harness layout in `skills/spec-relay/references/spec-kit.md`
- [x] T029 [P] [US4] Document harness adapters and launch hints in `skills/spec-relay/references/harness-adapters.md`

## Phase 7: User Story 5 — Verification and documentation (P3)

- [x] T030 [US5] Add CLI integration tests (config set/import/validate, state flow, smoke, install, speckit-init dry run) in `tests/cli.test.mjs`
- [x] T031 [US5] Add skill/docs/plugin/spec consistency tests in `tests/skill-docs.test.mjs`
- [x] T032 [US5] Write README (English main + German summary) covering purpose, installation per harness, config, presets, usage, plugin, security/limits and MIT license
- [x] T033 [US5] Add `scripts/verify.sh` running Node tests, mock smoke, spec presence and Orca plugin validate/test/check
- [x] T034 [US5] Run full verification, check `tasks.md` all complete, commit and push `main`

## Phase 8: Follow-up — Spec Relay rename, harness selection, blocker gate, evidence, DoD

- [x] T035 [US2] Rename project, skill ID, paths, config paths, env vars, plugin id/texts and links to `spec-relay` / "Spec Relay" (Spec Kit's own `speckit-*` files stay)
- [x] T036 [US2] Add top-level `harness` config (`auto|claude|codex|opencode|orca`) with validation, precedence and `--harness` in setup/config set in `skills/spec-relay/scripts/lib/config.mjs`, `scripts/relay.mjs`
- [x] T037 [US2] Implement `lib/host.mjs`: auto detection (running host → installed CLIs → safe unknown fallback), explicit override with warning fallback, capability matrix, per-harness presets
- [x] T038 [US2] Implement role execution modes in `lib/router.mjs`: Orca cross-harness workers, same-host subagents/processes, non-Orca `host-fallback` to host preset models, unknown `current-session`, OpenCode agent fallback models and updated evidence-aware prompts
- [x] T039 [US2] Update installer to write all four OpenCode agent files with fallback notes and regenerate `examples/opencode/agents/spec-relay-*.md`
- [x] T040 [US1] Add blocker gate: blocker IDs, decision+rationale resolution, auto-resume after last blocker, `blockers.md` mirror, `approve`/`plan-ready`/`start-implement` gates in `lib/state.mjs`
- [x] T041 [US5] Add evidence recording and validation (`add_evidence`), review submission/pass evidence gates, needs-fix findings requirement in `lib/state.mjs`
- [x] T042 [US5] Add Definition of Done (`evaluateDefinitionOfDone`), `validated` phase, `finish` gate and `state dod`/`state finish` CLI commands
- [x] T043 [US5] Add durable `state.json` persistence and restart/resume tests in `tests/state.test.mjs` and `tests/cli.test.mjs`
- [x] T044 [US3] Add Execution harness selector and harness validation to Orca plugin panel/worker/models plus tests in `orca-plugin/src/`
- [x] T045 [US2] Extend `tests/presets-config.test.mjs`, `tests/routing-detect.test.mjs`, `tests/cli.test.mjs` for harness selection, capability matrix, fallbacks, blocker/evidence/DoD gates
- [x] T046 [US1] Update `skills/spec-relay/SKILL.md` and all references for generic Agent Skill framing, blocker gate, evidence rules, independent validation, bounded review loop and autonomous DoD completion/resume
- [x] T047 [US6] Update README (EN + DE), specs/plan/research/data-model/contracts/quickstart and plugin docs for the new name, harness selection, gates and DoD
- [x] T048 [US6] Run full verification (`scripts/verify.sh`, Orca plugin validate/test/check/shot), commit and push to `main`

## Dependencies & Execution Order

- Phase 2 libraries before CLI and tests (`T005`–`T012` → `T013`–`T016`).
- Config tests depend on `config.mjs`; plugin panel depends on protocol/models and worker.
- CLI tests exercise the integrated commands and isolate config with temp `SPEC_RELAY_CONFIG`/`HOME`.
- Verification and docs close the loop last.

## Parallel Execution Examples

- Core libraries `T005` and `T006` are independent; references `T015`, `T018`, `T020`, `T025`, `T028`, `T029` touch separate files.
- Plugin manifest/models (`T021`) can run alongside core preset/config tests; worker (`T022`) before panel (`T023`) before tests (`T024`).

## Implementation Strategy

MVP is the skill workflow + config/presets + state machine + offline tests
(US1 + US2). Then the Orca plugin (US3) and Spec Kit docs/wrappers (US4), then
verification/documentation (US5). All tasks are implemented in this initial
release; `relay smoke` proves the workflow end to end offline.
