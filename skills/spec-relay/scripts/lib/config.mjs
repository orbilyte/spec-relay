import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RelayError } from './errors.mjs'
import { detectHarness, suggestPreset } from './detect.mjs'
import {
  CONFIG_VERSION,
  DEFAULT_HARNESS,
  DEFAULT_LIMITS,
  HARNESS_SELECTION,
  MODEL_REASONING,
  PRESET_NAMES,
  ROLE_HARNESSES,
  ROLE_NAMES,
  buildPresetConfig,
  getPreset,
  splitVariant
} from './presets.mjs'

const TOP_LEVEL_KEYS = new Set(['$schema', 'version', 'preset', 'harness', 'roles', 'limits'])
const ROLE_KEYS = new Set(['harness', 'model', 'reasoning'])
const LIMIT_KEYS = new Set(['maxReviewRounds', 'maxTaskMinutes'])

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function configError(message, source) {
  return new RelayError('config_invalid', source ? `${message} (${source})` : message)
}

export function resolveGlobalConfigPath({ env = process.env, home = os.homedir() } = {}) {
  if (env.SPEC_RELAY_CONFIG) return path.resolve(expandHome(env.SPEC_RELAY_CONFIG, home))
  const xdg = env.XDG_CONFIG_HOME ? expandHome(env.XDG_CONFIG_HOME, home) : path.join(home, '.config')
  return path.join(xdg, 'spec-relay', 'config.json')
}

export function resolveProjectConfigPath(projectDir) {
  return path.join(projectDir || process.cwd(), '.spec-relay.json')
}

export function expandHome(value, home = os.homedir()) {
  if (!value) return value
  if (value === '~') return home
  if (value.startsWith('~/')) return path.join(home, value.slice(2))
  return value
}

export function readConfigFile(file, { optional = true } = {}) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT' && optional) return null
    throw new RelayError('config_unreadable', `Cannot read ${file}: ${err.message}`)
  }
  try {
    return JSON.parse(text)
  } catch (err) {
    throw configError(`Invalid JSON in ${file}: ${err.message}`, file)
  }
}

/** Validates a complete or partial config document. */
export function validateConfigDoc(doc, { partial = false, source = 'config' } = {}) {
  if (!isObject(doc)) throw configError('Config must be a JSON object', source)
  for (const key of Object.keys(doc)) {
    if (!TOP_LEVEL_KEYS.has(key)) throw configError(`Unknown config key "${key}"`, source)
  }
  if (doc.version !== undefined && doc.version !== CONFIG_VERSION) {
    throw configError(`Unsupported config version ${JSON.stringify(doc.version)}; expected ${CONFIG_VERSION}`, source)
  }
  if (doc.preset !== undefined) {
    if (typeof doc.preset !== 'string' || !PRESET_NAMES.includes(doc.preset)) {
      throw configError(`Unknown preset "${doc.preset}". Available: ${PRESET_NAMES.join(', ')}`, source)
    }
  }
  if (doc.harness !== undefined) {
    if (typeof doc.harness !== 'string' || !HARNESS_SELECTION.includes(doc.harness)) {
      throw configError(
        `Unknown harness selection "${doc.harness}". Allowed: ${HARNESS_SELECTION.join(', ')}`,
        source
      )
    }
  }
  if (doc.roles !== undefined) {
    if (!isObject(doc.roles)) throw configError('"roles" must be an object', source)
    for (const [roleName, role] of Object.entries(doc.roles)) {
      if (!ROLE_NAMES.includes(roleName)) throw configError(`Unknown role "${roleName}"`, source)
      if (!isObject(role)) throw configError(`Role "${roleName}" must be an object`, source)
      for (const key of Object.keys(role)) {
        if (!ROLE_KEYS.has(key)) throw configError(`Unknown key "${key}" in role "${roleName}"`, source)
      }
      if (role.harness !== undefined) {
        if (!ROLE_HARNESSES.includes(role.harness)) {
          throw configError(
            `Role "${roleName}" has unknown harness "${role.harness}". Allowed: ${ROLE_HARNESSES.join(', ')}`,
            source
          )
        }
      }
      if (role.model !== undefined && (typeof role.model !== 'string' || role.model.trim() === '')) {
        throw configError(`Role "${roleName}" needs a non-empty "model"`, source)
      }
      if (role.reasoning !== undefined && (typeof role.reasoning !== 'string' || role.reasoning.trim() === '')) {
        throw configError(`Role "${roleName}" needs a non-empty "reasoning"`, source)
      }
      if (role.model !== undefined) {
        const { id, effort } = splitVariant(role.model, role.reasoning && role.reasoning.trim())
        const levels = MODEL_REASONING[id]
        if (levels && effort && !levels.includes(effort)) {
          throw configError(`Role "${roleName}": ${id} supports reasoning ${levels.join(', ')}, not "${effort}"`, source)
        }
      }
    }
  }
  if (doc.limits !== undefined) {
    if (!isObject(doc.limits)) throw configError('"limits" must be an object', source)
    for (const key of Object.keys(doc.limits)) {
      if (!LIMIT_KEYS.has(key)) throw configError(`Unknown limit "${key}"`, source)
    }
    if (doc.limits.maxReviewRounds !== undefined) {
      const n = doc.limits.maxReviewRounds
      if (!Number.isInteger(n) || n < 1 || n > 10) {
        throw configError('"limits.maxReviewRounds" must be an integer between 1 and 10', source)
      }
    }
    const minutes = doc.limits.maxTaskMinutes
    if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1)) {
      throw configError('"limits.maxTaskMinutes" must be a whole number of minutes, at least 1', source)
    }
  }
  if (!partial) {
    if (!doc.preset) throw configError('Config needs a "preset"', source)
    if (!doc.roles) throw configError('Config needs "roles"', source)
    for (const roleName of ROLE_NAMES) {
      const role = doc.roles[roleName]
      if (!role) throw configError(`Config is missing role "${roleName}"`, source)
      for (const key of ROLE_KEYS) {
        if (!role[key]) throw configError(`Role "${roleName}" is missing "${key}"`, source)
      }
    }
  }
  return doc
}

