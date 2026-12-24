# Harness adapters and execution host selection

The relay workflow is harness-neutral. Harness-specific behavior (question
tools, subagent launch, model flags, host capabilities) lives in explicit
adapters: `scripts/lib/adapters.mjs` (questions), `host.mjs` (host resolution
and capability matrix) and `router.mjs` (role routing). Inspect with
`node scripts/relay.mjs detect --json` and `route --role <role> --json`.

## Execution host resolution

`harness` in config (top level) selects the host environment:

1. **Explicit override** — `claude`, `codex`, `opencode` or `orca`. It wins when
   that harness is available (the running harness/agent, or its CLI on `PATH`).
   If unavailable, the CLI emits a warning, sets `fallbackFrom`, and falls back
   to auto.
2. **`auto`** —
   - running host detected from environment markers:
     - Orca markers (`ORCA_TERMINAL_HANDLE`, `ORCA_SESSION_ID`,
       `ORCA_AGENT_SESSION_ID`, `ORCA_APP_VERSION`, `ORCA_PAIRING_CODE`,
       `ORCA_ENVIRONMENT`, `ORCA_CHAT_SCRATCH_DIR`) → host `orca` (the running
       agent is reported separately in `detection.agent`);
     - `CLAUDECODE` / `CLAUDE_CODE_*` → `claude`;
     - `OPENCODE*` → `opencode`;
     - `CODEX_THREAD_ID` / `CODEX_SANDBOX` → `codex` (`CODEX_HOME` alone is a
       weak signal, not enough when a stronger marker exists);
   - otherwise first installed CLI on `PATH` in order `claude`, `codex`,
     `opencode` (`installed-fallback`);
   - otherwise safe fallback host `unknown` (numbered text questions, current
     session only, no invented subagents/workers).

Per-role `roles.<role>.harness` chooses the harness/model provider for that
role. Inside Orca, roles may mix Claude, Codex and OpenCode because Orca can
launch all three. Outside Orca, the host is restricted to itself: a role
configured for another harness resolves to `execution.mode: host-fallback`
using that host's preset model (claude→`claude`, codex→`codex`,
opencode→`opencode-orca`) and the route output names both the requested and
effective model.

## Capabilities (never faked)

| Host | Clickable questions | Subagents / fresh context | Other harnesses |
|---|---|---|---|
| `claude` | `AskUserQuestion` tool | Agent tool with model override or fresh `claude` CLI | No — same harness only outside Orca |
| `opencode` | `question` tool (falls back to numbered text when `OPENCODE_ENABLE_QUESTION_TOOL=false`) | `.opencode/agents/spec-relay-<role>.md` subagent files or `opencode run` | No — same harness only outside Orca |
| `codex` | None — numbered options in text | fresh `codex exec` process or current session | No — same harness only outside Orca |
| `orca` | `orca orchestration ask --question "<text>" --options "A,B,C"` (workers/agents); item questions `--ask/--option` when the bot/item surface exposes them | `orca orchestration worker-start --agent claude\|codex\|opencode --model <id> [--effort <level>]` | Yes — Orca launches Claude, Codex and OpenCode workers |
| `unknown` | None — numbered options in text | None — current session only | No |

Note: in Orca CLI 1.4.31 there is no `orca item` subcommand; the documented
question commands are `orca orchestration ask --options` and
`orca orchestration gate-create --options`. Item questions (`--ask/--option`)
apply only when the Orca bot/item tool surface is available to the agent.

## Question fallback

```
## Scope
Which scope should the spec cover?

1. Minimal - Only the core flow
2. Full - Core and extras

Reply with the number or the option label.
```

The approval of spec and plan uses the same adapters. An Orca worker puts the
whole approval request into `orca orchestration ask`, ends the turn and continues
when Orca delivers the answer (`workflow.md`, "Approval request").

Keep questions batched (up to ~4), include a recommended option where one
exists, and never silently pick a product answer.

## Execution modes in `route --role <role> --json`

- `orca-worker`: host `orca`, launch chosen role harness via worker-start with
  `--model` and `--effort`, for OpenCode too (verified in Orca 1.4.320; a worker
  in terminal mode needs OpenCode 2.x). Orca refuses a level it cannot confirm
  for the model; then start without `--effort`. Generated OpenCode agent files
  carry the reasoning as the variant (`<model>#<reasoning>`).
- `claude-subagent`: Claude host with Claude role; use Agent tool/model or CLI.
- `opencode-subagent`: OpenCode host with OpenCode role; agent file has
  `model: <provider/model>#<variant>`.
- `codex-process`: Codex host with Codex role; fresh `codex exec` process.
- `host-fallback`: non-Orca host whose role is configured for another harness;
  uses the host preset model and reports `requested` vs effective.
- `current-session`: unknown host; execute roles sequentially in the current
  session (switch model manually if the UI offers it), numbered questions only.

## Role launch hints

| Role | Claude | OpenCode | Codex / Orca |
|---|---|---|---|
| planner, reviewer | `claude --model <id> --effort <level> -p "..."` or Agent tool | `opencode run --model <provider/model>#<variant> --agent spec-relay-<role>` | `codex exec -m <id> -c model_reasoning_effort="<level>" "..."` or `orca orchestration worker-start --agent codex --model <id> --effort <level> --spec-file <brief> --worktree current` |
| implementer, coordinator | cheap Claude model | cheap OpenCode/OpenRouter model | cheap Codex model |

## Install

`node scripts/relay.mjs install --harness all --scope project`

- Claude: `.claude/skills/spec-relay/`
- Codex: `.agents/skills/spec-relay/`
- OpenCode: `.opencode/skills/spec-relay/` and `.opencode/agents/spec-relay-{planner,reviewer,implementer,coordinator}.md`.
  Read-only permissions for planner/reviewer/coordinator, edit/shell for
  implementer. Roles configured for another harness get their OpenCode agent
  file with the documented OpenCode host-preset fallback model and a note.
- User scope: `~/.claude/skills`, `~/.agents/skills`,
  `~/.config/opencode/skills`, `~/.config/opencode/agents`.
