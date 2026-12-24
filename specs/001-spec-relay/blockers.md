# Blockers — 001-spec-relay

Mirrored from `state.json` by the relay CLI. Status is `open` or `resolved`; resolving a blocker requires a decision and a rationale.

| ID | Kind | Status | Reason | Decision | Rationale | Opened | Resolved |
|---|---|---|---|---|---|---|---|
| B1 | product | resolved | Project name and scope: rename to the generic agent skill Spec Relay | spec-relay as a generic agent skill with Spec Kit as the default engine | User confirmed the name, Agent Skills compatibility and harness selection | 2026-12-16T21:34:52.538Z | 2026-12-16T21:34:52.667Z |
| B2 | product | resolved | Blocker gate, evidence, independent review and Definition of Done as the binding product core | Blocker gate, evidence, independent review, max. 2 rounds and Definition of Done are all mandatory | User confirmed verified completion as the product core | 2026-12-16T21:34:52.604Z | 2026-12-16T21:34:52.729Z |

## Recorded assumptions (technical, reversible defaults)

| Kind | Assumption | Recorded |
|---|---|---|
| technical-default | The Orca plugin worker writes the shared config directly as trusted-worker Node; fallback is the files.saveAs JSON export | 2026-12-16T21:34:52.790Z |
| technical-default | Outside Orca only the running host is used; roles configured for another harness fall back to the host preset | 2026-12-16T21:34:52.851Z |
| technical-default | Orca worker-start does not support --effort for OpenCode; reasoning is carried as #variant in OpenCode agents | 2026-12-16T21:34:52.913Z |
