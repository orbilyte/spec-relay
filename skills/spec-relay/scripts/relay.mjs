#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { RelayError, errorPayload } from './lib/errors.mjs'
import {
  HARNESS_SELECTION,
  MODEL_CATALOG,
  PRESET_NAMES,
  ROLE_NAMES,
  buildPresetConfig,
  listPresets
} from './lib/presets.mjs'
import {
  applyConfigOverride,
  expandHome,
  formatConfig,
  loadConfig,
  normalizeConfig,
  presetConfig,
  readConfigFile,
  resolveGlobalConfigPath,
  resolveProjectConfigPath,
  validateConfigDoc,
  writeGlobalConfig,
  writeProjectConfig
} from './lib/config.mjs'
import { detectCommands, detectHarness, suggestPreset } from './lib/detect.mjs'
import { resolveHost } from './lib/host.mjs'
import { routeRole } from './lib/router.mjs'
import {
  blockersPath,
  createState,
  describeState,
  evaluateDefinitionOfDone,
  loadState,
  previewAmendment,
  readDocuments,
  saveState,
  statePath,
  stateStatus,
  transition
} from './lib/state.mjs'
import { runSmoke } from './lib/mock.mjs'
import { installSkill, parseHarnesses, speckitInit } from './lib/speckit.mjs'

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

const HELP = `spec-relay CLI (no dependencies, no paid model calls)

Usage: node skills/spec-relay/scripts/relay.mjs <command> [options]

Commands:
  detect                      Detect harness, available CLIs, host resolution and config files
  presets                     List built-in presets (claude, opencode-orca, codex, qwen4-local)
  models [--harness <name>]   List models from Orca/OpenCode catalog or built-in fallback
  config show                 Show the effective merged config (preset < global < project)
  config set                  Write config: --preset, --harness auto|claude|codex|opencode|orca,
                              --strong-*, --fast-*, --<role>-*, --max-review-rounds, --max-task-minutes,
                              --scope global|project
  config import --file <f>    Import a config exported by the Orca plugin or edited by hand
  config validate --file <f>  Validate a config file (complete or partial)
  config path                 Print global and project config paths
  route --role <role>         Show effective model, host resolution and execution mode for
                              planner|implementer|reviewer|coordinator
  state init <feature-dir>    Create specs/<...>/state.json and blockers.md
  state show <feature-dir>    Show phase, blockers, assumptions, evidence and reviews
  state event <dir> --event <name> [--payload JSON]
  state amend <feature-dir>   Show the diff to the approved files; the user confirms it with
                              --by <name> --reason <text> --confirm <code>
  state <spec-draft|request-changes|plan-ready|approve|start-implement|submit-review|review|
         block|resolve-blocker|assume|evidence|dod|finish|escalate> <dir> ...
  smoke [--preset <name>]     Full mock dry run of the workflow (offline, no model calls)
  setup [--preset <name>]     Detect harness, write config (--scope global|project, --with-speckit)
  speckit-init [--dir <dir>]  Initialize Spec Kit with claude, codex and opencode integrations
  install [--harness all]     Copy this skill into project or user skill folders; writes OpenCode agents
  help                        Show this help

Global options: --json, --config <path>, --project-dir <dir>
`

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') {
      positional.push(...argv.slice(i + 1))
      break
    }
    if (arg.startsWith('--')) {
      const body = arg.slice(2)
      if (body.includes('=')) {
        const index = body.indexOf('=')
        flags[body.slice(0, index)] = body.slice(index + 1)
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        flags[body] = argv[i + 1]
        i += 1
      } else {
        flags[body] = true
      }
    } else if (arg === '-h') {
      flags.help = true
    } else {
      positional.push(arg)
    }
  }
  return { flags, positional }
}

function allowFlags(flags, allowed) {
  const always = new Set(['json', 'help'])
  for (const key of Object.keys(flags)) {
    if (!always.has(key) && !allowed.includes(key)) {
      throw new RelayError('unknown_flag', `Unknown flag --${key} for this command`)
    }
  }
}

function requireFlag(flags, name) {
  const value = flags[name]
  if (typeof value !== 'string' || value === '') {
    throw new RelayError('missing_flag', `Missing required flag --${name}`)
  }
  return value
}

function maybeString(flags, name) {
  const value = flags[name]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new RelayError('invalid_flag', `--${name} needs a value`)
  return value
}

