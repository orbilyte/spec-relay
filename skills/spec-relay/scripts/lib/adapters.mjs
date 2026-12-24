// Harness adapters for the one thing that differs most between agents:
// asking the user structured questions. Tools are used when the harness has
// them; every harness also has a plain numbered-text fallback.

export const QUESTION_ADAPTERS = {
  claude: {
    harness: 'claude',
    tool: 'AskUserQuestion',
    kind: 'tool',
    description: 'Claude Code / Claude App question tool with clickable options.',
    fallback: 'numbered-text'
  },
  opencode: {
    harness: 'opencode',
    tool: 'question',
    kind: 'tool',
    description: 'OpenCode question tool (one question with option list; enable it when OPENCODE_ENABLE_QUESTION_TOOL=false in the session).',
    fallback: 'numbered-text'
  },
  orca: {
    harness: 'orca',
    tool: 'orca orchestration ask --question <text> --options <csv>',
    kind: 'host',
    description: 'In Orca worker sessions, ask the coordinator with orchestration ask and --options. In Orca bot item chats, use item questions (--ask/--option) when the running version exposes them.',
    fallback: 'numbered-text'
  },
  codex: {
    harness: 'codex',
    tool: null,
    kind: 'text',
    description: 'Codex CLI has no interactive question tool; ask with numbered options in normal text and end the turn.',
    fallback: 'numbered-text'
  },
  unknown: {
    harness: 'unknown',
    tool: null,
    kind: 'text',
    description: 'No harness detected: ask with numbered options in normal text and end the turn.',
    fallback: 'numbered-text'
  }
}

export function questionAdapter(harness, env = process.env) {
  const base = QUESTION_ADAPTERS[harness] || QUESTION_ADAPTERS.unknown
  if (base.kind !== 'tool') return { ...base, mode: base.kind === 'host' ? 'host' : 'numbered-text' }
  if (harness === 'opencode' && String(env.OPENCODE_ENABLE_QUESTION_TOOL).toLowerCase() === 'false') {
    return {
      ...base,
      mode: 'numbered-text',
      tool: null,
      overrideReason: 'OPENCODE_ENABLE_QUESTION_TOOL=false in this session'
    }
  }
  return { ...base, mode: 'tool' }
}

/**
 * Renders a question with numbered options. Used directly as fallback and as the
 * canonical text carried inside tool calls.
 */
export function formatNumberedQuestion({ id, question, header, options = [], multiSelect = false }) {
  const lines = []
  if (header) lines.push(`## ${header}`)
  if (id) lines.push(`(${id})`)
  lines.push(question)
  if (options.length > 0) {
    lines.push('')
    options.forEach((option, index) => {
      lines.push(`${index + 1}. ${option.label}${option.description ? ` - ${option.description}` : ''}`)
    })
    lines.push('')
    lines.push(
      multiSelect
        ? 'Reply with numbers separated by commas (for example: 1, 3).'
        : 'Reply with the number or the option label.'
    )
  }
  return lines.join('\n')
}

export function parseNumberedAnswer(answer, options = []) {
  if (typeof answer !== 'string') return null
  const trimmed = answer.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const index = Number(trimmed) - 1
    return options[index] ? options[index].label : null
  }
  const lower = trimmed.toLowerCase()
  const exact = options.find((option) => option.label.toLowerCase() === lower)
  if (exact) return exact.label
  const withoutPrefix = options.find((option) => option.label.toLowerCase().replace(/^[a-z0-9]+\.\s*/, '') === lower)
  if (withoutPrefix) return withoutPrefix.label
  return null
}

/**
 * Turns structured questions into the payload a harness adapter needs.
 * Tool answers are keyed by question text/header, text answers are parsed back.
 */
export async function askUser(adapter, payload, handlers = {}) {
  const { askTool, askHost, askText } = handlers
  if (adapter.mode === 'tool' && typeof askTool === 'function') {
    return askTool(payload)
  }
  if (adapter.mode === 'host' && typeof askHost === 'function') {
    return askHost(payload)
  }
  if (typeof askText !== 'function') {
    const err = new Error('No question handler available')
    err.code = 'question_unavailable'
    throw err
  }
  const text = formatNumberedQuestion(payload)
  const raw = await askText(text)
  const options = payload.options || []
  if (options.length === 0) return { raw, answers: {} }
  const picked = parseNumberedAnswer(raw, options)
  return {
    raw,
    answers: { [payload.id || payload.header || payload.question]: picked },
    selected: picked
  }
}
