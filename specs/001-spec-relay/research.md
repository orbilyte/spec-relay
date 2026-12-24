# Research: Spec Relay

Date: 2026-12-16. Facts verified against the local toolchain rather than guessed.

## Spec Kit CLI (specify 1.5.0)

- `specify init . --here --force --non-interactive --integration claude --script sh`
  scaffolds `.specify/` with constitution, templates, bash scripts, workflow and
  Claude skills (`.claude/skills/speckit-*/SKILL.md`).
- `specify integration list` reports claude, codex and opencode as
  multi-install safe. `specify integration install codex` installs
  `.agents/skills/speckit-*/SKILL.md`; `specify integration install opencode`
  installs `.opencode/commands/speckit.*.md`.
- Init uses bundled assets and needs no network.
- Shared `.specify/scripts/bash/create-new-feature.sh` and `setup-plan.sh`
  produce `specs/<nnn>-<slug>/` and copy templates.
- Spec Kit is used as the default engine; its own `speckit-*` command names
  remain unchanged (they belong to Spec Kit, not this project).

## Verified model IDs (`orca agent models --agent <id> --json`)

- Claude: `claude-opus-5-5` (Opus 5.5), `claude-sonnet-5-5` (Sonnet 5.5),
  `claude-haiku-5-5`, `claude-fable-5-2`, plus aliases. Efforts: low, medium,
  high, xhigh, max.
- Codex: `gpt-6.3-astra`, `gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6.1-sol`,
  `gpt-6-sol`, `gpt-6-luna`. Newest Sol is `gpt-6.2-sol`. Efforts: low, medium, high, xhigh, max, ultra, persistent.
- OpenCode (Orca model list, 381 models): includes
  `openrouter/moonshotai/kimi-k3.1-pro`,
  `openrouter/deepseek/deepseek-v4.1-flash-1214`,
  `openrouter/anthropic/claude-opus-5.5`,
  `openrouter/anthropic/claude-sonnet-5.5`,
  `openrouter/openai/gpt-6.3-astra`, `openrouter/z-ai/glm-5.3`.
- OpenCode model catalog (`~/.cache/opencode/models.json`) shows reasoning
  options `low/high/max/none` (kimi/deepseek via OpenRouter) and documents the
  variant syntax `provider/model#variant`.

## Harness question tools

- Claude Code: `AskUserQuestion` tool (also Claude App question UI).
- OpenCode: `question` tool; can be disabled with
  `OPENCODE_ENABLE_QUESTION_TOOL=false` (observed in this environment).
- Orca: `orca orchestration ask --question ... --options <csv>` exists for
  workers/agents; `gate-create --options` exists for gates. The Orca CLI 1.4.31
  has no `orca item` subcommand; item questions (`--ask/--option`) are a bot/item
  surface and documented as "use when available" with numbered fallback.
- Codex CLI: no interactive question tool; numbered options in text.

## Orca worker-start / OpenCode effort

- `orca orchestration worker-start` accepts `--agent claude|codex|opencode`,
  `--model`, `--effort`, `--spec-file`, `--worktree current`.
- Help notes OpenCode model selection requires an existing worktree and
  available model. Effort was unsupported for OpenCode in 1.4.31; 1.4.320 accepts
  it (checked 2026-12-24). OpenCode agent files carry it as `#reasoning`.
- `orca agent launch` accepts `--model` and `--effort` for supported agents.

## Orca plugin platform

- Templates: `orca plugin create <dir> --template worker-panel` scaffolds a
  trusted-worker plugin with components panel (`src/panel.tsx`), worker
  (`src/worker.ts`), protocol, check scenarios and tests.
- Manifest format 2, `execution: trusted-worker`, `pluginApi: 1`,
  `engines.orca >= 1.4.246`. Components panel imports only `orca` and relative
  files; no build step.
- Panel/worker host APIs include `storage.get/set` (`storage:own`),
  `plugin.request`, `files.saveAs` (user gesture) but **no arbitrary file write
  API**.
