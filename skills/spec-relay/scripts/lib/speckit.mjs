import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RelayError } from './errors.mjs'
import { loadConfig } from './config.mjs'
import { ROLE_NAMES } from './presets.mjs'
import { renderOpencodeAgent } from './router.mjs'

export const DEFAULT_HARNESSES = ['claude', 'codex', 'opencode']

function run(command, args, { cwd, env = process.env } = {}) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' })
  return {
    command: [command, ...args].join(' '),
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? result.error.message : null
  }
}

function readInstalledIntegrations(dir) {
  const file = path.join(dir, '.specify', 'integration.json')
  if (!fs.existsSync(file)) return []
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(doc.installed_integrations) ? doc.installed_integrations : []
  } catch {
    return []
  }
}

/**
 * Installs Spec Kit into a project with claude, codex and opencode integrations.
 * Idempotent: an existing .specify/ is kept and only missing integrations are added.
 */
export function speckitInit({
  dir = process.cwd(),
  harnesses = DEFAULT_HARNESSES,
  env = process.env,
  dryRun = false,
  specifyBin = 'specify'
} = {}) {
  const projectDir = path.resolve(dir)
  const versionProbe = run(specifyBin, ['--version'], { cwd: projectDir, env })
  if (versionProbe.error || versionProbe.status !== 0) {
    throw new RelayError(
      'speckit_missing',
      'Spec Kit CLI (specify) is not installed. Install it with: uv tool install specify-cli --from git+https://github.com/github/spec-kit.git@v1.5.0',
      { error: versionProbe.error, stderr: versionProbe.stderr }
    )
  }
  const version = versionProbe.stdout.trim()
  const commands = []
  const hasSpecify = fs.existsSync(path.join(projectDir, '.specify'))
  if (!hasSpecify) {
    commands.push([
      'init',
      ['init', '.', '--here', '--force', '--non-interactive', '--integration', 'claude', '--script', 'sh']
    ])
  }
  const installed = readInstalledIntegrations(projectDir)
  for (const harness of harnesses) {
    if (hasSpecify && installed.includes(harness)) continue
    if (commands.some(([, args]) => args.includes('--integration') && args.includes(harness))) continue
    commands.push(['install', ['integration', 'install', String(harness)]])
  }

  const results = []
  if (dryRun) {
    for (const [kind, args] of commands) {
      results.push({ kind, command: [specifyBin, ...args].join(' '), dryRun: true })
    }
    return { ok: true, version, projectDir, dryRun: true, commands: results, installed }
  }

  for (const [kind, args] of commands) {
    const res = run(specifyBin, args, { cwd: projectDir, env })
    results.push({ kind, command: [specifyBin, ...args].join(' '), status: res.status, stdout: res.stdout.trim(), stderr: res.stderr.trim() })
    if (res.error || res.status !== 0) {
      throw new RelayError('speckit_failed', `specify ${args.join(' ')} failed: ${res.error || res.stderr || res.stdout}`, { command: [specifyBin, ...args].join(' '), status: res.status })
    }
  }
  return { ok: true, version, projectDir, results, installed: readInstalledIntegrations(projectDir) }
}

const SKILL_DESTINATIONS = {
  project: {
    claude: '.claude/skills/spec-relay',
    codex: '.agents/skills/spec-relay',
    opencode: '.opencode/skills/spec-relay'
  },
  user: {
    claude: '.claude/skills/spec-relay',
    codex: '.agents/skills/spec-relay',
    opencode: '.config/opencode/skills/spec-relay'
  }
}

const OPENCODE_AGENT_DIRS = {
  project: '.opencode/agents',
  user: '.config/opencode/agents'
}

export function parseHarnesses(value) {
  if (!value || value === 'all') return [...DEFAULT_HARNESSES]
  const list = String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  for (const harness of list) {
    if (!DEFAULT_HARNESSES.includes(harness)) {
      throw new RelayError('unknown_harness', `Unknown harness "${harness}". Allowed: ${DEFAULT_HARNESSES.join(', ')} or all`)
    }
  }
  return list
}

/**
 * Copies the skill package into harness skill folders and writes OpenCode subagent files.
 */
export function installSkill({
  repoRoot,
  harnesses = DEFAULT_HARNESSES,
  scope = 'project',
  dir = process.cwd(),
  home = os.homedir(),
  env = process.env,
  withAgents = true
} = {}) {
  const source = path.join(repoRoot, 'skills', 'spec-relay')
  if (!fs.existsSync(path.join(source, 'SKILL.md'))) {
    throw new RelayError('skill_missing', `Skill source not found at ${source}`)
  }
  const base = scope === 'user' ? home : path.resolve(dir)
  const map = SKILL_DESTINATIONS[scope]
  if (!map) throw new RelayError('invalid_scope', `Unknown scope "${scope}". Use project or user.`)

  const installed = []
  for (const harness of harnesses) {
    const dest = path.join(base, map[harness])
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.cpSync(source, dest, { recursive: true })
    installed.push({ harness, path: dest })
  }

  const agents = []
  if (withAgents && harnesses.includes('opencode')) {
    let config
    try {
      config = loadConfig({ env, home, projectDir: scope === 'project' ? dir : null, defaultPreset: 'opencode-orca' }).config
    } catch {
      config = loadConfig({ env: {}, home, projectDir: null, defaultPreset: 'opencode-orca' }).config
    }
    const agentDir = path.join(base, OPENCODE_AGENT_DIRS[scope])
    fs.mkdirSync(agentDir, { recursive: true })
    for (const role of ROLE_NAMES) {
      // All four roles get an OpenCode agent: roles configured for another
      // harness use the documented OpenCode/OpenRouter host preset fallback.
      const file = path.join(agentDir, `spec-relay-${role}.md`)
      fs.writeFileSync(file, renderOpencodeAgent(role, config), 'utf8')
      agents.push(file)
    }
  }
  return { ok: true, scope, base, installed, agents }
}
