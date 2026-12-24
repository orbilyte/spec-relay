# Spec Relay Constitution

## Core Principles

### I. Explicit Approval and Blocker Gate (NON-NEGOTIABLE)
Feature work moves from spec to code only after the user explicitly approves the
spec and the checked plan together, once. The approval holds for exactly that
content; a later change needs a new one. Before the approval, all real blockers
are clarified (missing access or credentials, unclear product decisions,
dependencies, contradictory requirements) in an explicit blocker list with
status, decision and rationale (`state.json` + `blockers.md`). Product decisions
are never assumed silently; only purely technical, easily reversible defaults
may continue as documented assumptions.

### II. Evidence, Not Claims
Agents never invent files, APIs, commands or test results. Actual code/state is
read before changes or judgments. Every claim in a plan, task report or final
report needs evidence: file/line, executed command, test result or diff. Tests
and checks are actually run and failures reported; "should work" is not a
result. When uncertain: read, run, or record a blocker — never guess.

### III. Independent Validation and Bounded Review
The strong reviewer validates the actual implementation (diff, relevant files,
spec acceptance criteria and evidence), re-running or sampling relevant checks
instead of trusting the implementer's summary, and returns PASS or NEEDS_FIX
with concrete file-referenced findings. Needs-fix returns to the implementer;
after at most two autonomous review rounds the workflow escalates to the user
with a concrete blocker. No endless loops.

### IV. Autonomous Completion with Durable State
After the approval the skill continues autonomously until the pull request is
open and the Definition of Done is complete and verified: all Spec Kit tasks
checked, tests/checks green (or documented deviations), independent review PASS,
pull request (or documented deviation), final report with evidence, no open
blockers. The skill never merges; that is the user's step. Progress is persisted in machine-readable
`specs/<feature>/state.json` so compaction, interruption or restart resumes
correctly without restarting or forgetting steps. Only real product/access/
dependency blockers or an exhausted review loop interrupt the user.

### V. Cheap by Default, Strong Where It Matters
Routine coordination, implementation, tests and fixes run on the cheap/fast
model. Strong models are reserved for planning, real blocker decisions and
review. Contexts are fresh per task or small bundle and carry only the spec
excerpt, task brief, relevant files and test evidence.

### VI. Cross-Harness, Adapter First, No Faked Capabilities
Spec Relay is a generic Agent Skill (standard `SKILL.md`, references, scripts)
that runs in Claude, Codex, OpenCode and Orca without depending on one harness
in the core workflow. Execution host resolution supports auto-detection with
safe fallback and explicit config override (`auto|claude|codex|opencode|orca`);
roles carry per-harness model presets. Harness-specific behavior lives in
explicit adapters with numbered-option fallback. Outside Orca only the running
host is used; Orca may launch Claude/Codex/OpenCode workers where documented.
Capabilities a host lacks are never advertised as available.

### VII. Small, Dependency-Free, Honest
Prefer Node.js built-ins and shell over dependencies and build steps. Verify
model IDs and flags against the installed tooling instead of inventing them.
Document limits, platform behavior and tradeoffs. No secrets in the
repository, config examples, prompts or logs.

## Governance

This constitution guides the Spec Relay repository. Amendments require a clear
rationale and a corresponding update to the spec and tests. Every feature must
pass offline tests, the mock smoke run and the Orca plugin checks before merge.

**Version**: 2.1.0 | **Ratified**: 2026-12-16 | **Last Amended**: 2026-12-24
