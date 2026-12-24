import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { PRESET_CONFIGS, cloneConfig } from './models'
import type { RelayConfig } from './protocol'

test('loads the config, switches to a preset and saves it through the worker', async () => {
  let saved: RelayConfig | null = null
  const host = mockHost({
    requests: {
      'config.load': () => ({
        config: cloneConfig(PRESET_CONFIGS['opencode-orca']),
        source: 'default',
        path: '/tmp/spec-relay/config.json'
      }),
      'config.save': (input: { config: RelayConfig }) => {
        saved = input.config
        return { saved: true, path: '/tmp/spec-relay/config.json', config: input.config }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()

  assert.ok(view.find({ text: 'Spec Relay' }))
  assert.match(view.summary().join('\n'), /Configuration loaded/)

  await view.press({ text: 'Claude' })
  await view.select({ label: 'Execution harness' }, 'orca')
  await view.press({ text: 'Save configuration' })
  await view.settled()

  assert.ok(saved)
  assert.equal(saved.harness, 'orca')
  assert.equal(saved.roles.planner.model, 'claude-opus-5-5')
  assert.equal(saved.roles.reviewer.model, 'claude-opus-5-5')
  assert.equal(saved.roles.implementer.model, 'claude-sonnet-5-5')
  assert.equal(saved.roles.coordinator.model, 'claude-sonnet-5-5')
  assert.match(view.summary().join('\n'), /Saved/)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('the Qwen4 preset runs in Orca, and editing the implementer leaves the coordinator alone', async () => {
  let saved: RelayConfig | null = null
  const loaded = cloneConfig(PRESET_CONFIGS['opencode-orca'])
  loaded.roles.implementer.reasoning = 'max'
  const host = mockHost({
    requests: {
      'config.load': () => ({ config: loaded, source: 'file', path: '/tmp/spec-relay/config.json' }),
      'config.save': (input: { config: RelayConfig }) => {
        saved = input.config
        return { saved: true, path: '/tmp/spec-relay/config.json', config: input.config }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()

  // Choosing Qwen4 while "max" is selected falls back to a level Qwen4 has.
  await view.select(view.findAll({ label: 'Model' })[1], 'orbilyte/qwen4-local')
  await view.press({ text: 'Save configuration' })
  await view.settled()
  assert.deepEqual(saved!.roles.implementer, { harness: 'opencode', model: 'orbilyte/qwen4-local', reasoning: 'high' })
  assert.deepEqual(saved!.roles.coordinator, PRESET_CONFIGS['opencode-orca'].roles.coordinator)

  await view.press({ text: 'Qwen4 local (Claude plans)' })
  await view.press({ text: 'Save configuration' })
  await view.settled()
  assert.deepEqual(saved, PRESET_CONFIGS['qwen4-local'])

  // Leaving Qwen4 drops a level only Qwen4 has, and leaving its preset drops its host.
  await view.select(view.findAll({ label: 'Reasoning' })[1], 'xhigh')
  await view.select(view.findAll({ label: 'Model' })[1], 'openrouter/z-ai/glm-5.3')
  await view.press({ text: 'Save configuration' })
  await view.settled()
  assert.equal(saved!.roles.implementer.reasoning, 'high')
  await view.press({ text: 'Claude' })
  await view.press({ text: 'Save configuration' })
  await view.settled()
  assert.deepEqual(saved, PRESET_CONFIGS.claude)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows the warning and export fallback when writing the file fails', async () => {
  const host = mockHost({
    requests: {
      'config.load': () => ({
        config: cloneConfig(PRESET_CONFIGS.codex),
        source: 'file',
        path: '/read-only/config.json'
      }),
      'config.save': (input: { config: RelayConfig }) => ({
        saved: false,
        path: '/read-only/config.json',
        config: input.config,
        error: 'EACCES: permission denied'
      })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ text: 'Save configuration' })
  await view.settled()
  assert.match(view.summary().join('\n'), /Stored in Orca only/)
  assert.equal(view.find({ text: 'Export JSON…' }) !== null, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('switching a group harness swaps in that harness defaults and custom models are editable', async () => {
  const host = mockHost({
    requests: {
      'config.load': () => ({
        config: cloneConfig(PRESET_CONFIGS['opencode-orca']),
        source: 'default',
        path: '/tmp/spec-relay/config.json'
      }),
      'config.save': (input: { config: RelayConfig }) => ({
        saved: true,
        path: '/tmp/spec-relay/config.json',
        config: input.config
      })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()

  const harnessSelects = view.findAll({ label: 'Harness' })
  assert.equal(harnessSelects.length, 3)
  await view.select(harnessSelects[0], 'codex')
  await view.settled()

  const preview = view.find({ type: 'CodeView' })
  assert.ok(preview)
  assert.match(JSON.stringify(preview), /gpt-6\.3-astra/)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