function emit(payload, flags, human) {
  if (flags.json) {
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n')
  } else if (human) {
    process.stdout.write(human + '\n')
  }
}

function buildRoleOverride(flags) {
  const roles = {}
  const put = (role, key, value) => {
    if (value === undefined) return
    roles[role] = roles[role] || {}
    roles[role][key] = value
  }
  for (const [group, roleNames] of [
    ['strong', ['planner', 'reviewer']],
    ['fast', ['implementer', 'coordinator']]
  ]) {
    for (const key of ['harness', 'model', 'reasoning']) {
      const value = maybeString(flags, `${group}-${key}`)
      for (const role of roleNames) put(role, key, value)
    }
  }
  for (const role of ROLE_NAMES) {
    for (const key of ['harness', 'model', 'reasoning']) {
      put(role, key, maybeString(flags, `${role}-${key}`))
    }
  }
  const override = {}
  if (maybeString(flags, 'preset')) override.preset = flags.preset
  if (maybeString(flags, 'harness')) override.harness = flags.harness
  if (Object.keys(roles).length > 0) override.roles = roles
  for (const [flag, limit] of [['max-review-rounds', 'maxReviewRounds'], ['max-task-minutes', 'maxTaskMinutes']]) {
    if (maybeString(flags, flag) !== undefined) override.limits = { ...override.limits, [limit]: Number(flags[flag]) }
  }
  return override
}

function loadEffective(flags) {
  return loadConfig({
    env: process.env,
    home: os.homedir(),
    projectDir: typeof flags['project-dir'] === 'string' ? flags['project-dir'] : process.cwd(),
    configPath: typeof flags.config === 'string' ? flags.config : undefined
  })
}

/** Merges a project override over the global config; throws before an invalid result is written. */
function mergeProjectOverride(override) {
  const { config } = loadConfig({ env: process.env, home: os.homedir(), projectDir: null })
  return applyConfigOverride(config, override, 'project config')
}

/** --fast-model sets one model ID for two roles, so both must run in the same harness. */
function assertFastModel(flags, config) {
  const { implementer, coordinator } = config.roles
  if (flags['fast-model'] && implementer.model === coordinator.model && implementer.harness !== coordinator.harness) {
    throw new RelayError(
      'config_invalid',
      `--fast-model would give "${flags['fast-model']}" to the ${implementer.harness} implementer and the ${coordinator.harness} coordinator. Use --implementer-model and --coordinator-model, or add --fast-harness.`
    )
  }
}

function cmdDetect(flags) {
  allowFlags(flags, [])
  const detection = detectHarness(process.env)
  const commands = detectCommands(process.env)
  const suggested = suggestPreset(detection)
  const globalPath = resolveGlobalConfigPath({ env: process.env, home: os.homedir() })
  const projectPath = resolveProjectConfigPath(process.cwd())
  let effectivePreset = null
  let sources = []
  let configError = null
  let config = buildPresetConfig(suggested)
  try {
    const loaded = loadConfig({ env: process.env, home: os.homedir(), projectDir: process.cwd() })
    effectivePreset = loaded.preset
    sources = loaded.sources
    config = loaded.config
  } catch (err) {
    configError = errorPayload(err)
  }
  const host = resolveHost(config, { env: process.env, commands, detection })
  const payload = {
    ok: true,
    detection,
    host,
    suggestedPreset: suggested,
    commands,
    config: {
      globalPath,
      globalExists: fs.existsSync(globalPath),
      projectPath,
      projectExists: fs.existsSync(projectPath),
      effectivePreset,
      configuredHarness: config.harness || 'auto',
      sources,
      error: configError
    }
  }
  emit(
    payload,
    flags,
    [
      `Harness: ${detection.harness}${detection.agent ? ` (agent: ${detection.agent})` : ''} [${detection.confidence}] - ${detection.reason}`,
      `Execution host: ${host.host} (${host.source}; configured: ${host.configured})`,
      `Questions: ${host.capabilities.questions}${host.capabilities.questionTool ? ` (${host.capabilities.questionTool})` : ''} | Subagents: ${host.capabilities.subagents ? 'yes' : 'no'} | Cross-harness: ${host.capabilities.crossHarness ? 'yes' : 'no'}`,
      `Suggested preset: ${suggested}`,
      `Commands: ${Object.entries(commands).map(([name, p]) => `${name}=${p ? 'yes' : 'no'}`).join(' ')}`,
      `Global config: ${globalPath} (${payload.config.globalExists ? 'present' : 'missing'})`,
      `Project config: ${projectPath} (${payload.config.projectExists ? 'present' : 'missing'})`,
      `Effective preset: ${effectivePreset || 'unknown'}`,
      ...host.warnings.map((warning) => `Warning: ${warning}`)
    ].join('\n')
  )
}

