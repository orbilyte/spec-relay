# Contract: Orca Plugin

Manifest: `orca-plugin/orca-plugin.json`

- `manifestVersion: 2`, `id: spec-relay`, `name: Spec Relay`,
  `execution: trusted-worker`, `pluginApi: 1`, `engines.orca: >=1.4.246`
- `main: src/worker.ts`
- Panel: `{ id: "config", title: "Spec Relay", entry: "src/panel.tsx", ui: "components" }`
- Capabilities: `storage:own` only
- Approval: required because it runs worker code; never approved or enabled
  automatically by repo tooling/tests.

Worker requests (declared in `src/protocol.ts`):

| Request | Input | Output |
|---|---|---|
| `config.load` | — | `{ config: RelayConfig, source: "file" \| "storage" \| "default", path: string }` |
| `config.save` | `{ config: RelayConfig }` | `{ saved: boolean, path: string, config: RelayConfig, error?: string }` |

Behavior:

- `config.load` prefers a valid config file, then plugin storage key `config`,
  then the built-in OpenCode/Orca preset.
- `config.save` rejects invalid configs (missing roles/model/reasoning or
  unknown `harness` selection) with `invalid_config`; otherwise normalizes
  (`harness` defaults to `auto`), stores it under key `config` and tries to
  write `resolveConfigPath(process.env)` as pretty JSON. A write failure returns
  `saved: false` with `error`; the panel then recommends **Export JSON…**
  (`files.saveAs`).
- Panel: Execution harness selector (`auto|claude|codex|opencode|orca`), preset
  buttons (Claude, OpenCode/Orca (OpenRouter), Codex preserve the selected
  harness; Qwen4 local sets Orca), and three editors (planner+reviewer,
  implementer, coordinator)
  with harness, curated verified model options plus custom-model input, and
  reasoning selection. Switching a group harness loads that harness's default
  model and reasoning for the group.
