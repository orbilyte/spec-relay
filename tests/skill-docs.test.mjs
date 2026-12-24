import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { validateConfigDoc } from '../skills/spec-relay/scripts/lib/config.mjs'
import { modelCatalogIds } from './helpers.mjs'

const PUBLIC_DOCS = ['README.md', 'README.de.md', 'CONTRIBUTING.md', 'SECURITY.md']
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function read(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')
}

function parseFrontmatter(markdown) {
  assert.ok(markdown.startsWith('---\n'), 'frontmatter must start at the first line')
  const end = markdown.indexOf('\n---\n', 4)
  assert.ok(end > 0, 'frontmatter must close')
  const raw = markdown.slice(4, end)
  const data = {}
  let key = null
  let buffer = []
  const flush = () => {
    if (key) data[key] = buffer.join(' ').replace(/\s+/g, ' ').trim()
  }
  for (const line of raw.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (match && !line.startsWith(' ')) {
      flush()
      key = match[1]
      buffer = []
      let value = match[2].trim()
      if (value === '>-' || value === '>') value = ''
      buffer.push(value.replace(/^"|"$/g, '').replace(/^'|'$/g, ''))
    } else if (key && line.trim()) {
      buffer.push(line.trim())
    }
  }
  flush()
  return { data, body: markdown.slice(end + 5) }
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, out)
    else out.push(full)
  }
  return out
}

test('SKILL.md is a standard generic Agent Skill with valid frontmatter and concise references', () => {
  const markdown = read('skills/spec-relay/SKILL.md')
  const { data, body } = parseFrontmatter(markdown)
  assert.equal(data.name, 'spec-relay')
  assert.match(data.name, /^[a-z0-9]+(-[a-z0-9]+)*$/)
  assert.ok(data.description && data.description.length > 40)
  assert.ok(data.description.length <= 1024)
  assert.match(data.description, /Claude/)
  assert.match(data.description, /Codex/)
  assert.match(data.description, /OpenCode/)
  assert.match(data.description, /Orca/)
  const lineCount = markdown.split('\n').length
  assert.ok(lineCount <= 200, `SKILL.md should stay concise, got ${lineCount} lines`)
  for (const ref of [
    'references/workflow.md',
    'references/config-and-presets.md',
    'references/harness-adapters.md',
    'references/spec-kit.md',
    'references/orca-plugin.md',
    'scripts/relay.mjs'
  ]) {
    assert.ok(body.includes(ref), `SKILL.md mentions ${ref}`)
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'skills/spec-relay', ref)), `${ref} exists`)
  }
  // Blocker gate, evidence requirement, independent review, bounded loop, DoD and resume must be explicit.
  assert.match(body, /blocker gate/i)
  assert.match(body, /state resolve-blocker --decision/i)
  assert.match(body, /never invent/i)
  assert.match(body, /actual implementation/i)
  assert.match(body, /Maximum \*\*2 review\s+rounds\*\*/i)
  assert.match(body, /Definition of Done/i)
  assert.match(body, /state finish/i)
  assert.match(body, /state show/i)
  assert.match(body, /host-fallback/)
  assert.doesNotMatch(markdown, /speckit-relay|Speckit Relay/)
})

test('example configs validate and include harness selection; project override is partial', () => {
  for (const name of [
    'examples/config.claude.json',
    'examples/config.opencode-orca.json',
    'examples/config.codex.json',
    'examples/config.openrouter-custom.json'
  ]) {
    const doc = JSON.parse(read(name))
    validateConfigDoc(doc, { partial: false, source: name })
    assert.equal(doc.version, 1)
    assert.equal(doc.harness, 'auto')
  }
  const project = JSON.parse(read('examples/project.spec-relay.json'))
  validateConfigDoc(project, { partial: true, source: 'examples/project.spec-relay.json' })
  assert.equal(project.harness, 'orca')
})

test('generated OpenCode agent examples match the router output', async () => {
  const { buildPresetConfig, ROLE_NAMES } = await import('../skills/spec-relay/scripts/lib/presets.mjs')
  const { renderOpencodeAgent } = await import('../skills/spec-relay/scripts/lib/router.mjs')
  const config = buildPresetConfig('opencode-orca')
  for (const role of ROLE_NAMES) {
    const file = `examples/opencode/agents/spec-relay-${role}.md`
    assert.equal(read(file), renderOpencodeAgent(role, config))
  }
})