function cmdPresets(flags) {
  allowFlags(flags, [])
  const presets = listPresets()
  const text = presets.map((p) => `${p.name.padEnd(13)} ${p.title}\n  ${p.description}`).join('\n')
  emit({ ok: true, presets }, flags, text)
}

function cmdModels(flags) {
  allowFlags(flags, ['harness'])
  const harness = maybeString(flags, 'harness')
  if (harness && !Object.keys(MODEL_CATALOG).includes(harness)) {
    throw new RelayError('unknown_harness', `Unknown harness "${harness}". Allowed: ${Object.keys(MODEL_CATALOG).join(', ')}`)
  }
  const targets = harness ? [harness] : Object.keys(MODEL_CATALOG)
  const result = {}
  const text = []
  for (const target of targets) {
    let entry = null
    const orca = detectCommands(process.env).orca
    if (orca) {
      const probe = spawnSync(orca, ['agent', 'models', '--agent', target, '--json'], { encoding: 'utf8', timeout: 20000 })
      if (probe.status === 0) {
        try {
          const parsed = JSON.parse(probe.stdout)
          const models = (parsed.result && parsed.result.models) || []
          if (models.length > 0) {
            entry = { source: 'orca', models: models.map((m) => ({ id: m.id, label: m.label || m.id })) }
          }
        } catch {
          // fall through to catalog
        }
      }
    }
    if (!entry) entry = { source: 'catalog', models: MODEL_CATALOG[target] }
    result[target] = entry
    text.push(`${target} [${entry.source}]:`)
    for (const m of entry.models) text.push(`  ${m.id}${m.label && m.label !== m.id ? `  (${m.label})` : ''}`)
  }
  emit({ ok: true, result }, flags, text.join('\n'))
}

