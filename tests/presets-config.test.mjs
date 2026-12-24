import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  MODEL_CATALOG,
  PRESETS,
  PRESET_NAMES,
  ROLE_NAMES,
  buildPresetConfig,
  listPresets,
  reasoningLevels
} from '../skills/spec-relay/scripts/lib/presets.mjs'
import {
  applyConfigOverride,
  loadConfig,
  normalizeConfig,
  resolveGlobalConfigPath,
  validateConfigDoc,
  writeGlobalConfig,
  writeProjectConfig
} from '../skills/spec-relay/scripts/lib/config.mjs'
import { RelayError } from '../skills/spec-relay/scripts/lib/errors.mjs'

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'spec-relay-test-'))
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
}

test('built-in presets cover Claude, OpenCode/Orca, Codex and local Qwen4 with verified model IDs', () => {
  assert.deepEqual(PRESET_NAMES, ['claude', 'opencode-orca', 'codex', 'qwen4-local'])
  for (const name of PRESET_NAMES) {
    const config = buildPresetConfig(name)
    assert.equal(config.version, 1)
    assert.equal(config.preset, name)
    assert.equal(config.harness, name === 'qwen4-local' ? 'orca' : 'auto')
    assert.deepEqual(Object.keys(config.roles).sort(), [...ROLE_NAMES].sort())
    assert.deepEqual(config.roles.planner, config.roles.reviewer)
    if (name !== 'qwen4-local') assert.deepEqual(config.roles.implementer, config.roles.coordinator)
    assert.notEqual(config.roles.planner.model, config.roles.implementer.model)
    assert.equal(config.limits.maxReviewRounds, 2)
    assert.equal(config.limits.maxTaskMinutes, name === 'qwen4-local' ? 30 : undefined)
    for (const role of ROLE_NAMES) {
      const entry = config.roles[role]
      assert.equal(typeof entry.harness, 'string')
      assert.equal(typeof entry.model, 'string')
      assert.equal(typeof entry.reasoning, 'string')
      assert.ok(reasoningLevels(entry.harness, entry.model).includes(entry.reasoning))
      assert.ok(MODEL_CATALOG[entry.harness].some((m) => m.id === entry.model), `${entry.model} is in the verified catalog`)
    }
  }
  assert.equal(buildPresetConfig('claude').roles.planner.model, 'claude-opus-5-5')
  assert.equal(buildPresetConfig('claude').roles.implementer.model, 'claude-sonnet-5-5')
  assert.equal(buildPresetConfig('opencode-orca').roles.planner.model, 'openrouter/moonshotai/kimi-k3.1-pro')
  assert.equal(buildPresetConfig('opencode-orca').roles.implementer.model, 'openrouter/deepseek/deepseek-v4.1-flash-1214')
  assert.equal(buildPresetConfig('opencode-orca').roles.planner.reasoning, 'high')
  assert.equal(buildPresetConfig('codex').roles.planner.model, 'gpt-6.3-astra')
  assert.equal(buildPresetConfig('codex').roles.implementer.model, 'gpt-6.2-sol')
  assert.equal(listPresets().length, 4)
  assert.equal(PRESETS['opencode-orca'].roles.planner.harness, 'opencode')
})

test('qwen4-local preset splits planner/reviewer, coordinator and implementer, and Qwen4 rejects unsupported reasoning', () => {
  const config = buildPresetConfig('qwen4-local')
  const opus = { harness: 'claude', model: 'claude-opus-5-6', reasoning: 'high' }
  assert.deepEqual(config.roles, {
    planner: opus,
    reviewer: opus,
    coordinator: { harness: 'claude', model: 'claude-sonnet-5-6', reasoning: 'high' },
    implementer: { harness: 'opencode', model: 'orbilyte/qwen4-local', reasoning: 'high' }
  })
  for (const reasoning of ['low', 'high', 'xhigh']) {
    assert.equal(applyConfigOverride(config, { roles: { implementer: { reasoning } } }).roles.implementer.reasoning, reasoning)
  }
  for (const implementer of [{ reasoning: 'max' }, { reasoning: 'medium' }, { model: 'orbilyte/qwen4-local#max' }]) {
    assert.throws(
      () => applyConfigOverride(config, { roles: { implementer } }),
      (err) => err.code === 'config_invalid' && /supports reasoning low, high, xhigh/.test(err.message)
    )
  }
})

