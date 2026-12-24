import { assert, mockHost, mountWorker, test } from 'orca/testing'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import * as main from './worker'
import { PRESET_CONFIGS, cloneConfig } from './models'

test('loads default, saves the config file and reloads it from disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-relay-plugin-'))
  const file = path.join(dir, 'nested', 'config.json')
  const previous = process.env.SPEC_RELAY_CONFIG
  process.env.SPEC_RELAY_CONFIG = file
  try {
    const worker = await mountWorker(main, { host: mockHost() })
    const initial = await worker.request('config.load')
    assert.equal(initial.source, 'default')
    assert.equal(initial.config.roles.planner.model, 'openrouter/moonshotai/kimi-k3.1-pro')
    assert.equal(initial.path, file)

    const config = cloneConfig(PRESET_CONFIGS.claude)
    config.roles.implementer.model = 'claude-haiku-5-5'
    config.roles.coordinator.model = 'claude-haiku-5-5'
    const saved = await worker.request('config.save', { config })
    assert.equal(saved.saved, true)
    assert.equal(saved.path, file)
    assert.ok(fs.existsSync(file))

    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(onDisk.roles.planner.model, 'claude-opus-5-5')
    assert.equal(onDisk.roles.implementer.model, 'claude-haiku-5-5')
    assert.equal(onDisk.roles.coordinator.model, 'claude-haiku-5-5')

    // A fresh worker with empty storage reads the file the skill reads.
    const worker2 = await mountWorker(main, { host: mockHost() })
    const loaded = await worker2.request('config.load')
    assert.equal(loaded.source, 'file')
    assert.equal(loaded.config.roles.planner.model, 'claude-opus-5-5')
    await worker.deactivate()
    await worker2.deactivate()
  } finally {
    if (previous === undefined) delete process.env.SPEC_RELAY_CONFIG
    else process.env.SPEC_RELAY_CONFIG = previous
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('keeps a stored selection when the target file cannot be written', async () => {
  const file = path.join('/dev/null', 'config.json')
  const previous = process.env.SPEC_RELAY_CONFIG
  process.env.SPEC_RELAY_CONFIG = file
  try {
    const worker = await mountWorker(main, { host: mockHost() })
    const answer = await worker.request('config.save', { config: cloneConfig(PRESET_CONFIGS.codex) })
    assert.equal(answer.saved, false)
    assert.ok(answer.error)
    assert.equal(answer.config.roles.planner.model, 'gpt-6.3-astra')
    const stored = await worker.request('config.load')
    assert.equal(stored.source, 'storage')
    assert.equal(stored.config.roles.implementer.model, 'gpt-6.2-sol')
    await worker.deactivate()
  } finally {
    if (previous === undefined) delete process.env.SPEC_RELAY_CONFIG
    else process.env.SPEC_RELAY_CONFIG = previous
  }
})

test('rejects an incomplete config', async () => {
  const worker = await mountWorker(main, { host: mockHost() })
  let error: unknown
  try {
    await worker.request('config.save', { config: { version: 1 } as never })
  } catch (caught) {
    error = caught
  }
  assert.ok(error)
  assert.match(String(error), /invalid_config|Config needs/)
  let harnessError: unknown
  try {
    const config = cloneConfig(PRESET_CONFIGS.claude)
    config.harness = 'made-up'
    await worker.request('config.save', { config })
  } catch (caught) {
    harnessError = caught
  }
  assert.ok(harnessError)
  assert.match(String(harnessError), /invalid_config|Config needs/)
  let levelError: unknown
  try {
    const config = cloneConfig(PRESET_CONFIGS['qwen4-local'])
    config.roles.implementer.reasoning = 'max'
    await worker.request('config.save', { config })
  } catch (caught) {
    levelError = caught
  }
  assert.match(String(levelError), /invalid_config|Config needs/)
  let limitError: unknown
  try {
    const config = cloneConfig(PRESET_CONFIGS['qwen4-local'])
    config.limits.maxTaskMinutes = 0
    await worker.request('config.save', { config })
  } catch (caught) {
    limitError = caught
  }
  assert.match(String(limitError), /invalid_config|Config needs/)
  await worker.deactivate()
})