- Worker runs out-of-process Node; `node:fs` works in `orca plugin test` (probe
  created and read a file). Chosen approach: worker validates, stores in plugin
  storage and writes `~/.config/spec-relay/config.json`; panel offers
  `files.saveAs` JSON export as fallback. No extra capabilities beyond
  `storage:own`.
- Safety: approval/activation is not performed automatically; verification uses
  `validate`, `test`, `check` (with `SPEC_RELAY_CONFIG` pointing to a
  non-existent path for deterministic scenarios). `shot --scenario` requires
  Orca's window hidden/minimized; it was verified by temporarily minimizing and
  restoring the window, not run in `verify.sh`.

## Skill discovery locations

- Claude: `.claude/skills/<name>/SKILL.md` (verified from Spec Kit output),
  user `~/.claude/skills`.
- Codex: `.agents/skills/<name>/SKILL.md`, user `~/.agents/skills`
  (Spec Kit output and Codex docs).
- OpenCode: `.opencode/skills/<name>/SKILL.md`, user
  `~/.config/opencode/skills` (opencode.ai/docs/skills); agents at
  `.opencode/agents/<name>.md` / `~/.config/opencode/agents` with frontmatter
  `description`, `mode: subagent`, `model: provider/model#variant`,
  `permissions` (opencode.ai/docs/agents).

## Follow-up design decisions (Spec Relay rename + core upgrade)

- **Name**: Repo/project is `spec-relay` (Spec Relay); skill ID, folder,
  config path (`~/.config/spec-relay/config.json`), project file
  (`.spec-relay.json`), env var (`SPEC_RELAY_CONFIG`), plugin id/title and docs
  use it consistently. State file is `state.json` with `blockers.md` mirror.
- **Generic Agent Skill**: Core workflow describes Spec Kit as the default
  engine but does not depend on Orca or one harness; skill is standard
  `SKILL.md` + references + scripts.
- **Harness selection**: New `lib/host.mjs` resolves the execution host from
  explicit config `harness` or auto (running-host env markers → installed CLIs
  in order claude/codex/opencode → unknown safe fallback). Capability matrix
  states questions/subagents/cross-harness per host. Per-role `harness`
  remains; outside Orca mismatched roles map to `host-fallback` host-preset
  models; inside Orca all three harnesses can be launched via worker-start;
  unknown host uses `current-session` with no fabricated commands.
- **Blocker gate**: Product/access/dependency blockers are persisted with IDs,
  open/resolved status, decision and rationale; `resolve_blocker` requires
  non-empty decision+rationale and auto-resumes after the last open blocker.
  `blockers.md` is regenerated by `saveState`. Technical defaults stay
  assumptions. `approve_spec`, `plan_ready`, `start_implementation` refuse with
  open blockers.
- **Evidence and DoD**: `add_evidence` validates evidence shape; `submit_review`
  requires reviewable evidence; `review_result pass` requires test/command
  evidence with status pass/deviation and moves to `validated`; `needs_fix`
  requires findings note. New `finish` event evaluates the DoD (tasks.md all
  checked, verification evidence, last review pass, report evidence, no open
  blockers) and is the only transition to `done`; otherwise `dod_incomplete`.
- **One approval and pull request** (added later): the user approves spec and plan
  together after the plan check. The approval stores hashes of `spec.md`, `plan.md`
  and `tasks.md` with the task checkboxes ignored, so any other change needs a new
  approval. `finish` also requires the pull request link or a documented deviation.
- **Persistence/resume**: All progress lives in `state.json`; CLI tests spawn
  separate processes per step and state tests round-trip mid-workflow state.

## Test runner choice

Node's built-in `node:test` and `assert/strict` are available on Node >= 20 and
require no dependencies or build step; CLI tests spawn `relay.mjs` in temp
directories with `SPEC_RELAY_CONFIG`/`HOME` overrides so real user config is
never touched.