function cmdConfig(flags, positional) {
  const sub = positional[1]
  if (!sub || sub === 'show') {
    allowFlags(flags, ['config', 'project-dir'])
    const loaded = loadEffective(flags)
    emit({ ok: true, ...loaded }, flags, `${formatConfig(loaded.config)}\nSources: ${loaded.sources.length ? loaded.sources.join(', ') : '(built-in default)'}`)
    return
  }
  if (sub === 'path') {
    allowFlags(flags, ['config'])
    const globalPath =
      typeof flags.config === 'string'
        ? path.resolve(expandHome(flags.config, os.homedir()))
        : resolveGlobalConfigPath({ env: process.env, home: os.homedir() })
    const projectPath = resolveProjectConfigPath(process.cwd())
    emit({ ok: true, globalPath, projectPath }, flags, `global: ${globalPath}\nproject: ${projectPath}`)
    return
  }
  if (sub === 'set') {
    allowFlags(flags, [
      'config', 'project-dir', 'scope', 'preset', 'harness', 'max-review-rounds', 'max-task-minutes',
      'strong-harness', 'strong-model', 'strong-reasoning',
      'fast-harness', 'fast-model', 'fast-reasoning',
      ...ROLE_NAMES.flatMap((role) => [`${role}-harness`, `${role}-model`, `${role}-reasoning`])
    ])
    const scope = maybeString(flags, 'scope') || 'global'
    const override = buildRoleOverride(flags)
    if (Object.keys(override).length === 0) {
      throw new RelayError('missing_flag', 'config set needs at least one of --preset, --harness, --strong-*, --fast-*, --<role>-* or --max-*')
    }
    validateConfigDoc(override, { partial: true, source: 'config set' })
    if (scope === 'project') {
      const projectDir = typeof flags['project-dir'] === 'string' ? flags['project-dir'] : process.cwd()
      assertFastModel(flags, mergeProjectOverride(override))
      const written = writeProjectConfig({ override: { ...override, version: 1 }, projectDir })
      const effective = loadConfig({ env: process.env, home: os.homedir(), projectDir }).config
      emit({ ok: true, scope, path: written.path, override: written.config, config: effective }, flags, `Wrote ${written.path}\n\n${formatConfig(effective)}`)
      return
    }
    if (scope !== 'global') throw new RelayError('invalid_scope', '--scope must be global or project')
    const loaded = loadConfig({
      env: process.env,
      home: os.homedir(),
      projectDir: null,
      configPath: typeof flags.config === 'string' ? flags.config : undefined
    })
    const config = applyConfigOverride(loaded.config, override, 'config set')
    assertFastModel(flags, config)
    const written = writeGlobalConfig({
      config,
      configPath: typeof flags.config === 'string' ? flags.config : undefined,
      env: process.env,
      home: os.homedir()
    })
    emit({ ok: true, scope, path: written.path, config: written.config }, flags, `Wrote ${written.path}\n\n${formatConfig(written.config)}`)
    return
  }
  if (sub === 'import') {
    allowFlags(flags, ['file', 'config', 'project-dir', 'scope'])
    const file = path.resolve(expandHome(requireFlag(flags, 'file'), os.homedir()))
    const doc = readConfigFile(file, { optional: false })
    validateConfigDoc(doc, { partial: true, source: file })
    const scope = maybeString(flags, 'scope') || 'global'
    if (scope === 'project') {
      const projectDir = typeof flags['project-dir'] === 'string' ? flags['project-dir'] : process.cwd()
      mergeProjectOverride(doc)
      const written = writeProjectConfig({ override: doc, projectDir })
      emit({ ok: true, scope, path: written.path, imported: doc }, flags, `Imported ${file} into ${written.path}`)
      return
    }
    const base = loadConfig({
      env: process.env,
      home: os.homedir(),
      projectDir: null,
      configPath: typeof flags.config === 'string' ? flags.config : undefined
    }).config
    const config = applyConfigOverride(base, doc, file)
    const written = writeGlobalConfig({
      config,
      configPath: typeof flags.config === 'string' ? flags.config : undefined,
      env: process.env,
      home: os.homedir()
    })
    emit({ ok: true, scope, path: written.path, config: written.config }, flags, `Imported ${file} into ${written.path}\n\n${formatConfig(written.config)}`)
    return
  }
  if (sub === 'validate') {
    allowFlags(flags, ['file'])
    const file = path.resolve(expandHome(requireFlag(flags, 'file'), os.homedir()))
    const doc = readConfigFile(file, { optional: false })
    const complete = Boolean(doc.preset && doc.roles && ROLE_NAMES.every((role) => doc.roles && doc.roles[role]))
    const config = complete ? normalizeConfig(doc) : validateConfigDoc(doc, { partial: true, source: file })
    emit({ ok: true, file, partial: !complete, config }, flags, `Valid ${complete ? 'complete' : 'partial'} config: ${file}`)
    return
  }
  throw new RelayError('unknown_command', `Unknown config subcommand "${sub}"`)
}

function cmdRoute(flags) {
  allowFlags(flags, ['role', 'config', 'project-dir'])
  const role = requireFlag(flags, 'role')
  const loaded = loadEffective(flags)
  const host = resolveHost(loaded.config, { env: process.env })
  const route = routeRole(loaded.config, role, { hostInfo: host })
  const effectiveLine =
    route.execution.mode === 'host-fallback'
      ? `Effective (host fallback): ${route.effective.harness} ${route.effective.model} (${route.effective.reasoning}) [${route.effective.mode}]`
      : `Effective: ${route.effective.harness} ${route.effective.model} (${route.effective.reasoning}) [${route.effective.mode}]`
  const text = [
    `Execution host: ${host.host} (${host.source}; configured: ${host.configured})`,
    ...host.warnings.map((warning) => `Warning: ${warning}`),
    `Role: ${route.role}`,
    `Configured: ${route.harness} | ${route.model} | ${route.reasoning}`,
    effectiveLine,
    ...(route.maxTaskMinutes ? [`Time limit: ${route.maxTaskMinutes} minutes per task`] : []),
    ...(route.execution.command ? [`Command: ${route.execution.command}`] : []),
    ...route.notes.map((note) => `Note: ${note}`)
  ].join('\n')
  emit({ ok: true, configPreset: loaded.config.preset, sources: loaded.sources, host, route }, flags, text)
}

