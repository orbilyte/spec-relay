# Orca configuration panel

`orca-plugin/` contains a trusted-worker plugin with one components sidebar
panel, **Spec Relay**, for choosing the execution harness and the role
models without editing JSON.

## What it does

- **Execution harness** selector: Auto-detect, Claude, Codex, OpenCode or Orca
  (stored as top-level `harness`). Auto uses the running host then installed
  CLIs; Orca can launch Claude, Codex and OpenCode workers, while other hosts
  stay within their own harness (see `harness-adapters.md`).
- Preset buttons: Claude, OpenCode/Orca (OpenRouter), Codex (preserves the
  selected execution harness) and Qwen4 local (sets it to Orca).
- Three editors: Planner & Reviewer (strong), Implementer and Coordinator (fast),
  each with harness, curated model list (verified IDs, including OpenRouter
  models through OpenCode), a custom-model input, plus reasoning level.
- **Save configuration** sends `config.save` to the plugin worker. The worker
  validates the shape, stores the selection in Orca plugin storage
  (`storage:own`) and writes the shared file
  `~/.config/spec-relay/config.json` (respects `$SPEC_RELAY_CONFIG` and
  `$XDG_CONFIG_HOME`). That is the file `relay.mjs config show` reads.
- **Export JSON…** uses Orca's `files.saveAs` dialog as a fallback when the
  worker cannot write the file (or when the user prefers to place it elsewhere).
  Import that file with `relay config import --file <path>`, or save it as
  `~/.config/spec-relay/config.json`.

Why this path: Orca's plugin API has no general "write arbitrary file" method.
The worker runs out-of-process Node (trusted-worker profile), so it can write
the shared file directly; the panel also keeps the config in plugin storage and
offers the save-dialog export as a portable fallback.

## Install and approve in Orca

The plugin needs approval because it runs worker code (`trusted-worker`) and
requests `storage:own`. Put the repo (or `orca-plugin/` folder) into Orca via
the plugin UI or CLI, then approve only if you trust it:

```sh
orca plugin inspect orca-plugin --json        # show contributions and access
orca plugin install orca-plugin --approve <fingerprint>
orca plugin open local.spec-relay --panel config
```

For development without global install:

```sh
orca plugin dev load orca-plugin --approve <fingerprint>
orca plugin open local.spec-relay --panel config
```

(Without a global install the plugin key is `local.spec-relay`; a Git/catalog
install uses `orbilyte.spec-relay`.)

## Verify without approving

```sh
orca plugin validate orca-plugin --json
orca plugin test orca-plugin --json
SPEC_RELAY_CONFIG=/tmp/nonexistent.json orca plugin check orca-plugin --json
SPEC_RELAY_CONFIG=/tmp/nonexistent.json orca plugin shot orca-plugin --scenario storedConfig --out shot.png --json
```

Tests cover the worker (default/load/save/reload from disk, failed-write
fallback, invalid config and invalid harness selection) and the panel (load,
preset switch, execution harness selection, save request, warning fallback,
group harness switch).
