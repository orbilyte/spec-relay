import fs from 'node:fs'
import path from 'node:path'

const ORCA_MARKERS = [
  'ORCA_TERMINAL_HANDLE',
  'ORCA_SESSION_ID',
  'ORCA_AGENT_SESSION_ID',
  'ORCA_APP_VERSION',
  'ORCA_PAIRING_CODE',
  'ORCA_ENVIRONMENT',
  'ORCA_CHAT_SCRATCH_DIR'
]

function truthy(value) {
  return typeof value === 'string' && value.length > 0 && value !== '0' && value !== 'false'
}

function detectAgent(env) {
  if (truthy(env.CLAUDECODE) || truthy(env.CLAUDE_CODE_ENTRYPOINT) || truthy(env.CLAUDE_SESSION_ID)) {
    return 'claude'
  }
  if (truthy(env.OPENCODE) || truthy(env.OPENCODE_SESSION_ID) || truthy(env.OPENCODE_CLIENT)) {
    return 'opencode'
  }
  if (truthy(env.CODEX_THREAD_ID) || truthy(env.CODEX_SANDBOX) || truthy(env.CODEX_MANAGED_BY)) {
    return 'codex'
  }
  return null
}

/**
 * Detects the harness this process runs in. Orca is the host; the agent running
 * inside it is reported separately in `agent`.
 */
export function detectHarness(env = process.env) {
  const orcaSignals = ORCA_MARKERS.filter((name) => truthy(env[name]))
  const agent = detectAgent(env)

  if (orcaSignals.length > 0) {
    return {
      harness: 'orca',
      agent,
      confidence: 'high',
      reason: `Orca environment detected (${orcaSignals.join(', ')})`,
      signals: orcaSignals
    }
  }
  if (agent) {
    return {
      harness: agent,
      agent,
      confidence: 'high',
      reason: `Environment markers identify ${agent}`,
      signals: [agent]
    }
  }
  if (truthy(env.CODEX_HOME)) {
    return {
      harness: 'codex',
      agent: 'codex',
      confidence: 'low',
      reason: 'Only CODEX_HOME is set; this can also come from a user shell profile',
      signals: ['CODEX_HOME']
    }
  }
  return {
    harness: 'unknown',
    agent: null,
    confidence: 'low',
    reason: 'No harness markers found',
    signals: []
  }
}

export function suggestPreset(detection) {
  const { harness, agent } = detection
  if (harness === 'claude' || agent === 'claude') return 'claude'
  if (harness === 'codex' || agent === 'codex') return 'codex'
  if (harness === 'opencode' || harness === 'orca' || agent === 'opencode') return 'opencode-orca'
  return 'opencode-orca'
}

export function findExecutable(name, env = process.env) {
  const pathValue = env.PATH || ''
  const dirs = pathValue.split(path.delimiter).filter(Boolean)
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, name + ext)
      try {
        fs.accessSync(candidate, fs.constants.X_OK)
        return candidate
      } catch {
        // keep looking
      }
    }
  }
  return null
}

export function detectCommands(env = process.env) {
  const names = ['claude', 'codex', 'opencode', 'orca', 'specify']
  const found = {}
  for (const name of names) found[name] = findExecutable(name, env)
  return found
}
