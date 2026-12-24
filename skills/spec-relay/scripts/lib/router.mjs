import { ROLE_NAMES, buildPresetConfig, presetForHost, reasoningLevels, splitVariant } from './presets.mjs'
import { RelayError } from './errors.mjs'
import { resolveHost } from './host.mjs'

const ORCA_AGENT = { claude: 'claude', codex: 'codex', opencode: 'opencode', mock: 'opencode' }

export function variantModel(harness, model, reasoning) {
  if (harness !== 'opencode') return model
  if (model.includes('#')) return model
  return `${model}#${reasoning}`
}

function cliCommand(host, role, model, reasoning) {
  if (host === 'claude') return `claude --model ${model} --effort ${reasoning} -p "<task brief>"`
  if (host === 'codex') return `codex exec -m ${model} -c model_reasoning_effort="${reasoning}" "<task brief>"`
  if (host === 'opencode') {
    return `opencode run --model ${variantModel('opencode', model, reasoning)} --agent spec-relay-${role} "<task brief>"`
  }
  if (host === 'mock') return 'node skills/spec-relay/scripts/relay.mjs smoke'
  return null
}

function orcaWorkerCommand(role, harness, model, reasoning) {
  // An OpenCode model may carry its variant (<model>#<variant>); Orca takes it as --effort.
  const modelId = harness === 'opencode' ? splitVariant(model).id : model
  return [
    'orca orchestration worker-start',
    `--agent ${ORCA_AGENT[harness] || harness}`,
    `--model ${modelId}`,
    `--effort ${reasoning}`,
    '--spec-file <task-brief.md>',
    '--worktree current'
  ].join(' ')
}

function opencodeAgentBody(role, config) {
  const configured = config.roles[role]
  // The OpenCode agent file always runs under OpenCode: roles configured for
  // another harness use the OpenCode/OpenRouter host preset as documented fallback.
  const effective =
    configured.harness === 'opencode'
      ? configured
      : buildPresetConfig(presetForHost('opencode')).roles[role]
  const model = variantModel('opencode', effective.model, effective.reasoning)
  const descriptions = {
    planner: 'Spec Relay planner: turns a spec into plan decisions and risks. Read-only; reports back to the coordinator.',
    implementer: 'Spec Relay implementer: implements numbered Spec Kit tasks, tests, fixes review findings and reports evidence. Fresh context per task.',
    reviewer: 'Spec Relay reviewer: checks the actual implementation (diff, files, tests) against the spec acceptance criteria and answers Pass or Needs Fix. Read-only.',
    coordinator: 'Spec Relay coordinator: cheap coordinating role that decomposes tasks and bundles briefs. Used when a separate coordinator context is needed.'
  }
  const readOnly = role === 'planner' || role === 'reviewer' || role === 'coordinator'
  const prompts = {
    planner:
      'Read only the spec excerpt and task brief you are given. Read the actual code before deciding anything. Never invent files, APIs or commands. Return short decisions, evidence (file paths), risks and open questions. Do not edit files.',
    implementer:
      'Implement the assigned tasks exactly as specified. Read existing code before editing. Never claim a result you did not run: every report line needs evidence (file path, command, output). Run the named tests, fix failures and report files changed, commands run, results and assumptions. Do not expand scope.',
    reviewer:
      'Do not edit files. Inspect the actual diff and relevant files yourself; re-run the relevant checks where possible instead of trusting the implementer summary. Judge against the acceptance criteria in the brief. Answer with a verdict line "Verdict: PASS" or "Verdict: NEEDS_FIX", then concrete file-referenced findings with evidence. Never invent test output.',
    coordinator:
      'Coordinate without silently deciding product questions. Keep briefs small: spec excerpt, task description, relevant test results only. Record evidence, escalate real blockers and keep progress in state.json.'
  }
  const permissions = readOnly
    ? [
        'permissions:',
        '  - action: "*"',
        '    resource: "*"',
        '    effect: deny',
        '  - action: read',
        '    resource: "*"',
        '    effect: allow',
        '  - action: glob',
        '    resource: "*"',
        '    effect: allow',
        '  - action: grep',
        '    resource: "*"',
        '    effect: allow',
        '  - action: skill',
        '    resource: "*"',
        '    effect: allow'
      ]
    : []
  const fallbackNote =
    configured.harness === 'opencode'
      ? ''
      : `\nNote: configured role harness is "${configured.harness}"; inside OpenCode this agent uses the OpenCode host preset model ${effective.model}.`
  return (
    [
      '---',
      `description: ${descriptions[role]}`,
      'mode: subagent',
      `model: ${model}`,
      ...permissions,
      '---',
      '',
      prompts[role],
      '',
      'Load the spec-relay skill (SKILL.md and references/) for the full workflow. Role mapping comes from the effective spec-relay config.' +
        fallbackNote
    ].join('\n') + '\n'
  )
}

export function renderOpencodeAgent(role, config) {
  if (!ROLE_NAMES.includes(role)) throw new RelayError('unknown_role', `Unknown role "${role}"`)
  return opencodeAgentBody(role, config)
}

/**
 * Routes one role to a concrete model and execution mode for the resolved host.
 * Outside Orca a role configured for another harness falls back to the host's
 * own preset model; inside Orca any claude/codex/opencode role can be launched.
 */
