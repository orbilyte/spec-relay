# Configuration and presets

## Files and precedence

1. Built-in preset (`claude`, `opencode-orca`, `codex`, `qwen4-local`).
2. Global config: `~/.config/spec-relay/config.json`
   (`$XDG_CONFIG_HOME/spec-relay/config.json` or `$SPEC_RELAY_CONFIG` when set).
3. Project config: `.spec-relay.json` in the project root.

If the project file sets `preset`, that preset replaces the global base (global
role/harness tweaks are not applied). Otherwise role, harness and limit entries
merge per field: project over global over preset.

## Schema

```json
{
  "version": 1,
  "preset": "opencode-orca",
  "harness": "auto",
  "roles": {
    "planner":     { "harness": "opencode", "model": "openrouter/moonshotai/kimi-k3.1-pro", "reasoning": "high" },
    "reviewer":    { "harness": "opencode", "model": "openrouter/moonshotai/kimi-k3.1-pro", "reasoning": "high" },
    "implementer": { "harness": "opencode", "model": "openrouter/deepseek/deepseek-v4.1-flash-1214", "reasoning": "high" },
    "coordinator": { "harness": "opencode", "model": "openrouter/deepseek/deepseek-v4.1-flash-1214", "reasoning": "high" }
  },
  "limits": { "maxReviewRounds": 2 }
}
```

- `harness` (top level, optional, default `auto`): execution host override —
  `auto | claude | codex | opencode | orca`. `auto` detects the running host,
  then installed CLIs, then falls back safely to an unknown host (numbered
  questions, current session only). An explicit value wins when that harness is
  available; otherwise the CLI warns and falls back to auto. See
  `harness-adapters.md`.
- `roles.<role>.harness`: which harness/model provider executes that role:
  `claude | opencode | codex` (plus `mock` for tests). Roles can mix harnesses
  inside Orca (it launches Claude/Codex/OpenCode workers); outside Orca a role
  configured for another harness falls back to the running host's preset model
  and the route output says so (`execution.mode: host-fallback`).
- Models are free-form non-empty strings. Verified IDs are in
  `scripts/lib/presets.mjs` (`MODEL_CATALOG`); refresh them with
  `node scripts/relay.mjs models --harness <claude|codex|opencode>`.
- Reasoning: Claude `low|medium|high|xhigh|max`; Codex
  `low|medium|high|xhigh|max|ultra`; OpenCode uses the model variant
  (`<provider>/<model>#<low|high|max>`), stored here as `reasoning`.
  `orbilyte/qwen4-local` supports `low|high|xhigh`; other levels fail with
  `config_invalid`.
- `limits.maxTaskMinutes` (optional, whole minutes): time limit per implementer
  task. The coordinator enforces it, not a script (`workflow.md`, "Accepting a task").
- Unknown keys, harnesses or invalid `limits` fail with
  `config_invalid` instead of being ignored.

## Built-in presets (verified 2026-12-16, `qwen4-local` 2026-12-24)

| Preset | Harness (roles) | Planner / reviewer | Implementer / coordinator |
|---|---|---|---|
| `claude` | `claude` | `claude-opus-5-5` (high) | `claude-sonnet-5-5` (high) |
| `opencode-orca` | `opencode` (OpenRouter) | `openrouter/moonshotai/kimi-k3.1-pro` (high) | `openrouter/deepseek/deepseek-v4.1-flash-1214` (high) |
| `codex` | `codex` | `gpt-6.3-astra` (high) | `gpt-6.2-sol` (medium) |
| `qwen4-local` | `claude`, implementer `opencode`; runs in Orca | `claude-opus-5-6` (high) | `orbilyte/qwen4-local` (low) / `claude-sonnet-5-6` (high) |