function applyPartial(base, partial, source) {
  validateConfigDoc(partial, { partial: true, source })
  const next = structuredClone(base)
  if (partial.harness !== undefined) next.harness = partial.harness
  if (partial.roles) {
    for (const [roleName, role] of Object.entries(partial.roles)) {
      next.roles[roleName] = { ...next.roles[roleName], ...role }
    }
  }
  if (partial.limits) {
    next.limits = { ...next.limits, ...partial.limits }
  }
  return next
}

export function applyConfigOverride(base, override, source = 'override') {
  let start = base
  if (override && override.preset) {
    start = buildPresetConfig(override.preset)
  }
  const merged = applyPartial(start, override || {}, source)
  merged.preset = (override && override.preset) || start.preset
  if (override && override.harness) merged.harness = override.harness
  return normalizeConfig(merged)
}

export function normalizeConfig(doc) {
  validateConfigDoc(doc, { partial: false, source: 'config' })
  const config = {
    version: CONFIG_VERSION,
    preset: doc.preset,
    harness: doc.harness || DEFAULT_HARNESS,
    roles: {},
    limits: { ...DEFAULT_LIMITS, ...(doc.limits || {}) }
  }
  for (const roleName of ROLE_NAMES) {
    const role = doc.roles[roleName]
    config.roles[roleName] = {
      harness: role.harness,
      model: role.model.trim(),
      reasoning: role.reasoning.trim()
    }
  }
  return config
}

export function choosePresetName({ globalDoc, projectDoc, defaultPreset, env = process.env }) {
  if (projectDoc && projectDoc.preset) return projectDoc.preset
  if (globalDoc && globalDoc.preset) return globalDoc.preset
  if (defaultPreset) return defaultPreset
  return suggestPreset(detectHarness(env))
}

/**
 * Loads the effective config: built-in preset < global config < project config.
 * A project that sets `preset` starts from a clean preset (no global tweaks).
 */
export function loadConfig({
  env = process.env,
  home = os.homedir(),
  projectDir = process.cwd(),
  configPath,
  defaultPreset
} = {}) {
  const globalPath = configPath ? path.resolve(expandHome(configPath, home)) : resolveGlobalConfigPath({ env, home })
  const projectPath = projectDir === null ? null : resolveProjectConfigPath(projectDir)
  const sources = []

  const globalDoc = fs.existsSync(globalPath) ? readConfigFile(globalPath, { optional: true }) : null
  if (globalDoc) sources.push(globalPath)

  let projectDoc = null
  if (projectPath && path.resolve(projectPath) !== path.resolve(globalPath) && fs.existsSync(projectPath)) {
    projectDoc = readConfigFile(projectPath, { optional: true })
    if (projectDoc) sources.push(projectPath)
  }

  if (globalDoc) validateConfigDoc(globalDoc, { partial: true, source: globalPath })
  if (projectDoc) validateConfigDoc(projectDoc, { partial: true, source: projectPath })

  const presetName = choosePresetName({ globalDoc, projectDoc, defaultPreset, env })
  let base
  try {
    base = buildPresetConfig(presetName)
  } catch (err) {
    throw configError(err.message, globalPath)
  }

  let config = base
  if (globalDoc && !(projectDoc && projectDoc.preset)) {
    config = applyPartial(config, globalDoc, globalPath)
  }
  if (projectDoc) config = applyPartial(config, projectDoc, projectPath)
  config.preset = presetName
  config.version = CONFIG_VERSION
  config = normalizeConfig(config)

  return {
    config,
    preset: presetName,
    sources,
    paths: { global: globalPath, project: projectPath }
  }
}

export function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
  return file
}

export function writeGlobalConfig({ config, configPath, env = process.env, home = os.homedir() } = {}) {
  const normalized = normalizeConfig(config)
  const target = configPath ? path.resolve(expandHome(configPath, home)) : resolveGlobalConfigPath({ env, home })
  writeJsonFile(target, normalized)
  return { path: target, config: normalized }
}

export function writeProjectConfig({ override, projectDir = process.cwd() }) {
  validateConfigDoc(override, { partial: true, source: resolveProjectConfigPath(projectDir) })
  const doc = { version: CONFIG_VERSION, ...override }
  const target = resolveProjectConfigPath(projectDir)
  writeJsonFile(target, doc)
  return { path: target, config: doc }
}

export function presetNames() {
  return [...PRESET_NAMES]
}

export function presetConfig(name) {
  const cfg = getPreset(name)
  if (!cfg) {
    throw new RelayError('unknown_preset', `Unknown preset "${name}". Available: ${PRESET_NAMES.join(', ')}`)
  }
  return cfg
}

export function formatConfig(config) {
  const lines = [`Preset: ${config.preset}`, `Harness: ${config.harness || 'auto'} (auto = detect running host, then installed CLIs)`, '']
  for (const roleName of ROLE_NAMES) {
    const role = config.roles[roleName]
    lines.push(`${roleName.padEnd(12)} ${role.harness.padEnd(9)} ${role.model} (${role.reasoning})`)
  }
  lines.push('', ...Object.entries(config.limits).map(([name, value]) => `${name}: ${value}`))
  return lines.join('\n')
}