const STATE_ALIASES = {
  'spec-draft': { type: 'spec_draft', flags: ['note'] },
  'request-changes': { type: 'request_changes', flags: ['note'] },
  approve: { type: 'approve_spec', flags: ['by'] },
  amend: { type: 'amend_approval', flags: ['by', 'reason', 'confirm'] },
  'plan-ready': { type: 'plan_ready', flags: ['note'] },
  'start-implement': { type: 'start_implementation', flags: ['note'] },
  'submit-review': { type: 'submit_review', flags: ['note'] },
  review: { type: 'review_result', flags: ['verdict', 'note'] },
  block: { type: 'block', flags: ['kind', 'reason', 'note'] },
  'resolve-blocker': { type: 'resolve_blocker', flags: ['id', 'decision', 'rationale'] },
  assume: { type: 'add_assumption', flags: ['text', 'kind'] },
  evidence: { type: 'add_evidence', flags: ['kind', 'check', 'summary', 'command', 'result', 'status', 'files', 'path', 'url'] },
  finish: { type: 'finish', flags: ['tasks'] },
  escalate: { type: 'escalate', flags: ['reason'] }
}

function runStateEvent(featureDir, eventType, payload, flags) {
  const state = loadState(featureDir)
  const { state: next, result } = transition(
    state,
    { type: eventType, payload },
    { now: new Date().toISOString(), documents: readDocuments(featureDir, tasksPath(featureDir, flags)) }
  )
  const file = saveState(featureDir, next)
  const payloadOut = { ok: true, result, path: file, blockersPath: blockersPath(featureDir), status: stateStatus(next) }
  emit(payloadOut, flags, `${describeState(next)}\nNext: ${result.next || ''}\nState: ${file}\nBlockers: ${blockersPath(featureDir)}`)
}

/** First step of "state amend": show what the user has to confirm and record nothing. */
function showAmendment(featureDir, flags) {
  const preview = previewAmendment(featureDir, loadState(featureDir), readDocuments(featureDir))
  emit(
    { ok: true, ...preview },
    flags,
    `${preview.diff}\nNothing recorded yet. Show the user this diff. Only after they approved it:\n  state amend <feature-dir> --by "<their name>" --reason "<why>" --confirm ${preview.confirm}`
  )
}

function tasksPath(featureDir, flags) {
  return typeof flags.tasks === 'string' ? path.resolve(flags.tasks) : path.join(featureDir, 'tasks.md')
}