Each preset includes the role-specific model presets for its harness; the
fallback mapping for a non-native harness uses these same per-harness model
presets (`HOST_PRESET`: claude→claude, codex→codex, opencode→opencode-orca).
Presets default to `"harness": "auto"`; `qwen4-local` sets `"harness": "orca"`
because only Orca can launch both Claude and OpenCode workers. Its implementer
model ID is an example; see [Local models](#local-models).

Model IDs come from `orca agent models --agent claude|codex|opencode --json`
(Claude: `claude-opus-5-5`, `claude-sonnet-5-5`, …; Codex: `gpt-6.3-astra`,
`gpt-6.2-sol`, …) and the OpenCode catalog (`openrouter/...`). OpenRouter models
in OpenCode use the `openrouter/<upstream-provider>/<model>` ID and need an
OpenRouter credential configured in OpenCode. No API keys belong in this config.

## Setting harness and models

```sh
# Presets (global; add --scope project for .spec-relay.json)
node scripts/relay.mjs setup --preset claude
node scripts/relay.mjs setup --preset codex
node scripts/relay.mjs setup --preset opencode-orca
node scripts/relay.mjs setup --preset qwen4-local

# Choose the execution harness explicitly (auto is default)
node scripts/relay.mjs config set --harness orca           # inside Orca: can launch all three workers
node scripts/relay.mjs config set --harness claude         # outside Orca: Claude host adapter only
node scripts/relay.mjs config set --harness codex
node scripts/relay.mjs config set --harness opencode
node scripts/relay.mjs config set --harness auto           # back to automatic detection

# Custom models per role or group
node scripts/relay.mjs config set --preset opencode-orca \
  --strong-model openrouter/moonshotai/kimi-k3.1-pro --strong-reasoning high \
  --fast-model openrouter/deepseek/deepseek-v4.1-flash-1214 --fast-reasoning high

# Mixed harnesses inside Orca, e.g. Claude plans/reviews and OpenCode implements
node scripts/relay.mjs config set --harness orca \
  --planner-harness claude --planner-model claude-opus-5-5 --planner-reasoning high \
  --reviewer-harness claude --reviewer-model claude-opus-5-5 --reviewer-reasoning high \
  --implementer-harness opencode --implementer-model openrouter/deepseek/deepseek-v4.1-flash-1214 --implementer-reasoning high \
  --coordinator-harness opencode --coordinator-model openrouter/deepseek/deepseek-v4.1-flash-1214 --coordinator-reasoning high

# Project override example (also see examples/project.spec-relay.json)
node scripts/relay.mjs config set --scope project --preset codex --harness codex
```

`--fast-*` sets implementer and coordinator together. When they use different
harnesses, as in `qwen4-local`, set the models with `--implementer-model` and
`--coordinator-model`.

## Local models

`qwen4-local` is a template for building with a local model. Its implementer ID
`orbilyte/qwen4-local` belongs to the maintainer's own OpenCode config. Set your
own ID together with the preset:

```sh
node scripts/relay.mjs config set --scope project --preset qwen4-local --implementer-model ollama/qwen3:8b
```

- **ID:** `<provider>/<model>` as printed by `opencode models`. OpenCode 2 finds a
  running Ollama (`ollama/...`) or LM Studio (`lmstudio/...`) on its default port.
  Define any other OpenAI-compatible server in your OpenCode config, see
  <https://opencode.ai/docs/models/>.
- **Reasoning:** the preset uses `low`. In a small test (two tasks, repeated) it was as
  accurate as `high` and usually faster. Orca refuses a level it cannot confirm
  for your model; then start the worker without `--effort`.
- **Time limit:** the preset allows 30 minutes per task. Change it with
  `config set --max-task-minutes <n>`. 15 was too short: a flawless task took 25.
- **Host:** the preset runs in Orca, because Claude plans and reviews. To run
  everything in OpenCode, start from `opencode-orca` and set `--fast-model`.

## Setup flow (skill)

1. `node scripts/relay.mjs detect --json` — running host, installed CLIs,
   resolved execution host/capabilities, suggested preset, existing config sources.
2. Ask the user with the host question adapter (`harness-adapters.md`): harness
   mode (`auto` recommended, or explicit), preset or custom models. Show model
   names and the role mapping.
3. Write with `setup --preset ... [--harness ...]` or `config set ...`, optionally
   `--scope project` for `.spec-relay.json`.
4. Verify with `config show` and `route --role <role> --json` (shows host,
   execution mode, effective model or fallback).
5. Orca users can use the Spec Relay plugin panel instead of CLI flags
   (`orca-plugin.md`) — it includes an Execution harness selector too.

## Orca plugin export/import

The plugin stores the selection in Orca plugin storage and writes
`~/.config/spec-relay/config.json`. Its **Export JSON…** button saves a config
file through Orca's save dialog; import it with:

```sh
node scripts/relay.mjs config import --file <path> [--scope global|project]
```

Other commands: `presets`, `models`, `config path`, `config validate --file`,
`smoke`, `speckit-init`, `install`. Every command supports `--json`.

## Examples

`examples/config.claude.json`, `examples/config.opencode-orca.json`,
`examples/config.codex.json`, `examples/config.openrouter-custom.json`,
`examples/project.spec-relay.json`.
