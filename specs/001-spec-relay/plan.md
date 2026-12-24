# Implementation Plan: Spec Relay Skill Package

**Branch**: `specs/001-spec-relay` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-spec-relay/spec.md`

## Summary

Build a zero-dependency generic Agent Skill (`skills/spec-relay`) named **Spec
Relay** (`spec-relay`) that drives feature work from informed intake questions
through a Spec Kit spec, an explicit blocker gate and approval, autonomous
cheap-model implementation with strict evidence recording, independent
strong-model review (max 2 rounds), and Definition-of-Done finish backed by
durable `state.json`/`blockers.md`. Ship verified presets for Claude,
OpenCode/Orca and Codex, harness selection (`auto` detection + explicit
override + per-role harness), honest cross-harness fallbacks, an Orca plugin
panel with harness/model selection that writes the shared config, Spec Kit 1.5.0
initialized for Claude/Codex/OpenCode, dogfood spec artifacts, examples, offline
tests and `scripts/verify.sh`.

## Technical Context

**Language/Version**: Node.js >= 20.6 (developed and verified on v24.15.0); bash for `verify.sh`

**Primary Dependencies**: none for the skill and tests (Node built-ins only). Tools used for verification: `specify` 1.5.0 (Spec Kit CLI), Orca 1.4.31 plugin tooling (`orca plugin validate|test|check|shot`). Orca plugin uses the Orca plugin runtime (`orca`, `orca/worker`, `orca/testing`, TypeScript transpiled by Orca, no build step).

**Storage**: JSON files — `~/.config/spec-relay/config.json` (global, overridable via `SPEC_RELAY_CONFIG`, XDG respected), `.spec-relay.json` (project override), `specs/<feature>/state.json` (durable workflow state) + `specs/<feature>/blockers.md` (mirror), Orca plugin storage (`config` key)

**Testing**: `node --test tests/*.test.mjs`, `relay smoke` (offline mock dry run), `orca plugin test`, `orca plugin check`, `scripts/verify.sh`

**Target Platform**: macOS/Linux shell for the skill scripts; Orca plugin on Orca >= 1.4.246 (components panel + trusted worker); harnesses Claude, Codex, OpenCode, Orca

**Project Type**: single repository containing a generic agent skill, CLI scripts, examples, Spec Kit scaffolding and an Orca plugin subfolder

**Performance Goals**: stdlib CLI commands finish well under a second; no network calls in tests/smoke

**Constraints**: no secrets in repo; no paid LLM calls for verification; no invented model IDs; no dependency install/build step; tests isolated in temp directories/`SPEC_RELAY_CONFIG`; no faked cross-harness capabilities

**Scale/Scope**: 3 presets, 4 roles, 5 harness-selection values (auto + 4 explicit), 4 execution hosts + safe unknown fallback, 1 Orca plugin panel, 5 reference docs, ~9 example files

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Explicit Approval and Blocker Gate**: state machine refuses approval/plan/implementation with open blockers (`blocked`) and implementation before approval (`approval_required`); resolving blockers requires decision + rationale and mirrors to `blockers.md`; tests cover both. PASS.
- **II. Evidence, Not Claims**: `add_evidence` validates command/result/status/files; `submit_review` requires evidence; `review_result pass` requires verification evidence; skill/references/agent prompts state anti-hallucination rules; tests cover validation and gates. PASS.
- **III. Independent Validation and Bounded Review**: reviewer prompt/templates demand inspecting diff/files and re-running/sampling checks; `needs_fix` requires file-referenced findings; `maxReviewRounds` default 2 then escalation; tests cover. PASS.
- **IV. Autonomous Completion with Durable State**: `state.json` persists phase, approval, blockers, assumptions, evidence, reviews, history; `state finish` enforces DoD; restart/resume tested in unit and CLI tests; skill instructs autonomous work and `state show` resume. PASS.
- **V. Cheap by Default, Strong Where It Matters**: presets route planner/reviewer vs implementer/coordinator to distinct strong/cheap models; router emits per-role execution; references enforce fresh contexts and token discipline. PASS.
- **VI. Cross-Harness, Adapter First, No Faked Capabilities**: `host.mjs` resolves host (config override / auto detection / installed fallback / safe unknown), capability matrix is explicit, non-Orca mismatched roles map to `host-fallback` host-preset models, unknown host uses `current-session` with no fake commands; Orca allows worker-start for all three harnesses; question adapters with numbered-text fallback. PASS.
- **VII. Small, Dependency-Free, Honest**: Node built-ins only; renamed consistently to Spec Relay (`spec-relay`); Orca plugin file-write path and OpenCode effort limitation documented; no auto-approval. PASS.

## Project Structure

### Documentation (this feature)

```text
specs/001-spec-relay/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── cli.md
│   ├── orca-plugin.md
│   └── state-machine.md
└── tasks.md
```

### Source Code (repository root)

```text
skills/spec-relay/
├── SKILL.md
├── references/
│   ├── workflow.md
│   ├── config-and-presets.md
│   ├── harness-adapters.md
│   ├── spec-kit.md
│   └── orca-plugin.md
└── scripts/
    ├── relay.mjs
    └── lib/
        ├── errors.mjs
        ├── presets.mjs
        ├── config.mjs
        ├── detect.mjs
        ├── host.mjs
        ├── adapters.mjs
        ├── router.mjs
        ├── state.mjs
        ├── mock.mjs
        └── speckit.mjs

orca-plugin/
├── orca-plugin.json
├── tsconfig.json
├── README.md
└── src/
    ├── protocol.ts
    ├── models.ts
    ├── worker.ts
    ├── panel.tsx
    ├── panel.check.ts
    ├── worker.test.ts
    └── panel.test.tsx

tests/
├── presets-config.test.mjs
├── state.test.mjs
├── routing-detect.test.mjs
├── cli.test.mjs
├── skill-docs.test.mjs
└── helpers.mjs

examples/
├── config.claude.json
├── config.opencode-orca.json
├── config.codex.json
├── config.openrouter-custom.json
├── project.spec-relay.json
└── opencode/agents/spec-relay-*.md

scripts/verify.sh
.specify/ + .claude/skills/speckit-* + .agents/skills/speckit-* + .opencode/commands/speckit.*.md
README.md
LICENSE
```

**Structure Decision**: Single repository with a self-contained generic skill
directory (`skills/spec-relay`), an independent Orca plugin folder
(`orca-plugin/`) following Orca's `orca-plugin.json` + `.orca/types` layout, and
a top-level `tests/` directory. Spec Kit's own `speckit-*` integration files
stay as generated; all project-owned naming is `spec-relay` / "Spec Relay".

## Complexity Tracking

No constitution violations.