function cmdState(flags, positional) {
  const sub = positional[1]
  if (!sub) throw new RelayError('usage', 'state needs a subcommand: init, show, event, dod, finish, approve, review, block, ...')
  if (sub === 'init') {
    allowFlags(flags, ['feature', 'max-review-rounds'])
    const dir = positional[2]
    if (!dir) throw new RelayError('usage', 'state init needs a feature directory, e.g. specs/001-my-feature')
    const featureDir = path.resolve(dir)
    if (fs.existsSync(statePath(featureDir))) {
      throw new RelayError('state_exists', `State already exists at ${statePath(featureDir)}`)
    }
    const maxReviewRounds = typeof flags['max-review-rounds'] === 'string' ? Number(flags['max-review-rounds']) : undefined
    if (maxReviewRounds !== undefined && (!Number.isInteger(maxReviewRounds) || maxReviewRounds < 1 || maxReviewRounds > 10)) {
      throw new RelayError('invalid_flag', '--max-review-rounds must be an integer between 1 and 10')
    }
    const state = createState(typeof flags.feature === 'string' ? flags.feature : path.basename(featureDir), {
      ...(maxReviewRounds !== undefined ? { maxReviewRounds } : {}),
      now: new Date().toISOString()
    })
    const file = saveState(featureDir, state)
    emit(
      { ok: true, path: file, blockersPath: blockersPath(featureDir), state, status: stateStatus(state) },
      flags,
      `${describeState(state)}\nState: ${file}\nBlockers: ${blockersPath(featureDir)}`
    )
    return
  }
  if (sub === 'show') {
    allowFlags(flags, [])
    const dir = positional[2]
    if (!dir) throw new RelayError('usage', 'state show needs a feature directory')
    const featureDir = path.resolve(dir)
    const state = loadState(featureDir)
    emit(
      {
        ok: true,
        status: stateStatus(state),
        state,
        paths: { state: statePath(featureDir), blockers: blockersPath(featureDir) }
      },
      flags,
      `${describeState(state)}\nState: ${statePath(featureDir)}\nBlockers: ${blockersPath(featureDir)}`
    )
    return
  }
  if (sub === 'dod') {
    allowFlags(flags, ['tasks'])
    const dir = positional[2]
    if (!dir) throw new RelayError('usage', 'state dod needs a feature directory')
    const featureDir = path.resolve(dir)
    const state = loadState(featureDir)
    const tasksFile = tasksPath(featureDir, flags)
    const documents = readDocuments(featureDir, tasksFile)
    const dod = evaluateDefinitionOfDone(state, { documents })
    const text = [
      `Definition of Done: ${dod.ok ? 'complete' : 'incomplete'}`,
      ...dod.checks.map((check) => `  [${check.ok ? 'x' : ' '}] ${check.id}: ${check.detail}`),
      `Tasks file: ${tasksFile}${documents['tasks.md'] === null ? ' (missing)' : ''}`
    ].join('\n')
    emit({ ok: true, dod, tasksFile }, flags, text)
    return
  }
  if (sub === 'event') {
    allowFlags(flags, [
      'event', 'payload', 'verdict', 'note', 'reason', 'kind', 'check', 'text', 'by',
      'decision', 'rationale', 'id', 'confirm', 'command', 'result', 'status', 'summary', 'files', 'path', 'url', 'tasks'
    ])
    const dir = positional[2]
    if (!dir) throw new RelayError('usage', 'state event needs a feature directory')
    const eventType = requireFlag(flags, 'event')
    let payload = {}
    if (typeof flags.payload === 'string') {
      try {
        payload = JSON.parse(flags.payload)
      } catch (err) {
        throw new RelayError('invalid_payload', `--payload is not valid JSON: ${err.message}`)
      }
    } else {
      for (const key of ['verdict', 'note', 'reason', 'kind', 'check', 'text', 'by', 'decision', 'rationale', 'id', 'confirm', 'command', 'result', 'status', 'summary', 'files', 'path', 'url']) {
        if (typeof flags[key] === 'string') payload[key] = flags[key]
      }
    }
    if (Array.isArray(payload.files) === false && typeof payload.files === 'string') {
      payload.files = payload.files.split(',').map((item) => item.trim()).filter(Boolean)
    }
    runStateEvent(path.resolve(dir), eventType, payload, flags)
    return
  }
  const alias = STATE_ALIASES[sub]
  if (!alias) throw new RelayError('unknown_command', `Unknown state subcommand "${sub}"`)
  allowFlags(flags, alias.flags)
  const dir = positional[2]
  if (!dir) throw new RelayError('usage', `state ${sub} needs a feature directory`)
  if (sub === 'amend' && !alias.flags.some((flag) => flag in flags)) {
    showAmendment(path.resolve(dir), flags)
    return
  }
  const payload = {}
  for (const key of alias.flags) {
    if (typeof flags[key] === 'string') payload[key] = flags[key]
  }
  if (alias.type === 'add_evidence' && typeof payload.files === 'string') {
    payload.files = payload.files.split(',').map((item) => item.trim()).filter(Boolean)
  }
  runStateEvent(path.resolve(dir), alias.type, payload, flags)
}

function cmdSetup(flags) {
  allowFlags(flags, ['preset', 'harness', 'scope', 'project-dir', 'config', 'with-speckit', 'harnesses', 'specify-bin'])
  const detection = detectHarness(process.env)
  const presetName = maybeString(flags, 'preset') || suggestPreset(detection)
  if (!PRESET_NAMES.includes(presetName)) {
    throw new RelayError('unknown_preset', `Unknown preset "${presetName}". Available: ${PRESET_NAMES.join(', ')}`)
  }
  const config = presetConfig(presetName)
  const harness = maybeString(flags, 'harness')
  if (harness !== undefined) {
    if (!HARNESS_SELECTION.includes(harness)) {
      throw new RelayError('config_invalid', `Unknown harness selection "${harness}". Allowed: ${HARNESS_SELECTION.join(', ')}`)
    }
    config.harness = harness
  }
  const scope = maybeString(flags, 'scope') || 'global'
  let written
  if (scope === 'project') {
    const projectDir = typeof flags['project-dir'] === 'string' ? flags['project-dir'] : process.cwd()
    written = writeProjectConfig({ override: config, projectDir })
  } else if (scope === 'global') {
    written = writeGlobalConfig({
      config,
      configPath: typeof flags.config === 'string' ? flags.config : undefined,
      env: process.env,
      home: os.homedir()
    })
  } else {
    throw new RelayError('invalid_scope', '--scope must be global or project')
  }
  let speckit = null
  if (flags['with-speckit']) {
    speckit = speckitInit({
      dir: typeof flags['project-dir'] === 'string' ? flags['project-dir'] : process.cwd(),
      harnesses: parseHarnesses(maybeString(flags, 'harnesses')),
      specifyBin: maybeString(flags, 'specify-bin') || 'specify'
    })
  }
  emit(
    { ok: true, preset: presetName, harness: config.harness, scope, path: written.path, config: written.config, speckit },
    flags,
    `Preset: ${presetName} (${scope}; harness: ${config.harness})\nWrote ${written.path}${speckit ? `\nSpec Kit integrations: ${speckit.installed.join(', ')}` : ''}`
  )
}

