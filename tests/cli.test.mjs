import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI = path.join(REPO_ROOT, 'skills/spec-relay/scripts/relay.mjs')

function tempDir(prefix = 'spec-relay-cli-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

// The suite itself may run inside Claude, Codex, OpenCode or Orca. Drop their
// markers so each test only sees the harness it sets up.
const BASE_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(ORCA|CLAUDE|CODEX|OPENCODE)/.test(name))
)

function runCli(args, { cwd, env = {}, input } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: cwd || REPO_ROOT,
    env: { ...BASE_ENV, ...env },
    encoding: 'utf8',
    input
  })
  let json = null
  if (result.stdout.trim().startsWith('{')) {
    try {
      json = JSON.parse(result.stdout)
    } catch {
      json = null
    }
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, json }
}

test('config set writes global and project configs incl. harness selection, route resolves host and execution', () => {
  const home = tempDir()
  try {
    const projectDir = path.join(home, 'project')
    fs.mkdirSync(projectDir)
    // An explicit harness needs its CLI on PATH; the machine may not have Claude installed.
    fs.writeFileSync(path.join(home, 'claude'), '#!/bin/sh\n', { mode: 0o755 })
    const env = { SPEC_RELAY_CONFIG: path.join(home, 'global.json'), HOME: home, XDG_CONFIG_HOME: path.join(home, 'xdg'), PATH: home }

    let res = runCli(['config', 'set', '--preset', 'claude', '--harness', 'orca', '--scope', 'global', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.config.harness, 'orca')
    assert.equal(res.json.config.roles.planner.model, 'claude-opus-5-5')
    assert.ok(fs.existsSync(path.join(home, 'global.json')))

    res = runCli(
      ['config', 'set', '--fast-model', 'claude-haiku-5-5', '--strong-reasoning', 'xhigh', '--harness', 'claude', '--scope', 'project', '--json'],
      { cwd: projectDir, env }
    )
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.config.harness, 'claude')
    assert.equal(res.json.config.roles.planner.reasoning, 'xhigh')
    assert.equal(res.json.config.roles.reviewer.reasoning, 'xhigh')
    assert.equal(res.json.config.roles.implementer.model, 'claude-haiku-5-5')
    assert.equal(res.json.config.roles.coordinator.model, 'claude-haiku-5-5')
    assert.ok(fs.existsSync(path.join(projectDir, '.spec-relay.json')))

    res = runCli(['route', '--role', 'implementer', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.route.model, 'claude-haiku-5-5')
    assert.equal(res.json.route.harness, 'claude')
    assert.equal(res.json.host.configured, 'claude')
    assert.equal(res.json.host.host, 'claude')
    assert.equal(res.json.host.source, 'config')
    assert.equal(res.json.route.execution.mode, 'claude-subagent')
    assert.equal(res.json.route.effective.model, 'claude-haiku-5-5')
    assert.match(res.json.route.launch.cli, /claude --model claude-haiku-5-5/)

    res = runCli(['config', 'show', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.config.preset, 'claude')
    assert.equal(res.json.config.harness, 'claude')
    assert.equal(res.json.sources.length, 2)

    // Project file can pin a different preset cleanly (harness returns to auto).
    res = runCli(['config', 'set', '--preset', 'codex', '--scope', 'project', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['route', '--role', 'planner', '--json'], { cwd: projectDir, env })
    assert.equal(res.json.route.model, 'gpt-6.3-astra')
    assert.equal(res.json.configPreset, 'codex')
    assert.equal(res.json.host.configured, 'auto')

    // Invalid values and unknown flags exit 1 with JSON errors.
    res = runCli(['config', 'set', '--preset', 'nope', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.ok, false)
    assert.equal(res.json.error.code, 'config_invalid')

    res = runCli(['config', 'set', '--harness', 'gemini', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'config_invalid')

    res = runCli(['config', 'set', '--bogus-flag', 'x', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'unknown_flag')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('config set refuses a Qwen4 reasoning level it lacks before writing the project file', () => {
  const home = tempDir()
  try {
    const env = { SPEC_RELAY_CONFIG: path.join(home, 'config.json'), HOME: home }
    let res = runCli(['setup', '--preset', 'qwen4-local', '--json'], { cwd: home, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.harness, 'orca')
    res = runCli(['config', 'set', '--scope', 'project', '--implementer-reasoning', 'max', '--json'], { cwd: home, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'config_invalid')
    assert.equal(fs.existsSync(path.join(home, '.spec-relay.json')), false)

    // One model ID cannot serve the Claude coordinator and the OpenCode implementer.
    for (const scope of ['global', 'project']) {
      res = runCli(['config', 'set', '--scope', scope, '--fast-model', 'openrouter/z-ai/glm-5.3', '--json'], { cwd: home, env })
      assert.equal(res.status, 1)
      assert.match(res.json.error.message, /--implementer-model/)
    }
    assert.equal(fs.existsSync(path.join(home, '.spec-relay.json')), false)
    res = runCli(['config', 'set', '--fast-harness', 'opencode', '--fast-model', 'openrouter/z-ai/glm-5.3', '--json'], { cwd: home, env })
    assert.equal(res.status, 0, res.stderr)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('setup writes a preset with harness selection and detect reports host capabilities', () => {
  const home = tempDir()
  try {
    const projectDir = path.join(home, 'project')
    fs.mkdirSync(projectDir)
    const env = {
      SPEC_RELAY_CONFIG: path.join(home, 'config.json'),
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, 'xdg'),
      ORCA_TERMINAL_HANDLE: 'h',
      OPENCODE: '1'
    }
    let res = runCli(['detect', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.detection.harness, 'orca')
    assert.equal(res.json.detection.agent, 'opencode')
    assert.equal(res.json.host.host, 'orca')
    assert.equal(res.json.host.source, 'detected')
    assert.equal(res.json.host.capabilities.crossHarness, true)
    assert.deepEqual(res.json.host.capabilities.workerHarnesses, ['claude', 'codex', 'opencode'])
    assert.equal(res.json.suggestedPreset, 'opencode-orca')

    res = runCli(['setup', '--preset', 'opencode-orca', '--harness', 'orca', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.preset, 'opencode-orca')
    assert.equal(res.json.harness, 'orca')
    assert.equal(res.json.config.roles.planner.model, 'openrouter/moonshotai/kimi-k3.1-pro')
    assert.equal(res.json.config.roles.implementer.model, 'openrouter/deepseek/deepseek-v4.1-flash-1214')

    res = runCli(['detect', '--json'], { cwd: projectDir, env })
    assert.equal(res.json.config.effectivePreset, 'opencode-orca')
    assert.equal(res.json.config.configuredHarness, 'orca')

    res = runCli(['presets', '--json'], { cwd: projectDir, env })
    assert.equal(res.json.presets.length, 4)
    assert.equal(res.json.presets[0].harness, 'auto')

    res = runCli(['setup', '--preset', 'codex', '--harness', 'nope', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'config_invalid')
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('config import accepts an exported Orca plugin config and rejects malformed files', () => {
  const dir = tempDir()
  try {
    const env = { SPEC_RELAY_CONFIG: path.join(dir, 'config.json'), HOME: dir }
    const exported = path.join(dir, 'exported.json')
    const cfg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'examples/config.openrouter-custom.json'), 'utf8'))
    fs.writeFileSync(exported, JSON.stringify(cfg))
    let res = runCli(['config', 'import', '--file', exported, '--json'], { cwd: dir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.config.roles.planner.model, cfg.roles.planner.model)
    assert.equal(res.json.config.roles.implementer.model, 'openrouter/z-ai/glm-5.3')
    assert.equal(res.json.config.harness, cfg.harness)

    const badFile = path.join(dir, 'bad.json')
    fs.writeFileSync(badFile, JSON.stringify({ version: 1, roles: { planner: { harness: 'unknown' } } }))
    res = runCli(['config', 'import', '--file', badFile, '--json'], { cwd: dir, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'config_invalid')

    fs.writeFileSync(badFile, JSON.stringify({ version: 1, harness: 'gemini' }))
    res = runCli(['config', 'import', '--file', badFile, '--json'], { cwd: dir, env })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'config_invalid')

    res = runCli(['config', 'validate', '--file', exported, '--json'], { cwd: dir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.partial, false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('state CLI drives blocker gate, evidence, review and Definition-of-Done finish across processes', () => {
  const dir = tempDir()
  try {
    const feature = path.join(dir, 'specs', '001-demo')
    let res = runCli(['state', 'init', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.status.phase, 'intake')
    assert.ok(fs.existsSync(path.join(feature, 'state.json')))
    assert.ok(fs.existsSync(path.join(feature, 'blockers.md')))

    res = runCli(['state', 'start-implement', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'approval_required')

    res = runCli(['state', 'spec-draft', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['state', 'block', feature, '--kind', 'product', '--reason', 'Export PDF or CSV?', '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.status.phase, 'blocked')
    assert.equal(res.json.status.openBlockers, 1)
    let blockers = fs.readFileSync(path.join(feature, 'blockers.md'), 'utf8')
    assert.match(blockers, /Export PDF or CSV\?/)
    assert.match(blockers, /\| open \|/)

    res = runCli(['state', 'approve', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'blocked')

    res = runCli(['state', 'resolve-blocker', feature, '--decision', 'CSV', '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'invalid_payload')
    res = runCli(
      ['state', 'resolve-blocker', feature, '--decision', 'CSV only', '--rationale', 'User confirmed CSV for v1', '--json'],
      { cwd: dir }
    )
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.result.resumed, true)
    assert.equal(res.json.status.phase, 'spec_draft')
    blockers = fs.readFileSync(path.join(feature, 'blockers.md'), 'utf8')
    assert.match(blockers, /\| resolved \|/)
    assert.match(blockers, /CSV only/)
    assert.match(blockers, /User confirmed CSV for v1/)

    res = runCli(['state', 'plan-ready', feature, '--json'], { cwd: dir })
    assert.equal(res.json.error.code, 'files_missing')
    const tasksFile = path.join(feature, 'tasks.md')
    fs.writeFileSync(path.join(feature, 'spec.md'), '# Spec\n')
    fs.writeFileSync(path.join(feature, 'plan.md'), '# Plan\n')
    fs.writeFileSync(tasksFile, '- [ ] T001 Build\n- [ ] T002 Test\n')
    res = runCli(['state', 'plan-ready', feature, '--json'], { cwd: dir })
    assert.equal(res.json.status.phase, 'planned')

    res = runCli(['state', 'block', feature, '--kind', 'technical', '--reason', 'Use in-memory cache', '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.result.blocked, false)
    assert.equal(res.json.status.phase, 'planned')
    assert.equal(res.json.status.assumptions, 1)

    res = runCli(['state', 'approve', feature, '--by', 'user', '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'check_required')
    res = runCli(
      ['state', 'evidence', feature, '--kind', 'review', '--check', 'plan', '--status', 'pass', '--summary', 'no findings', '--json'],
      { cwd: dir }
    )
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.result.evidence.check, 'plan')
    res = runCli(['state', 'approve', feature, '--by', 'user', '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    // The approval holds for the files on disk.
    fs.writeFileSync(path.join(feature, 'plan.md'), '# Other plan\n')
    res = runCli(['state', 'start-implement', feature, '--json'], { cwd: dir })
    assert.equal(res.json.error.code, 'approval_required')
    assert.deepEqual(res.json.error.details.changed, ['plan.md'])
    fs.writeFileSync(path.join(feature, 'plan.md'), '# Plan\n')
    res = runCli(['state', 'start-implement', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['state', 'submit-review', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'evidence_required')

    res = runCli(
      [
        'state', 'evidence', feature, '--kind', 'test', '--summary', 'unit tests',
        '--command', 'node --test tests/*.test.mjs', '--result', '32 passed', '--status', 'pass', '--json'
      ],
      { cwd: dir }
    )
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.status.evidenceCount, 2)

    res = runCli(['state', 'submit-review', feature, '--json'], { cwd: dir })
    assert.equal(res.json.status.phase, 'reviewing')
    res = runCli(['state', 'review', feature, '--verdict', 'needs_fix', '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'invalid_payload')
    res = runCli(['state', 'review', feature, '--verdict', 'needs_fix', '--note', 'tests/a.test.mjs:10 missing edge case', '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.result.action, 'fix')
    assert.equal(res.json.status.phase, 'implementing')

    res = runCli(
      [
        'state', 'evidence', feature, '--kind', 'test', '--summary', 'fixed tests',
        '--command', 'node --test tests/*.test.mjs', '--result', '34 passed', '--status', 'pass', '--json'
      ],
      { cwd: dir }
    )
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['state', 'submit-review', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['state', 'review', feature, '--verdict', 'pass', '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.result.action, 'validated')
    assert.equal(res.json.status.phase, 'validated')

    fs.writeFileSync(tasksFile, '- [x] T001 Build\n- [ ] T002 Test\n')
    res = runCli(['state', 'dod', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.dod.ok, false)
    assert.equal(res.json.dod.checks.find((check) => check.id === 'tasks_complete').ok, false)
    res = runCli(['state', 'finish', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'dod_incomplete')

    fs.writeFileSync(tasksFile, '- [x] T001 Build\n- [x] T002 Test\n')
    res = runCli(['state', 'evidence', feature, '--kind', 'report', '--summary', 'Final report: built, tested, reviewed PASS, no open points', '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.status.hasReportEvidence, true)

    // Another task list cannot stand in for the approved one.
    const otherTasks = path.join(dir, 'other-tasks.md')
    fs.writeFileSync(otherTasks, '- [x] T001 Easy\n')
    res = runCli(['state', 'finish', feature, '--tasks', otherTasks, '--json'], { cwd: dir })
    assert.equal(res.json.error.code, 'approval_required')
    res = runCli(['state', 'finish', feature, '--json'], { cwd: dir })
    assert.equal(res.json.error.code, 'dod_incomplete')
    assert.match(res.json.error.message, /pull_request/)
    res = runCli(
      ['state', 'evidence', feature, '--kind', 'pull-request', '--summary', 'opened', '--url', 'https://github.com/acme/shop/pull/7', '--json'],
      { cwd: dir }
    )
    assert.equal(res.status, 0, res.stderr)

    res = runCli(['state', 'dod', feature, '--json'], { cwd: dir })
    assert.equal(res.json.dod.ok, true)
    res = runCli(['state', 'finish', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.status.phase, 'done')
    assert.equal(res.json.result.action, 'done')

    res = runCli(['state', 'show', feature, '--json'], { cwd: dir })
    assert.equal(res.json.status.phase, 'done')
    assert.equal(res.json.status.reviews.length, 2)
    assert.equal(res.json.status.evidenceCount, 5)
    assert.ok(fs.existsSync(res.json.paths.blockers))

    res = runCli(['state', 'submit-review', feature, '--json'], { cwd: dir })
    assert.equal(res.status, 1)
    assert.equal(res.json.error.code, 'invalid_transition')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the time limit per task comes from the preset, can be changed and is part of the implementer route', () => {
  const home = tempDir()
  try {
    const env = { HOME: home, SPEC_RELAY_CONFIG: path.join(home, 'config.json'), ORCA_TERMINAL_HANDLE: 'test' }
    const route = (role) => runCli(['route', '--role', role, '--json'], { cwd: home, env }).json.route.maxTaskMinutes
    assert.equal(runCli(['setup', '--preset', 'qwen4-local', '--json'], { cwd: home, env }).status, 0)
    assert.equal(route('implementer'), 30)
    assert.equal(route('reviewer'), undefined)
    let res = runCli(['config', 'set', '--max-task-minutes', '45'], { cwd: home, env })
    assert.match(res.stdout, /maxTaskMinutes: 45/)
    assert.equal(route('implementer'), 45)
    res = runCli(['route', '--role', 'implementer'], { cwd: home, env })
    assert.match(res.stdout, /Time limit: 45 minutes per task/)
    res = runCli(['config', 'set', '--max-task-minutes', '0', '--json'], { cwd: home, env })
    assert.equal(res.json.error.code, 'config_invalid')
    res = runCli(['config', 'set', '--max-task-minutes=', '--json'], { cwd: home, env })
    assert.equal(res.json.error.code, 'config_invalid')
    // Other presets have no limit.
    assert.equal(runCli(['setup', '--preset', 'claude', '--json'], { cwd: home, env }).status, 0)
    assert.equal(route('implementer'), undefined)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('state amend shows the diff to the approved files and changes nothing until it is confirmed', () => {
  const dir = tempDir()
  try {
    const feature = path.join(dir, 'specs', '001-demo')
    const run = (...args) => runCli(['state', args[0], feature, ...args.slice(1), '--json'], { cwd: dir })
    const git = (...args) => {
      const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' })
      assert.equal(res.status, 0, res.stderr)
    }
    run('init')
    fs.writeFileSync(path.join(feature, 'spec.md'), '# Spec\n')
    fs.writeFileSync(path.join(feature, 'plan.md'), '# Plan\nUse 512 bytes\n')
    fs.writeFileSync(path.join(feature, 'tasks.md'), '- [ ] T001 Build\n')
    run('spec-draft')
    run('plan-ready')
    run('evidence', '--kind', 'review', '--check', 'plan', '--status', 'pass', '--summary', 'ok')
    run('approve', '--by', 'user')
    assert.equal(run('start-implement').status, 0)
    const planFile = path.join(feature, 'plan.md')
    fs.writeFileSync(planFile, '# Plan\nUse 1000 bytes\n')

    // Without the approved text there is no diff to show.
    let res = run('amend')
    assert.equal(res.json.error.code, 'approved_text_missing')
    fs.writeFileSync(planFile, '# Plan\nUse 512 bytes\n')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'Approved')
    // Later commits, also with ticked tasks, do not hide the approved version.
    fs.writeFileSync(planFile, '# Plan\nUse 1000 bytes\n')
    fs.writeFileSync(path.join(feature, 'tasks.md'), '- [x] T001 Build\n')
    git('commit', '-qam', 'Correct the plan')

    const before = fs.readFileSync(path.join(feature, 'state.json'), 'utf8')
    res = run('amend')
    assert.equal(res.status, 0, res.stderr)
    assert.deepEqual(res.json.changed, ['plan.md'])
    assert.match(res.json.diff, /-Use 512 bytes\n\+Use 1000 bytes/)
    assert.doesNotMatch(res.json.diff, /T001/)
    assert.equal(fs.readFileSync(path.join(feature, 'state.json'), 'utf8'), before)

    assert.equal(run('amend', '--by', 'maintainer', '--reason', 'Round number').json.error.code, 'confirmation_required')
    assert.equal(run('amend', '--confirm', res.json.confirm).json.error.code, 'invalid_payload')
    assert.equal(fs.readFileSync(path.join(feature, 'state.json'), 'utf8'), before)
    // Personal git settings cannot hide the change.
    fs.writeFileSync(path.join(dir, 'attributes'), '*.md binary\n')
    const config = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.attributesFile', GIT_CONFIG_VALUE_0: path.join(dir, 'attributes') }
    assert.match(runCli(['state', 'amend', feature, '--json'], { cwd: dir, env: config }).json.diff, /\+Use 1000 bytes/)
    res = run('event', '--event', 'amend_approval', '--by', 'maintainer', '--reason', 'Round number', '--confirm', res.json.confirm)
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.status.amendments[0].by, 'maintainer')
    assert.equal(run('evidence', '--kind', 'report', '--summary', 'x').status, 0)
    // The old text stays out of the state files.
    assert.doesNotMatch(fs.readFileSync(path.join(feature, 'state.json'), 'utf8'), /512/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('smoke mock run is offline and reports all scenarios', () => {
  for (const preset of ['claude', 'opencode-orca', 'codex']) {
    const res = runCli(['smoke', '--preset', preset, '--json'], { cwd: REPO_ROOT })
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.mock, true)
    assert.equal(res.json.preset, preset)
    assert.ok(res.json.scenarios.length >= 7)
    assert.ok(res.json.scenarios.every((scenario) => scenario.ok))
  }
})

test('install copies the skill and writes OpenCode agent files, using documented fallback models for other harnesses', () => {
  const dir = tempDir()
  try {
    const home = path.join(dir, 'home')
    fs.mkdirSync(home)
    const projectDir = path.join(dir, 'project')
    fs.mkdirSync(projectDir)
    const env = { HOME: home, SPEC_RELAY_CONFIG: path.join(home, 'config.json') }
    let res = runCli(['setup', '--preset', 'opencode-orca', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['install', '--harness', 'all', '--scope', 'project', '--json'], { cwd: projectDir, env })
    assert.equal(res.status, 0, res.stderr)
    assert.ok(fs.existsSync(path.join(projectDir, '.opencode/skills/spec-relay/SKILL.md')))
    assert.ok(fs.existsSync(path.join(projectDir, '.claude/skills/spec-relay/SKILL.md')))
    assert.ok(fs.existsSync(path.join(projectDir, '.agents/skills/spec-relay/SKILL.md')))
    for (const role of ['planner', 'reviewer', 'implementer', 'coordinator']) {
      assert.ok(fs.existsSync(path.join(projectDir, `.opencode/agents/spec-relay-${role}.md`)))
    }
    const plannerAgent = fs.readFileSync(path.join(projectDir, '.opencode/agents/spec-relay-planner.md'), 'utf8')
    assert.match(plannerAgent, /model: openrouter\/moonshotai\/kimi-k3\.1-pro#high/)
    const implementerAgent = fs.readFileSync(path.join(projectDir, '.opencode/agents/spec-relay-implementer.md'), 'utf8')
    assert.match(implementerAgent, /model: openrouter\/deepseek\/deepseek-v4\.1-flash-1214#high/)

    // A non-opencode preset still writes OpenCode agents, using the documented OpenCode fallback models.
    const otherDir = path.join(dir, 'other')
    fs.mkdirSync(otherDir)
    const otherEnv = { HOME: home, SPEC_RELAY_CONFIG: path.join(home, 'other-config.json') }
    res = runCli(['setup', '--preset', 'codex', '--json'], { cwd: otherDir, env: otherEnv })
    assert.equal(res.status, 0, res.stderr)
    res = runCli(['install', '--harness', 'opencode', '--scope', 'project', '--json'], { cwd: otherDir, env: otherEnv })
    assert.equal(res.status, 0, res.stderr)
    const fallbackPlanner = fs.readFileSync(path.join(otherDir, '.opencode/agents/spec-relay-planner.md'), 'utf8')
    assert.match(fallbackPlanner, /model: openrouter\/moonshotai\/kimi-k3\.1-pro#high/)
    assert.match(fallbackPlanner, /configured role harness is "codex"/)
    const fallbackImplementer = fs.readFileSync(path.join(otherDir, '.opencode/agents/spec-relay-implementer.md'), 'utf8')
    assert.match(fallbackImplementer, /model: openrouter\/deepseek\/deepseek-v4\.1-flash-1214#high/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('speckit-init --dry-run plans init and missing integrations without modifying the project', () => {
  const dir = tempDir()
  try {
    const res = runCli(['speckit-init', '--dir', dir, '--dry-run', '--json'], { cwd: dir })
    if (res.json && res.json.error && res.json.error.code === 'speckit_missing') {
      // specify is optional for repo-only test runs; verify.sh requires it.
      return
    }
    assert.equal(res.status, 0, res.stderr)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.dryRun, true)
    assert.match(res.json.commands[0].command, /specify init \. --here --force --non-interactive --integration claude/)
    assert.deepEqual(res.json.commands.slice(1).map((c) => c.command), [
      'specify integration install codex',
      'specify integration install opencode'
    ])
    assert.equal(fs.existsSync(path.join(dir, '.specify')), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
