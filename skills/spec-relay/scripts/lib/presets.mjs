// Built-in presets. Model IDs below were verified on 2026-12-16 against:
//   - orca agent models --agent claude|codex|opencode --json
//   - ~/.cache/opencode/models.json (OpenCode model catalog)
// Opus 5.6, Sonnet 5.6 and orbilyte/qwen4-local (custom OpenCode provider) were verified on 2026-12-24.
// Re-check them with `relay models --harness <claude|codex|opencode>` when a provider ships new models.

export const CONFIG_VERSION = 1
export const ROLE_NAMES = ['planner', 'implementer', 'reviewer', 'coordinator']
export const ROLE_HARNESSES = ['claude', 'opencode', 'codex', 'mock']
export const HARNESS_SELECTION = ['auto', 'claude', 'codex', 'opencode', 'orca']
export const HOST_PRESET = {
  claude: 'claude',
  codex: 'codex',
  opencode: 'opencode-orca'
}
export const DEFAULT_LIMITS = { maxReviewRounds: 2 }
export const DEFAULT_HARNESS = 'auto'

export const MODEL_CATALOG = {
  claude: [
    { id: 'claude-opus-5-6', label: 'Opus 5.6' },
    { id: 'claude-opus-5-5', label: 'Opus 5.5' },
    { id: 'claude-fable-5-2', label: 'Fable 5.2' },
    { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }
  ],
  codex: [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
    { id: 'gpt-6-sol', label: 'GPT-6-Sol' },
    { id: 'gpt-6-luna', label: 'GPT-6-Luna' }
  ],
  opencode: [
    { id: 'openrouter/moonshotai/kimi-k3.1-pro', label: 'OpenRouter · Kimi K3.1 Pro' },
    { id: 'openrouter/deepseek/deepseek-v4.1-flash-1214', label: 'OpenRouter · DeepSeek V4.1 Flash 1214' },
    { id: 'openrouter/anthropic/claude-opus-5.5', label: 'OpenRouter · Claude Opus 5.5' },
    { id: 'openrouter/anthropic/claude-sonnet-5.5', label: 'OpenRouter · Claude Sonnet 5.5' },
    { id: 'openrouter/openai/gpt-6.3-astra', label: 'OpenRouter · GPT-6.3-Astra' },
    { id: 'openrouter/z-ai/glm-5.3', label: 'OpenRouter · GLM-5.3' },
    { id: 'orbilyte/qwen4-local', label: 'Qwen4 local' }
  ]
}

export const REASONING_LEVELS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  opencode: ['low', 'high', 'max'],
  mock: ['high']
}

// Models whose reasoning levels differ from their harness default.
export const MODEL_REASONING = {
  'orbilyte/qwen4-local': ['low', 'high', 'xhigh']
}

/** Splits <model>#<variant>; the variant wins over the separate reasoning value. */
export function splitVariant(model, reasoning) {
  const [id, variant] = model.trim().split('#')
  return { id, effort: variant || reasoning }
}

export function reasoningLevels(harness, model) {
  return MODEL_REASONING[splitVariant(model).id] || REASONING_LEVELS[harness] || []
}

function roles(harness, strongModel, fastModel, strongReasoning, fastReasoning) {
  return {
    planner: { harness, model: strongModel, reasoning: strongReasoning },
    reviewer: { harness, model: strongModel, reasoning: strongReasoning },
    implementer: { harness, model: fastModel, reasoning: fastReasoning },
    coordinator: { harness, model: fastModel, reasoning: fastReasoning }
  }
}

export const PRESETS = {
  claude: {
    name: 'claude',
    title: 'Claude',
    description: 'Opus 5.5 plans and reviews, Sonnet 5.5 implements and coordinates.',
    roles: roles('claude', 'claude-opus-5-5', 'claude-sonnet-5-5', 'high', 'high')
  },
  'opencode-orca': {
    name: 'opencode-orca',
    title: 'OpenCode / Orca (OpenRouter)',
    description: 'Kimi K3.1 Pro plans and reviews, DeepSeek V4.1 Flash 1214 implements and coordinates, both via OpenRouter in OpenCode.',
    roles: roles('opencode', 'openrouter/moonshotai/kimi-k3.1-pro', 'openrouter/deepseek/deepseek-v4.1-flash-1214', 'high', 'high')
  },
  codex: {
    name: 'codex',
    title: 'Codex',
    description: 'GPT-6.3-Astra plans and reviews, GPT-6.2-Sol implements and coordinates.',
    roles: roles('codex', 'gpt-6.3-astra', 'gpt-6.2-sol', 'high', 'medium')
  },
  'qwen4-local': {
    name: 'qwen4-local',
    title: 'Qwen4 local (Claude plans)',
    description: 'Opus 5.6 plans and reviews, Sonnet 5.6 coordinates, a local model implements via OpenCode. Runs in Orca. Template: set your own model with config set --implementer-model.',
    harness: 'orca',
    // A local model can get stuck. A flawless task took 25 minutes, so less than 30 is too short.
    limits: { maxTaskMinutes: 30 },
    roles: {
      ...roles('claude', 'claude-opus-5-6', 'claude-sonnet-5-6', 'high', 'high'),
      implementer: { harness: 'opencode', model: 'orbilyte/qwen4-local', reasoning: 'high' }
    }
  }
}

export const PRESET_NAMES = Object.keys(PRESETS)

export function getPreset(name) {
  const preset = PRESETS[name]
  if (!preset) return null
  return {
    version: CONFIG_VERSION,
    preset: preset.name,
    harness: preset.harness || DEFAULT_HARNESS,
    roles: structuredClone(preset.roles),
    limits: { ...DEFAULT_LIMITS, ...preset.limits }
  }
}

export function buildPresetConfig(name) {
  const preset = getPreset(name)
  if (!preset) {
    throw new Error(`Unknown preset "${name}". Available: ${PRESET_NAMES.join(', ')}`)
  }
  return preset
}

export function listPresets() {
  return PRESET_NAMES.map((name) => {
    const { harness, roles, limits } = getPreset(name)
    const { title, description } = PRESETS[name]
    return { name, title, description, harness, roles, limits }
  })
}

export function presetForHost(host) {
  return HOST_PRESET[host] || null
}
