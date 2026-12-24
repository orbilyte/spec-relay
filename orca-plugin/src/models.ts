import type { RelayConfig, RelayRole, RoleAssignment } from './protocol'

// Verified 2026-12-16 against `orca agent models --agent claude|codex|opencode --json`
// and the OpenCode model catalog; Opus 5.6, Sonnet 5.6 and orbilyte/qwen4-local on 2026-12-24. Keep in sync with skills/spec-relay/scripts/lib/presets.mjs.

export const HARNESS_OPTIONS = [
  { value: 'claude', label: 'Claude' },
  { value: 'opencode', label: 'OpenCode / Orca (OpenRouter)' },
  { value: 'codex', label: 'Codex' }
] as const

export const MODELS: Record<string, { value: string; label: string }[]> = {
  claude: [
    { value: 'claude-opus-5-6', label: 'Opus 5.6' },
    { value: 'claude-opus-5-5', label: 'Opus 5.5' },
    { value: 'claude-fable-5-2', label: 'Fable 5.2' },
    { value: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
    { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { value: 'claude-haiku-5-5', label: 'Haiku 5.5' }
  ],
  opencode: [
    { value: 'openrouter/moonshotai/kimi-k3.1-pro', label: 'OpenRouter · Kimi K3.1 Pro' },
    { value: 'openrouter/deepseek/deepseek-v4.1-flash-1214', label: 'OpenRouter · DeepSeek V4.1 Flash 1214' },
    { value: 'openrouter/anthropic/claude-opus-5.5', label: 'OpenRouter · Claude Opus 5.5' },
    { value: 'openrouter/anthropic/claude-sonnet-5.5', label: 'OpenRouter · Claude Sonnet 5.5' },
    { value: 'openrouter/openai/gpt-6.3-astra', label: 'OpenRouter · GPT-6.3-Astra' },
    { value: 'openrouter/z-ai/glm-5.3', label: 'OpenRouter · GLM-5.3' },
    { value: 'orbilyte/qwen4-local', label: 'Qwen4 local' }
  ],
  codex: [
    { value: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    { value: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
    { value: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
    { value: 'gpt-6-sol', label: 'GPT-6-Sol' },
    { value: 'gpt-6-luna', label: 'GPT-6-Luna' }
  ]
}

export const REASONING: Record<string, string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  opencode: ['low', 'high', 'max'],
  codex: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
}

// Models whose reasoning levels differ from their harness default.
export const MODEL_REASONING: Record<string, string[]> = {
  'orbilyte/qwen4-local': ['low', 'high', 'xhigh']
}

export const CUSTOM_MODEL = '__custom__'

export const PRESET_OPTIONS = [
  { value: 'claude', label: 'Claude' },
  { value: 'opencode-orca', label: 'OpenCode / Orca (OpenRouter)' },
  { value: 'codex', label: 'Codex' },
  { value: 'qwen4-local', label: 'Qwen4 local (Claude plans)' }
] as const

export const HARNESS_SELECTION_OPTIONS = [
  { value: 'auto', label: 'Auto-detect (running host, then installed CLIs)' },
  { value: 'claude', label: 'Claude' },
  { value: 'codex', label: 'Codex' },
  { value: 'opencode', label: 'OpenCode' },
  { value: 'orca', label: 'Orca (can launch Claude / Codex / OpenCode workers)' }
] as const

const ROLES: RelayRole[] = ['planner', 'reviewer', 'implementer', 'coordinator']

function roles(
  harness: string,
  strongModel: string,
  fastModel: string,
  strongReasoning: string,
  fastReasoning: string
): Record<RelayRole, RoleAssignment> {
  return {
    planner: { harness, model: strongModel, reasoning: strongReasoning },
    reviewer: { harness, model: strongModel, reasoning: strongReasoning },
    implementer: { harness, model: fastModel, reasoning: fastReasoning },
    coordinator: { harness, model: fastModel, reasoning: fastReasoning }
  }
}

export const PRESET_CONFIGS: Record<string, RelayConfig> = {
  claude: {
    version: 1,
    preset: 'claude',
    harness: 'auto',
    roles: roles('claude', 'claude-opus-5-5', 'claude-sonnet-5-5', 'high', 'high'),
    limits: { maxReviewRounds: 2 }
  },
  'opencode-orca': {
    version: 1,
    preset: 'opencode-orca',
    harness: 'auto',
    roles: roles(
      'opencode',
      'openrouter/moonshotai/kimi-k3.1-pro',
      'openrouter/deepseek/deepseek-v4.1-flash-1214',
      'high',
      'high'
    ),
    limits: { maxReviewRounds: 2 }
  },
  codex: {
    version: 1,
    preset: 'codex',
    harness: 'auto',
    roles: roles('codex', 'gpt-6.3-astra', 'gpt-6.2-sol', 'high', 'medium'),
    limits: { maxReviewRounds: 2 }
  },
  'qwen4-local': {
    version: 1,
    preset: 'qwen4-local',
    harness: 'orca',
    roles: {
      ...roles('claude', 'claude-opus-5-6', 'claude-sonnet-5-6', 'high', 'high'),
      implementer: { harness: 'opencode', model: 'orbilyte/qwen4-local', reasoning: 'high' }
    },
    limits: { maxReviewRounds: 2, maxTaskMinutes: 30 }
  }
}

export const DEFAULT_CONFIG: RelayConfig = PRESET_CONFIGS['opencode-orca']

export function cloneConfig(config: RelayConfig): RelayConfig {
  return JSON.parse(JSON.stringify(config)) as RelayConfig
}

export function presetConfig(name: string): RelayConfig {
  const preset = PRESET_CONFIGS[name] || DEFAULT_CONFIG
  return cloneConfig(preset)
}

export type Group = 'strong' | 'implementer' | 'coordinator'

export function defaultRole(harness: string, group: Group): RoleAssignment {
  const base =
    harness === 'claude'
      ? PRESET_CONFIGS.claude
      : harness === 'codex'
        ? PRESET_CONFIGS.codex
        : PRESET_CONFIGS['opencode-orca']
  const role = base.roles[groupRoles(group)[0]]
  return { ...role }
}

export function groupRoles(group: Group): RelayRole[] {
  return group === 'strong' ? ['planner', 'reviewer'] : [group]
}

export function setGroupRole(
  config: RelayConfig,
  group: Group,
  patch: Partial<RoleAssignment>
): RelayConfig {
  const next = cloneConfig(config)
  for (const role of groupRoles(group)) {
    const assignment = { ...next.roles[role], ...patch }
    // Every listed model supports high; use it when the new model lacks the previous level.
    const levels = modelReasoning(assignment.model) || REASONING[assignment.harness]
    if (patch.model && levels && !levels.includes(assignment.reasoning)) assignment.reasoning = 'high'
    next.roles[role] = assignment
  }
  return next
}

export function modelReasoning(model: string): string[] | undefined {
  return MODEL_REASONING[model.trim().split('#')[0]]
}

/** Checked on save only, so the panel can still show and repair a stored config. */
export function hasSupportedReasoning(config: RelayConfig): boolean {
  return ROLES.every((role) => {
    const { model, reasoning } = config.roles[role]
    const levels = modelReasoning(model)
    const variant = model.trim().split('#')[1]
    return !levels || levels.includes(variant || reasoning.trim())
  })
}

export function isValidConfig(value: unknown): value is RelayConfig {
  if (!value || typeof value !== 'object') return false
  const config = value as RelayConfig
  if (config.version !== 1) return false
  if (typeof config.preset !== 'string' || !config.preset) return false
  if (config.harness !== undefined && !HARNESS_SELECTION_OPTIONS.some((option) => option.value === config.harness)) return false
  if (!config.roles || typeof config.roles !== 'object') return false
  for (const role of ROLES) {
    const entry = config.roles[role]
    if (!entry || typeof entry !== 'object') return false
    if (typeof entry.harness !== 'string' || !entry.harness) return false
    if (typeof entry.model !== 'string' || !entry.model.trim()) return false
    if (typeof entry.reasoning !== 'string' || !entry.reasoning.trim()) return false
  }
  if (!config.limits || !Number.isInteger(config.limits.maxReviewRounds)) return false
  const minutes = config.limits.maxTaskMinutes
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1)) return false
  return true
}

export function normalizeConfig(config: RelayConfig): RelayConfig {
  const copy = cloneConfig(config)
  if (!copy.harness) copy.harness = 'auto'
  for (const role of ROLES) {
    copy.roles[role] = {
      harness: copy.roles[role].harness.trim(),
      model: copy.roles[role].model.trim(),
      reasoning: copy.roles[role].reasoning.trim()
    }
  }
  return copy
}