export function routeRole(config, role, { env = process.env, hostInfo } = {}) {
  if (!ROLE_NAMES.includes(role)) {
    throw new RelayError('unknown_role', `Unknown role "${role}". Available: ${ROLE_NAMES.join(', ')}`)
  }
  const assignment = config.roles[role]
  const { harness, model } = assignment
  const reasoning = harness === 'opencode' ? splitVariant(model, assignment.reasoning).effort : assignment.reasoning
  const host = hostInfo || resolveHost(config, { env })
  const notes = []
  if (harness === 'opencode') {
    notes.push(
      'Orca worker-start takes the OpenCode reasoning as --effort (terminal mode needs OpenCode 2.x) and refuses a level it cannot confirm for the model; agent files and `opencode run` carry it as the variant (<model>#<reasoning>).'
    )
  }
  if (harness === 'claude') {
    notes.push(
      'Claude model IDs come from `orca agent models --agent claude`; use the full ID such as claude-opus-5-5 in CLI flags and the alias or full ID in subagent calls.'
    )
  }
  if (harness === 'codex') {
    notes.push('Codex reasoning is passed as model_reasoning_effort; pass the model with --model or -m.')
  }
  if (harness === 'mock') {
    notes.push('Mock harness: no paid calls, used by `relay smoke`.')
  }

  const cli = cliCommand(harness, role, model, reasoning)
  const orcaWorkerStart = orcaWorkerCommand(role, harness, model, reasoning)
  const subagent = {
    claude: { tool: 'Agent', model, effort: reasoning, freshContext: true },
    opencode: {
      agentId: `spec-relay-${role}`,
      agentFile: `.opencode/agents/spec-relay-${role}.md`,
      model: variantModel('opencode', model, reasoning)
    },
    codex: {
      method: 'fresh `codex exec` process or orca orchestration worker-start',
      model,
      reasoning
    },
    orca: { method: orcaWorkerStart, host: host.host },
    mock: { method: 'relay smoke', model, reasoning }
  }[harness]

  let execution
  if (harness === 'mock') {
    execution = { mode: 'mock', executable: true, targetHarness: 'mock', model, reasoning }
  } else if (host.host === 'orca') {
    execution = {
      mode: 'orca-worker',
      executable: true,
      targetHarness: harness,
      model,
      reasoning,
      command: orcaWorkerStart,
      notes: []
    }
  } else if (host.host === 'unknown') {
    execution = {
      mode: 'current-session',
      executable: true,
      targetHarness: null,
      model,
      reasoning,
      command: null,
      notes: [
        `No harness detected and no CLI (claude, codex, opencode) found on PATH: execute the "${role}" role in the current session (switch model manually if the UI allows it). Questions use numbered options; there is no subagent or worker launch.`
      ]
    }
  } else if (host.host === harness) {
    const mode =
      host.host === 'claude' ? 'claude-subagent' : host.host === 'opencode' ? 'opencode-subagent' : 'codex-process'
    const executionNotes = []
    if (host.host === 'codex') {
      executionNotes.push('Use a fresh `codex exec` process for a clean context; if unavailable, continue in the current session.')
    }
    if (host.host === 'claude') {
      executionNotes.push('Use the Agent tool with this model when available; otherwise run the fresh claude CLI command or continue in the current session.')
    }
    execution = {
      mode,
      executable: true,
      targetHarness: harness,
      model,
      reasoning,
      command: cli,
      notes: executionNotes
    }
  } else {
    const fallbackPreset = presetForHost(host.host)
    const fallbackRole = buildPresetConfig(fallbackPreset).roles[role]
    execution = {
      mode: 'host-fallback',
      executable: true,
      targetHarness: host.host,
      model: fallbackRole.model,
      reasoning: fallbackRole.reasoning,
      requested: { harness, model, reasoning },
      command: cliCommand(host.host, role, fallbackRole.model, fallbackRole.reasoning),
      notes: [
        `Role "${role}" is configured for ${harness} (${model}), but the active host is ${host.host} and cannot launch other harnesses outside Orca. Fall back to the ${fallbackPreset} preset model ${fallbackRole.model} (${fallbackRole.reasoning}) in a ${host.host} subagent/process, or run inside Orca to launch ${harness}.`
      ]
    }
  }

  return {
    role,
    harness,
    model,
    reasoning,
    opencodeModel: harness === 'opencode' ? variantModel(harness, model, reasoning) : undefined,
    supportedReasoning: reasoningLevels(harness, model),
    host: { configured: host.configured, host: host.host, source: host.source, capabilities: host.capabilities, warnings: host.warnings },
    effective: {
      harness: execution.targetHarness || harness,
      model: execution.model,
      reasoning: execution.reasoning,
      mode: execution.mode
    },
    // The limit belongs to the configured model, not to a fallback.
    maxTaskMinutes: role === 'implementer' && execution.mode !== 'host-fallback' ? config.limits.maxTaskMinutes : undefined,
    execution,
    subagent,
    launch: { orcaWorkerStart, cli },
    notes: [...notes, ...(execution.notes || [])]
  }
}

export function routeAll(config, options = {}) {
  const hostInfo = options.hostInfo || resolveHost(config, options)
  const out = {}
  for (const role of ROLE_NAMES) out[role] = routeRole(config, role, { ...options, hostInfo })
  return out
}