test('project config overrides global config, which overrides the preset', () => {
  const home = tempHome()
  try {
    const projectDir = path.join(home, 'project')
    fs.mkdirSync(projectDir)
    const globalPath = resolveGlobalConfigPath({ env: {}, home })
    assert.equal(globalPath, path.join(home, '.config', 'spec-relay', 'config.json'))
    writeJson(globalPath, {
      version: 1,
      preset: 'claude',
      roles: {
        planner: { reasoning: 'xhigh' },
        reviewer: { reasoning: 'xhigh' },
        implementer: { model: 'claude-haiku-5-5' }
      }
    })
    writeJson(path.join(projectDir, '.spec-relay.json'), {
      version: 1,
      roles: {
        planner: { model: 'claude-fable-5-2' },
        coordinator: { reasoning: 'low' }
      }
    })
    const loaded = loadConfig({ env: {}, home, projectDir })
    assert.equal(loaded.preset, 'claude')
    assert.equal(loaded.config.roles.planner.model, 'claude-fable-5-2')
    assert.equal(loaded.config.roles.planner.reasoning, 'xhigh')
    assert.equal(loaded.config.roles.reviewer.model, 'claude-opus-5-5')
    assert.equal(loaded.config.roles.reviewer.reasoning, 'xhigh')
    assert.equal(loaded.config.roles.implementer.model, 'claude-haiku-5-5')
    assert.equal(loaded.config.roles.coordinator.reasoning, 'low')
    assert.deepEqual(loaded.sources, [globalPath, path.join(projectDir, '.spec-relay.json')])

    // A project preset selects the base preset for that project.
    writeJson(path.join(projectDir, '.spec-relay.json'), { version: 1, preset: 'codex' })
    const switched = loadConfig({ env: {}, home, projectDir })
    assert.equal(switched.preset, 'codex')
    assert.equal(switched.config.roles.planner.harness, 'codex')
    assert.equal(switched.config.roles.planner.model, 'gpt-6.3-astra')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('default preset follows harness detection when no config exists', () => {
  const home = tempHome()
  try {
    const empty = path.join(home, 'empty')
    fs.mkdirSync(empty)
    assert.equal(loadConfig({ env: { CLAUDECODE: '1' }, home, projectDir: empty }).preset, 'claude')
    assert.equal(loadConfig({ env: { CODEX_THREAD_ID: 't' }, home, projectDir: empty }).preset, 'codex')
    assert.equal(loadConfig({ env: { OPENCODE: '1' }, home, projectDir: empty }).preset, 'opencode-orca')
    assert.equal(loadConfig({ env: {}, home, projectDir: empty }).preset, 'opencode-orca')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('custom OpenRouter models are accepted and SPEC_RELAY_CONFIG overrides the global path', () => {
  const home = tempHome()
  try {
    const customPath = path.join(home, 'custom.json')
    writeJson(customPath, {
      version: 1,
      preset: 'opencode-orca',
      roles: {
        planner: { harness: 'opencode', model: 'openrouter/anthropic/claude-opus-5.5', reasoning: 'high' },
        reviewer: { harness: 'opencode', model: 'openrouter/anthropic/claude-opus-5.5', reasoning: 'high' },
        implementer: { harness: 'opencode', model: 'openrouter/z-ai/glm-5.3', reasoning: 'low' },
        coordinator: { harness: 'opencode', model: 'openrouter/z-ai/glm-5.3', reasoning: 'low' }
      }
    })
    const loaded = loadConfig({ env: { SPEC_RELAY_CONFIG: customPath }, home, projectDir: null })
    assert.equal(loaded.config.roles.planner.model, 'openrouter/anthropic/claude-opus-5.5')
    assert.equal(loaded.config.roles.implementer.model, 'openrouter/z-ai/glm-5.3')
    assert.deepEqual(loaded.sources, [customPath])
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('invalid configs fail with config_invalid', () => {
  const home = tempHome()
  try {
    const projectDir = path.join(home, 'project')
    fs.mkdirSync(projectDir)
    const bad = path.join(projectDir, '.spec-relay.json')
    for (const doc of [
      { version: 1, preset: 'nope' },
      { version: 1, roles: { planner: { harness: 'alien' } } },
      { version: 1, roles: { planner: { model: '' } } },
      { version: 1, unknownKey: true },
      { version: 1, harness: 'gemini' },
      { version: 1, harness: 'cli' },
      { version: 2 },
      { version: 1, limits: { maxReviewRounds: 0 } },
      { version: 1, limits: { maxTaskMinutes: 0 } },
      { version: 1, limits: { maxTaskMinutes: 'soon' } }
    ]) {
      writeJson(bad, doc)
      assert.throws(() => loadConfig({ env: {}, home, projectDir }), (err) => err instanceof RelayError && err.code === 'config_invalid')
    }
    fs.writeFileSync(bad, '{not json')
    assert.throws(() => loadConfig({ env: {}, home, projectDir }), (err) => err instanceof RelayError && err.code === 'config_invalid')
    assert.throws(() => validateConfigDoc({ roles: { planner: { harness: 'claude' } } }, { partial: false }), /preset|missing role/)
    assert.throws(
      () => validateConfigDoc({ preset: 'claude', roles: { planner: { harness: 'claude', model: 'claude-opus-5-5', reasoning: 'high' } } }, { partial: false }),
      /missing role/
    )
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('top-level harness selection merges with precedence and supports all explicit values', () => {
  const home = tempHome()
  try {
    const projectDir = path.join(home, 'project')
    fs.mkdirSync(projectDir)
    const globalPath = path.join(home, '.config', 'spec-relay', 'config.json')
    writeJson(globalPath, { version: 1, preset: 'claude', harness: 'codex' })
    let loaded = loadConfig({ env: {}, home, projectDir })
    assert.equal(loaded.config.harness, 'codex')
    assert.equal(loaded.config.roles.planner.model, 'claude-opus-5-5')

    writeJson(path.join(projectDir, '.spec-relay.json'), { version: 1, harness: 'orca' })
    loaded = loadConfig({ env: {}, home, projectDir })
    assert.equal(loaded.config.harness, 'orca')
    assert.equal(loaded.config.roles.planner.model, 'claude-opus-5-5')

    // A project preset starts clean: global harness override does not leak.
    writeJson(path.join(projectDir, '.spec-relay.json'), { version: 1, preset: 'codex' })
    loaded = loadConfig({ env: {}, home, projectDir })
    assert.equal(loaded.config.harness, 'auto')
    assert.equal(loaded.config.roles.planner.model, 'gpt-6.3-astra')

    for (const harness of ['auto', 'claude', 'codex', 'opencode', 'orca']) {
      const overridden = applyConfigOverride(buildPresetConfig('claude'), { harness })
      assert.equal(overridden.harness, harness)
    }
    assert.throws(() => validateConfigDoc({ harness: 'gemini' }, { partial: true }), /harness selection/)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('writeGlobalConfig and writeProjectConfig round-trip and applyConfigOverride merges roles', () => {
  const home = tempHome()
  try {
    const projectDir = path.join(home, 'project')
    fs.mkdirSync(projectDir)
    const base = buildPresetConfig('opencode-orca')
    const custom = applyConfigOverride(base, {
      roles: {
        planner: { model: 'openrouter/z-ai/glm-5.3' },
        reviewer: { model: 'openrouter/z-ai/glm-5.3' }
      }
    })
    assert.equal(custom.roles.planner.model, 'openrouter/z-ai/glm-5.3')
    assert.equal(custom.preset, 'opencode-orca')
    const written = writeGlobalConfig({ config: custom, env: {}, home })
    assert.equal(written.path, path.join(home, '.config', 'spec-relay', 'config.json'))
    assert.deepEqual(normalizeConfig(custom), custom)

    const override = { version: 1, roles: { implementer: { reasoning: 'low' }, coordinator: { reasoning: 'low' } } }
    const projectWritten = writeProjectConfig({ override, projectDir })
    assert.equal(projectWritten.path, path.join(projectDir, '.spec-relay.json'))
    const loaded = loadConfig({ env: {}, home, projectDir })
    assert.equal(loaded.config.roles.planner.model, 'openrouter/z-ai/glm-5.3')
    assert.equal(loaded.config.roles.implementer.reasoning, 'low')
    assert.equal(loaded.config.preset, 'opencode-orca')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