test('Orca plugin manifest, files and models are consistent with the skill presets and harness selection', () => {
  const manifest = JSON.parse(read('orca-plugin/orca-plugin.json'))
  assert.equal(manifest.manifestVersion, 2)
  assert.equal(manifest.id, 'spec-relay')
  assert.equal(manifest.name, 'Spec Relay')
  assert.equal(manifest.repository, 'https://github.com/orbilyte/spec-relay')
  assert.equal(manifest.execution, 'trusted-worker')
  assert.equal(manifest.pluginApi, 1)
  assert.ok(manifest.engines.orca.startsWith('>='))
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'orca-plugin', manifest.main)))
  assert.equal(manifest.contributes.panels.length, 1)
  assert.equal(manifest.contributes.panels[0].title, 'Spec Relay')
  assert.equal(manifest.contributes.panels[0].ui, 'components')
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'orca-plugin', manifest.contributes.panels[0].entry)))
  assert.deepEqual(manifest.capabilities.map((c) => c.kind), ['storage:own'])

  const modelsSource = read('orca-plugin/src/models.ts')
  for (const model of modelCatalogIds()) {
    assert.ok(modelsSource.includes(`'${model}'`), `plugin models include ${model}`)
  }
  for (const value of ['auto', 'claude', 'codex', 'opencode', 'orca']) {
    assert.ok(modelsSource.includes(`value: '${value}'`), `plugin harness options include ${value}`)
  }
  assert.ok(read('orca-plugin/src/panel.tsx').includes('Execution harness'))
  assert.ok(read('orca-plugin/src/worker.ts').includes('SPEC_RELAY_CONFIG'))
  assert.ok(read('orca-plugin/src/panel.check.ts').includes('defineCheck'))
  assert.ok(read('orca-plugin/src/worker.test.ts').includes('config.save'))
  assert.ok(read('orca-plugin/src/panel.test.tsx').includes('Save configuration'))
  assert.ok(read('orca-plugin/src/panel.test.tsx').includes('Execution harness'))
})

test(
  'Orca plugin presets, models and Qwen4 levels equal the CLI',
  { skip: !process.features.typescript && 'needs a Node version that loads TypeScript' },
  async () => {
    const cli = await import('../skills/spec-relay/scripts/lib/presets.mjs')
    const plugin = await import('../orca-plugin/src/models.ts')
    assert.deepEqual(plugin.PRESET_CONFIGS, Object.fromEntries(cli.PRESET_NAMES.map((name) => [name, cli.buildPresetConfig(name)])))
    assert.deepEqual(plugin.PRESET_OPTIONS.map((option) => option.value), cli.PRESET_NAMES)
    assert.deepEqual(plugin.MODEL_REASONING, cli.MODEL_REASONING)
    for (const [harness, models] of Object.entries(plugin.MODELS)) {
      assert.deepEqual(models.map(({ value, label }) => ({ id: value, label })), cli.MODEL_CATALOG[harness])
    }
  }
)

test('dogfood spec artifacts exist and every task is checked', () => {
  for (const file of ['spec.md', 'plan.md', 'tasks.md', 'research.md', 'data-model.md', 'quickstart.md', 'contracts/cli.md', 'contracts/orca-plugin.md', 'contracts/state-machine.md']) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'specs/001-spec-relay', file)), `${file} exists`)
  }
  const spec = read('specs/001-spec-relay/spec.md')
  assert.match(spec, /Spec Relay Skill Package/)
  assert.match(spec, /Acceptance Scenarios/)
  assert.match(spec, /FR-001/)
  assert.match(spec, /FR-010/)
  assert.match(spec, /SC-001/)
  const plan = read('specs/001-spec-relay/plan.md')
  assert.match(plan, /Constitution Check/)
  const constitution = read('.specify/memory/constitution.md')
  assert.match(constitution, /Spec Relay Constitution/)
  assert.match(constitution, /Evidence, Not Claims/)
  assert.match(constitution, /Blocker Gate/)
  assert.match(constitution, /spec and the checked\s+plan together/)
  assert.match(constitution, /never\s+merges/)
  const tasks = read('specs/001-spec-relay/tasks.md')
  assert.match(tasks, /- \[x\] T001/)
  assert.match(tasks, /- \[x\] T048/)
  assert.doesNotMatch(tasks, /- \[ \]/, 'all tasks should be checked before release')
  const opts = JSON.parse(read('.specify/init-options.json'))
  assert.equal(opts.speckit_version, '1.5.0')
  const integration = JSON.parse(read('.specify/integration.json'))
  for (const harness of ['claude', 'codex', 'opencode']) {
    assert.ok(integration.installed_integrations.includes(harness), `${harness} integration installed`)
  }
  assert.ok(fs.existsSync(path.join(REPO_ROOT, '.claude/skills/speckit-specify/SKILL.md')))
  assert.ok(fs.existsSync(path.join(REPO_ROOT, '.agents/skills/speckit-specify/SKILL.md')))
  assert.ok(fs.existsSync(path.join(REPO_ROOT, '.opencode/commands/speckit.specify.md')))
})