function cmdSpeckitInit(flags) {
  allowFlags(flags, ['dir', 'harnesses', 'dry-run', 'specify-bin'])
  const result = speckitInit({
    dir: typeof flags.dir === 'string' ? flags.dir : process.cwd(),
    harnesses: parseHarnesses(maybeString(flags, 'harnesses')),
    dryRun: Boolean(flags['dry-run']),
    specifyBin: maybeString(flags, 'specify-bin') || 'specify'
  })
  const text = result.dryRun
    ? result.commands.map((c) => `[dry-run] ${c.command}`).join('\n')
    : [`Spec Kit ${result.version} ready in ${result.projectDir}`, `Integrations: ${result.installed.join(', ')}`, ...result.results.map((r) => `- ${r.command}`)].join('\n')
  emit(result, flags, text)
}

function cmdInstall(flags) {
  allowFlags(flags, ['harness', 'scope', 'dir', 'no-agents'])
  const result = installSkill({
    repoRoot: PACKAGE_ROOT,
    harnesses: parseHarnesses(maybeString(flags, 'harness')),
    scope: maybeString(flags, 'scope') || 'project',
    dir: typeof flags.dir === 'string' ? flags.dir : process.cwd(),
    home: os.homedir(),
    env: process.env,
    withAgents: !flags['no-agents']
  })
  const text = [
    ...result.installed.map((i) => `Installed skill for ${i.harness}: ${i.path}`),
    ...result.agents.map((file) => `Wrote OpenCode agent: ${file}`)
  ].join('\n')
  emit(result, flags, text)
}

async function cmdSmoke(flags) {
  allowFlags(flags, ['preset'])
  const presetName = maybeString(flags, 'preset') || 'opencode-orca'
  const result = await runSmoke({ preset: presetName })
  const text = [
    `Mock dry run passed with preset "${presetName}" (no model calls).`,
    ...result.scenarios.map((s) => `- ${s.name}: ${s.summary}`)
  ].join('\n')
  emit(result, flags, text)
}

async function main() {
  const argv = process.argv.slice(2)
  const { flags, positional } = parseArgs(argv)
  const command = positional[0]
  if (!command || command === 'help' || flags.help) {
    process.stdout.write(HELP)
    return
  }
  switch (command) {
    case 'detect':
      cmdDetect(flags)
      break
    case 'presets':
      cmdPresets(flags)
      break
    case 'models':
      cmdModels(flags)
      break
    case 'config':
      cmdConfig(flags, positional)
      break
    case 'route':
      cmdRoute(flags)
      break
    case 'state':
      cmdState(flags, positional)
      break
    case 'setup':
      cmdSetup(flags)
      break
    case 'speckit-init':
      cmdSpeckitInit(flags)
      break
    case 'install':
      cmdInstall(flags)
      break
    case 'smoke':
      await cmdSmoke(flags)
      break
    default:
      throw new RelayError('unknown_command', `Unknown command "${command}". Run with --help for usage.`)
  }
}

main().catch((err) => {
  const wantsJson = process.argv.slice(2).includes('--json')
  const payload = { ok: false, error: errorPayload(err) }
  if (wantsJson) process.stdout.write(JSON.stringify(payload, null, 2) + '\n')
  else process.stderr.write(`Error [${payload.error.code}]: ${payload.error.message}\n`)
  process.exitCode = 1
})
