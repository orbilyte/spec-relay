import { detectCommands, detectHarness } from './detect.mjs'

/**
 * What each execution host can actually do. Nothing here is inferred across
 * harnesses: outside Orca a host may only use itself, and a host without
 * subagents falls back to current-session work with numbered questions.
 */
export const HARNESS_CAPABILITIES = {
  claude: {
    questions: 'tool',
    questionTool: 'AskUserQuestion',
    clickableQuestions: true,
    subagents: true,
    subagentMode: 'Claude Agent tool or fresh claude CLI process (same harness)',
    crossHarness: false,
    workerHarnesses: []
  },
  opencode: {
    questions: 'tool',
    questionTool: 'question',
    clickableQuestions: true,
    subagents: true,
    subagentMode: 'OpenCode subagent files (.opencode/agents) or opencode run (same harness)',
    crossHarness: false,
    workerHarnesses: []
  },
  codex: {
    questions: 'numbered-text',
    questionTool: null,
    clickableQuestions: false,
    subagents: true,
    subagentMode: 'fresh codex exec process or current session (same harness)',
    crossHarness: false,
    workerHarnesses: []
  },
  orca: {
    questions: 'host',
    questionTool: 'orca orchestration ask --options (worker) / item --ask/--option when available',
    clickableQuestions: true,
    subagents: true,
    subagentMode: 'orca orchestration worker-start; may launch claude, codex or opencode workers',
    crossHarness: true,
    workerHarnesses: ['claude', 'codex', 'opencode']
  },
  unknown: {
    questions: 'numbered-text',
    questionTool: null,
    clickableQuestions: false,
    subagents: false,
    subagentMode: 'current session only; no subagent or worker launch',
    crossHarness: false,
    workerHarnesses: []
  }
}

export function harnessCapabilities(host, env = process.env) {
  const base = HARNESS_CAPABILITIES[host] || HARNESS_CAPABILITIES.unknown
  const capabilities = { ...base, workerHarnesses: [...base.workerHarnesses] }
  if (host === 'opencode' && String(env.OPENCODE_ENABLE_QUESTION_TOOL).toLowerCase() === 'false') {
    capabilities.questions = 'numbered-text'
    capabilities.questionTool = null
    capabilities.clickableQuestions = false
    capabilities.questionFallbackReason = 'OPENCODE_ENABLE_QUESTION_TOOL=false in this session'
  }
  return capabilities
}

function pickInstalled(commands) {
  return ['claude', 'codex', 'opencode'].filter((name) => Boolean(commands && commands[name]))
}

function automaticChoice(detection, installed) {
  if (detection.harness === 'orca') return { host: 'orca', source: 'detected' }
  if (['claude', 'codex', 'opencode'].includes(detection.harness)) {
    return { host: detection.harness, source: 'detected' }
  }
  if (installed.length > 0) return { host: installed[0], source: 'installed-fallback' }
  return { host: 'unknown', source: 'safe-fallback' }
}

/**
 * Resolves the execution host:
 *   1. Explicit config `harness` (claude | codex | opencode | orca) when available.
 *   2. Otherwise auto: running host detection, then installed CLIs, then a safe
 *      unknown-host fallback (numbered questions, current session only).
 */
export function resolveHost(config = {}, { env = process.env, commands, detection } = {}) {
  const det = detection || detectHarness(env)
  const cmds = commands || detectCommands(env)
  const installed = pickInstalled(cmds)
  const configured = config.harness && config.harness !== 'auto' ? config.harness : 'auto'
  const warnings = []
  let choice

  if (configured !== 'auto') {
    const available =
      configured === 'orca'
        ? det.harness === 'orca' || Boolean(cmds.orca)
        : Boolean(cmds[configured]) || det.harness === configured || det.agent === configured
    if (available) {
      choice = { host: configured, source: 'config' }
    } else {
      warnings.push(
        `Configured harness "${configured}" is not available (not the running harness and no CLI on PATH); falling back to auto-detection.`
      )
      choice = { ...automaticChoice(det, installed), fallbackFrom: configured }
    }
  } else {
    choice = automaticChoice(det, installed)
  }

  return {
    configured,
    host: choice.host,
    source: choice.source,
    fallbackFrom: choice.fallbackFrom || null,
    detection: det,
    availableHarnesses: installed,
    commands: {
      claude: cmds.claude || null,
      codex: cmds.codex || null,
      opencode: cmds.opencode || null,
      orca: cmds.orca || null,
      specify: cmds.specify || null
    },
    capabilities: harnessCapabilities(choice.host, env),
    warnings
  }
}
