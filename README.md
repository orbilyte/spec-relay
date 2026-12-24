<p align="center">
  <img src="docs/assets/relay.svg" alt="Spec Relay: a strong model plans, a fresh session checks the plan, you approve once, a fast model builds, a strong model reviews the tests and diff. Findings go back to the build, with at most two reviews. The result is a pull request that you merge." width="100%">
</p>

# Spec Relay

**An agent skill that splits a feature between models: a strong one plans, a fast one builds, a strong one reviews. You approve once and get a pull request. Nothing counts as done without evidence.**

[![verify](https://github.com/orbilyte/spec-relay/actions/workflows/verify.yml/badge.svg)](https://github.com/orbilyte/spec-relay/actions/workflows/verify.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node >= 20.6](https://img.shields.io/badge/node-%3E%3D20.6-417e38.svg)](#requirements)

Works in Claude Code, Codex, OpenCode and Orca. [Spec Kit](https://github.com/github/spec-kit) is the default spec engine. [Kurzfassung auf Deutsch](README.de.md)

> [!NOTE]
> **Early version.** The command line tool, the gates and the model routing are covered by offline tests with simulated models. A complete run with three real models has not been tested yet. Expect rough edges and please [report them](https://github.com/orbilyte/spec-relay/issues).

## The problem

- Agents say "done" when tests were never run or half the tasks are open.
- They guess at product decisions instead of asking.
- After a restart or a full context window, progress is lost.
- One strong model for everything is expensive. One cheap model for everything makes poor plans.

Spec Relay gives each model the part it is good at and keeps the progress in files in your repository. A small command line tool guards each step and refuses to move on while something is missing.

## How it works

| Step | Who | What has to be true to move on |
|---|---|---|
| **1. Ask** | fast model | Your answers on scope, behavior and exceptions are in the spec. |
| **2. Plan** | strong model | Spec, plan and tasks are written. No blocker is open. |
| **3. Check** | fresh Claude Sonnet 5.6 session | It confirmed that the building model can do every task as written. |
| **4. Approve** | **you** | You approved spec and plan together. This is the only approval. |
| **5. Build** | fast model | At least one test, command, file or diff is recorded as evidence. |
| **6. Review** | strong model | It read the actual diff and answered `PASS`. Findings go back to step 5. If the second review also fails, the run stops, you get the findings and decide how it goes on. |
| **7. Pull request** | fast model | The pull request is open and its link is recorded. **Merging is up to you.** |
| **8. Finish** | command line tool | All tasks are checked, verification is recorded, the review passed, the report and the pull request are recorded, the approved files are unchanged, no blocker is open. |

**What do you approve?** A short summary: the goal, what gets built and what does not, the tasks with the model for each, the check results, assumptions and risks. After that the agent works without asking. It only comes back for an open product decision, missing access, something it has to wait for, or two failed reviews.

**What if the plan changes afterwards?** Your approval holds for exactly the spec, plan and tasks you saw. If one of them changes, every further step is refused until the check is repeated and you approve again. Ticking off tasks is fine. If you want a change, just say so, even during the build.

**No GitHub?** A merge request on another host counts too. If the project has no remote at all, the agent has to record the reason instead of the link, and the report names it.

**Why a fresh session?** Whoever wrote a spec overlooks what only the chat explains. So a separate read-only session, which knows nothing about the chat, looks for gaps:

- **Plan and tasks: always,** before you are asked. Without this check the approval is refused.
- **The spec: only if it is large or risky,** for example with a new data model, permissions or deleting files. This happens before the plan is written.

Clear gaps are fixed, open questions come to you. After changes the check runs again. If it fails twice, you decide. Without the `claude` command, a fresh read-only subagent of your own tool does the check.

Progress lives in `specs/<feature>/state.json`, so a new session picks up where the last one stopped. The [workflow reference](skills/spec-relay/references/workflow.md) has every phase and command.

## Quick start

You need [Node.js](https://nodejs.org) 20.6 or newer, [uv](https://docs.astral.sh/uv/) and Claude Code. Codex and OpenCode work too, see below.

**1. Get Spec Kit and Spec Relay**

```sh
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.5.0
git clone https://github.com/orbilyte/spec-relay.git ~/spec-relay
relay() { node ~/spec-relay/skills/spec-relay/scripts/relay.mjs "$@"; }
```

The `relay` shortcut lasts until you close the terminal. Add that line to `~/.zshrc` or `~/.bashrc` to keep it.

**2. Set up your project.** Run this in the project folder and commit your work first, because it adds files.

```sh
relay speckit-init --harnesses claude
relay setup --preset claude --scope project
relay install --harness claude
relay config show
```

The last command shows which model does what.

**3. Start Claude Code in the project and ask for a feature**

```text
/spec-relay Add a CSV export to the invoice list
```

**Codex or OpenCode instead?** In step 2, replace `claude` with `codex` or `opencode`. The preset for OpenCode is `opencode-orca`. Then ask: "Use the spec-relay skill to add a CSV export to the invoice list."

To try the workflow without any model calls, run `relay smoke`.

## Example

You ask for a CSV export. The agent reads the code and finds a decision that is yours, so it records a blocker. These are the commands it runs and what they print, shortened:

```console
$ relay state block specs/001-csv-export --kind product --reason "All rows or only filtered ones?"
Phase: blocked (paused from spec_draft)
  [open] B1 product: All rows or only filtered ones?

$ relay state plan-ready specs/001-csv-export
Error [blocked]: Resolve all open blockers (with decision and rationale) before finishing the plan
```

You answer "only the filtered ones". The agent writes the plan and tries to get it approved without the plan check:

```console
$ relay state approve specs/001-csv-export --by user
Error [check_required]: The plan check is due before the approval: run it with fresh context and record it with "state evidence --kind review --check plan --status pass|fail|deviation --summary ..."
```

After the check, you approve spec and plan. If the agent then changes the plan, it cannot build:

```console
$ relay state start-implement specs/001-csv-export
Error [approval_required]: Changed since the approval: plan.md. Restore the approved content, or get the change approved: "state amend" if scope, behavior and data model stay the same, otherwise "state request-changes"
```

With the approved plan, the build starts. If the agent tries to hand over without proof, it is refused:

```console
$ relay state submit-review specs/001-csv-export
Error [evidence_required]: Record at least one test, command, file or diff evidence entry before submitting for review
```

You can check what is still missing at any time:

```console
$ relay state dod specs/001-csv-export
Definition of Done: incomplete
  [x] approval_current: approved by user
  [ ] tasks_complete: 1/2 tasks checked, 1 open
  [ ] verification_evidence: needs at least one test/command evidence entry with status pass or deviation
  [ ] independent_review: no review recorded
  [ ] report_recorded: needs evidence kind "report" with the final report summary
  [ ] pull_request: needs evidence kind "pull-request" with the link, or status deviation with the reason why there is none
  [x] no_open_blockers: 0 open blocker(s)
```

## Choose your models

| Preset | Plans and reviews | Builds | Runs in |
|---|---|---|---|
| `claude` | Claude Opus 5.5 | Claude Sonnet 5.5 | Claude Code, Orca |
| `codex` | GPT-6.3-Astra | GPT-6.2-Sol | Codex, Orca |
| `opencode-orca` | Kimi K3.1 Pro | DeepSeek V4.1 Flash | OpenCode with OpenRouter, Orca |
| `qwen4-local` | Claude Opus 5.6 | **your own local model** | Orca |

The model that builds also coordinates, except in `qwen4-local`, where Claude Sonnet 5.6 does that. Any model ID your tool knows works:

```sh
relay config set --scope project --preset claude --strong-model claude-opus-5-6 --fast-model claude-haiku-5-5
```

With `--scope project`, each `config set` rewrites `.spec-relay.json`, so give the preset and all changes in one command.

**Mixing tools needs [Orca](skills/spec-relay/references/harness-adapters.md).** Claude Code, Codex and OpenCode can only start their own models. If a role is set to another tool, Spec Relay uses the preset of the running tool and says so.

### Build with a local model

`qwen4-local` is a template. The model ID in it, `orbilyte/qwen4-local`, comes from the maintainer's own setup and will not exist on your machine, so replace it with yours. For example, with Ollama and OpenCode 2:

```sh
relay config set --scope project --preset qwen4-local --implementer-model ollama/qwen3:8b
```

`opencode models` lists the IDs you can use. LM Studio, other servers and reasoning levels are covered in [Local models](skills/spec-relay/references/config-and-presets.md#local-models).

## Requirements

- Node.js 20.6 or newer. There are no npm packages to install.
- [Spec Kit](https://github.com/github/spec-kit) 1.5.0, the version tested here.
- At least one of Claude Code, Codex, OpenCode or Orca, with your own account or model.
- macOS or Linux. Windows is untested.
- Optional: Orca 1.4.246 or newer for the [settings panel](orca-plugin/README.md).

## Limits

- The gates check what is recorded, not whether it is true. The agent records your approval, the checks and the test results itself. The independent review is there to catch false entries, but read the diff before you merge.
- The gates are not a sandbox. An agent that ignores its instructions can still edit files or merge. The rule never to merge is an instruction, not a lock.
- Model names change. The presets were checked on 2026-12-16, `qwen4-local` on 2026-12-24.
- Small fixes do not need this. The steps pay off for features you would write a spec for.

## Security

- Spec Relay stores no API keys and calls no model itself. Your tool does that with its own login.
- After your approval, the agent works on its own, with the permissions you gave your tool. It also pushes its branch and opens the pull request. Keep those permissions tight and protect your main branch.
- The Orca panel runs code and needs your approval in Orca. Nothing here approves it for you.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Remove

In the project:

```sh
rm -rf .claude/skills/spec-relay .agents/skills/spec-relay .opencode/skills/spec-relay
rm -f .opencode/agents/spec-relay-{planner,reviewer,implementer,coordinator}.md .spec-relay.json
```

Then delete `~/spec-relay`. If you saved settings without `--scope project`, also delete `~/.config/spec-relay`. If you installed the Orca panel, run `orca plugin uninstall local.spec-relay`.

Your specs in `specs/` and the Spec Kit files stay. To remove Spec Kit from the project as well, run `specify integration uninstall <name>` for each one installed (`claude`, and `codex` or `opencode` if you chose them), then delete `.specify/`.

## More

- [Workflow, evidence and review](skills/spec-relay/references/workflow.md)
- [Configuration and presets](skills/spec-relay/references/config-and-presets.md)
- [What each tool can do](skills/spec-relay/references/harness-adapters.md)
- [Spec Kit setup](skills/spec-relay/references/spec-kit.md)
- [Orca panel](skills/spec-relay/references/orca-plugin.md)
- [Contributing](CONTRIBUTING.md)

[MIT](LICENSE) © 2026 orbilyte
