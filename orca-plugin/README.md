# Spec Relay — Orca plugin

Sidebar panel + trusted worker for choosing how Spec Relay runs in Orca.

- Panel: **Spec Relay** (`config`) with an **Execution harness** selector
  (Auto-detect, Claude, Codex, OpenCode, Orca), preset buttons (Claude,
  OpenCode/Orca via OpenRouter, Codex, Qwen4 local), three editors (Planner &
  Reviewer / Implementer / Coordinator), curated verified models, custom model ID input
  and reasoning selection.
- Worker: validates and persists the config in Orca plugin storage and writes
  `~/.config/spec-relay/config.json` (`SPEC_RELAY_CONFIG` and
  `XDG_CONFIG_HOME` respected). The panel offers **Export JSON…** through
  `files.saveAs` if the file cannot be written.
- Manifest: `manifestVersion: 2`, `execution: trusted-worker`, capabilities:
  `storage:own`. Approval is required and never automated by the repository.

## Use

```sh
orca plugin inspect orca-plugin --json
orca plugin install orca-plugin --approve <fingerprint>
orca plugin open local.spec-relay --panel config
```

Or for development:

```sh
orca plugin dev load orca-plugin --approve <fingerprint>
orca plugin open local.spec-relay --panel config
```

## Verify without approving

```sh
orca plugin validate orca-plugin --json
orca plugin test orca-plugin --json
SPEC_RELAY_CONFIG=/tmp/nonexistent-spec-relay.json orca plugin check orca-plugin --json
```

See `../skills/spec-relay/references/orca-plugin.md` for the full contract.