test('README covers the required sections, its local links resolve, and the repository keeps the MIT license without obvious secrets', () => {
  const readme = read('README.md')
  for (const needle of [
    '# Spec Relay',
    'default spec engine',
    'Claude Code',
    'OpenCode',
    'Codex',
    'OpenRouter',
    'Early version',
    '## How it works',
    'No blocker is open',
    'evidence',
    'Definition of Done',
    '## Quick start',
    '## Example',
    '## Choose your models',
    'Build with a local model',
    '## Requirements',
    '## Limits',
    '## Security',
    '## Remove',
    'README.de.md',
    'MIT'
  ]) {
    assert.ok(readme.includes(needle), `README mentions ${needle}`)
  }
  // Reference knowledge lives in the skill references instead of the README.
  assert.match(read('skills/spec-relay/references/harness-adapters.md'), /Capabilities \(never faked\)/)
  assert.match(read('skills/spec-relay/references/harness-adapters.md'), /Explicit override/)
  assert.match(read('skills/spec-relay/references/workflow.md'), /Independent review/)
  assert.match(read('skills/spec-relay/references/workflow.md'), /After context compaction/)
  assert.match(read('skills/spec-relay/references/config-and-presets.md'), /## Schema/)
  assert.match(read('skills/spec-relay/references/orca-plugin.md'), /Install and approve in Orca/)
  for (const file of PUBLIC_DOCS) {
    for (const [, target] of read(file).matchAll(/(?:\]\(|src=")(?!https?:|#)([^)#"]+)/g)) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, target)), `${file} links to existing ${target}`)
    }
  }
  assert.match(read('LICENSE'), /MIT License/)
  const suspicious = /sk-or-v1-[A-Za-z0-9]{8,}|sk-ant-[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{20,}/
  for (const rel of [
    ...PUBLIC_DOCS,
    'examples/config.claude.json',
    'examples/config.opencode-orca.json',
    'examples/config.codex.json',
    'examples/config.openrouter-custom.json',
    'orca-plugin/orca-plugin.json',
    'skills/spec-relay/SKILL.md'
  ]) {
    assert.doesNotMatch(read(rel), suspicious, `${rel} has no obvious secret`)
  }
})

test('project-owned files use the spec-relay / Spec Relay name consistently', () => {
  const oldName = /speckit-relay|speckit_relay|Speckit Relay|SPECKIT_RELAY/i
  const selfPath = fileURLToPath(import.meta.url)
  const files = [
    ...PUBLIC_DOCS.map((file) => path.join(REPO_ROOT, file)),
    ...walkFiles(path.join(REPO_ROOT, 'skills')),
    ...walkFiles(path.join(REPO_ROOT, 'orca-plugin/src')),
    ...walkFiles(path.join(REPO_ROOT, 'examples')),
    ...walkFiles(path.join(REPO_ROOT, 'specs/001-spec-relay')),
    ...walkFiles(path.join(REPO_ROOT, 'tests')).filter((file) => file !== selfPath),
    ...walkFiles(path.join(REPO_ROOT, 'scripts')),
    path.join(REPO_ROOT, 'orca-plugin/orca-plugin.json'),
    path.join(REPO_ROOT, 'orca-plugin/README.md')
  ]
  for (const file of files) {
    if (!/\.(md|mjs|ts|tsx|json|sh|txt)$/.test(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(text, oldName, `${path.relative(REPO_ROOT, file)} still uses the old name`)
  }
})
