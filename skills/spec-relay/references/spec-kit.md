# Spec Kit setup (default engine)

Spec Relay is a generic agent skill; **Spec Kit** (`github/spec-kit`, `specify`
CLI) is its concrete default engine for spec, plan and tasks artifacts. This
repository was initialized with `specify 1.5.0` (recorded in
`.specify/init-options.json`). No Spec Relay step depends on Orca; all harnesses
share the same `.specify/` scripts and templates.

## Install the CLI (once per machine)

```sh
uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.5.0
specify --version
```

## Initialize a project (reproducible, idempotent)

```sh
# from the project root
node <path-to-skill>/scripts/relay.mjs speckit-init
```

Equivalent manual steps:

```sh
specify init . --here --force --non-interactive --integration claude --script sh
specify integration install codex
specify integration install opencode
```

What gets installed:

- `.specify/` with `memory/constitution.md`, `templates/` (spec, plan, tasks,
  checklist, constitution), `scripts/bash/` (create feature, setup plan/tasks,
  prerequisites), `integration.json`, per-integration manifests.
- Claude: `.claude/skills/speckit-*/SKILL.md` (skills mode).
- Codex: `.agents/skills/speckit-*/SKILL.md` (skills mode).
- OpenCode: `.opencode/commands/speckit.*.md` (slash commands, e.g.
  `/speckit.specify`, `/speckit.plan`, `/speckit.tasks`).

The `speckit-*` names come from Spec Kit itself and stay unchanged; the Spec
Relay skill ID is `spec-relay` in its own folders. Spec Kit 1.5.0 supports
multi-install for these three integrations, so all can live in the same
project. Update with `specify integration upgrade` or re-run
`specify init . --here --force` when the CLI version changes.

## Use in a feature

1. `specify` creates/updates `specs/<nnn>-<slug>/spec.md` (via the harness
   command or `.specify/scripts/bash/create-new-feature.sh --json --short-name <slug> "<desc>"`).
2. `.specify/scripts/bash/setup-plan.sh --json` fills `plan.md`/research.
3. The tasks step fills `tasks.md`.
4. Spec Relay tracks gates, blockers, evidence and review state separately in
   `specs/<feature>/state.json` and mirrors blockers/assumptions in
   `specs/<feature>/blockers.md`. `state finish` verifies all `tasks.md`
   checkboxes are `[x]` as part of the Definition of Done.

If a harness is unavailable, the skill still works with the default `claude`
integration files; the `.specify/` scripts and templates are shared.

## Official CLI verification used here

- `specify --version` → `specify 1.5.0`
- `specify integration list` → claude, codex and opencode are multi-install safe
- `specify integration install codex` / `specify integration install opencode`
  succeeded after the initial Claude init; `relay speckit-init` is idempotent.
