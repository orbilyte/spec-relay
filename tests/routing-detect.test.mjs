import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { detectCommands, detectHarness, findExecutable, suggestPreset } from '../skills/spec-relay/scripts/lib/detect.mjs'
import { HARNESS_CAPABILITIES, harnessCapabilities, resolveHost } from '../skills/spec-relay/scripts/lib/host.mjs'
import { buildPresetConfig } from '../skills/spec-relay/scripts/lib/presets.mjs'
import { renderOpencodeAgent, routeRole, variantModel } from '../skills/spec-relay/scripts/lib/router.mjs'
import {
  askUser,
  formatNumberedQuestion,
  parseNumberedAnswer,
  questionAdapter
} from '../skills/spec-relay/scripts/lib/adapters.mjs'
import { RelayError } from '../skills/spec-relay/scripts/lib/errors.mjs'

const ALL_COMMANDS = {
  claude: '/bin/claude',
  codex: '/bin/codex',
  opencode: '/bin/opencode',
  orca: '/bin/orca',
  specify: '/bin/specify'
}

test('harness detection picks the strongest available signal', () => {
  const orca = detectHarness({ ORCA_TERMINAL_HANDLE: 'h', ORCA_APP_VERSION: '1.4.31', OPENCODE: '1' })
  assert.equal(orca.harness, 'orca')
  assert.equal(orca.agent, 'opencode')
  assert.equal(orca.confidence, 'high')
  assert.equal(suggestPreset(orca), 'opencode-orca')

  assert.equal(suggestPreset(detectHarness({ CLAUDECODE: '1' })), 'claude')
  assert.equal(detectHarness({ CLAUDECODE: '1', ORCA_SESSION_ID: 'x' }).harness, 'orca')
  assert.equal(detectHarness({ CLAUDECODE: '1', ORCA_SESSION_ID: 'x' }).agent, 'claude')
  assert.equal(suggestPreset(detectHarness({ CODEX_THREAD_ID: 'thread' })), 'codex')
  const weak = detectHarness({ CODEX_HOME: '/Users/example/.codex' })
  assert.equal(weak.harness, 'codex')
  assert.equal(weak.confidence, 'low')
  assert.equal(detectHarness({}).harness, 'unknown')
  assert.equal(suggestPreset(detectHarness({})), 'opencode-orca')
})

test('executable discovery walks PATH', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-relay-bin-'))
  try {
    const bin = path.join(dir, 'spec-relay-probe')
    fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n')
    fs.chmodSync(bin, 0o755)
    const env = { PATH: dir }
    assert.equal(findExecutable('spec-relay-probe', env), bin)
    assert.equal(findExecutable('missing-tool', env), null)
    const commands = detectCommands(env)
    assert.equal(commands.claude, null)
    assert.equal(Object.keys(commands).sort().join(','), 'claude,codex,opencode,orca,specify')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('host resolution: auto detection, installed-CLI fallback and safe unknown fallback', () => {
  const cfg = buildPresetConfig('claude')
  // Running inside Orca always resolves to the Orca host.
  let host = resolveHost(cfg, { env: { ORCA_SESSION_ID: 'x', OPENCODE: '1' }, commands: ALL_COMMANDS })
  assert.equal(host.host, 'orca')
  assert.equal(host.source, 'detected')
  assert.equal(host.configured, 'auto')
  assert.equal(host.capabilities.crossHarness, true)
  assert.deepEqual(host.capabilities.workerHarnesses, ['claude', 'codex', 'opencode'])

  // Outside Orca, the running agent harness is used.
  host = resolveHost(cfg, { env: { CLAUDECODE: '1' }, commands: ALL_COMMANDS })
  assert.equal(host.host, 'claude')
  assert.equal(host.source, 'detected')
  assert.equal(host.capabilities.crossHarness, false)

  // No harness markers: pick the first installed CLI.
  host = resolveHost(cfg, { env: {}, commands: { claude: null, codex: '/bin/codex', opencode: '/bin/opencode' } })
  assert.equal(host.host, 'codex')
  assert.equal(host.source, 'installed-fallback')
  assert.deepEqual(host.availableHarnesses, ['codex', 'opencode'])

  // Nothing detected and nothing installed: safe fallback with numbered questions and no subagents.
  host = resolveHost(cfg, { env: {}, commands: {} })
  assert.equal(host.host, 'unknown')
  assert.equal(host.source, 'safe-fallback')
  assert.equal(host.capabilities.subagents, false)
  assert.equal(host.capabilities.questions, 'numbered-text')
  assert.equal(host.capabilities.crossHarness, false)
})

test('host resolution: explicit config override wins and falls back safely when unavailable', () => {
  const cfg = buildPresetConfig('codex')
  // Explicit claude override while running Claude/Opencode: available CLI is enough.
  let host = resolveHost(
    { ...cfg, harness: 'claude' },
    { env: {}, commands: { claude: '/bin/claude' } }
  )
  assert.equal(host.configured, 'claude')
  assert.equal(host.host, 'claude')
  assert.equal(host.source, 'config')

  // Explicit Orca override works when the orca CLI is on PATH.
  host = resolveHost({ ...cfg, harness: 'orca' }, { env: {}, commands: { orca: '/bin/orca' } })
  assert.equal(host.host, 'orca')
  assert.equal(host.source, 'config')

  // Explicit harness unavailable -> warning and auto fallback, never silent.
  host = resolveHost(
    { ...cfg, harness: 'opencode' },
    { env: { CLAUDECODE: '1' }, commands: { claude: '/bin/claude', opencode: null } }
  )
  assert.equal(host.host, 'claude')
  assert.equal(host.source, 'detected')
  assert.equal(host.fallbackFrom, 'opencode')
  assert.equal(host.warnings.length, 1)
  assert.match(host.warnings[0], /Configured harness "opencode" is not available/)

  // opencode question tool disabled in env is reflected in capabilities.
  assert.equal(harnessCapabilities('opencode', {}).clickableQuestions, true)
  const noQuestion = harnessCapabilities('opencode', { OPENCODE_ENABLE_QUESTION_TOOL: 'false' })
  assert.equal(noQuestion.questions, 'numbered-text')
  assert.equal(noQuestion.clickableQuestions, false)
  assert.match(noQuestion.questionFallbackReason, /OPENCODE_ENABLE_QUESTION_TOOL=false/)
  assert.equal(HARNESS_CAPABILITIES.codex.clickableQuestions, false)
})

test('question adapters choose tools per harness with numbered-text fallback', () => {
  assert.equal(questionAdapter('claude', {}).mode, 'tool')
  assert.equal(questionAdapter('claude', {}).tool, 'AskUserQuestion')
  assert.equal(questionAdapter('opencode', {}).mode, 'tool')
  assert.equal(questionAdapter('opencode', {}).tool, 'question')
  const opencodeFallback = questionAdapter('opencode', { OPENCODE_ENABLE_QUESTION_TOOL: 'false' })
  assert.equal(opencodeFallback.mode, 'numbered-text')
  assert.equal(opencodeFallback.tool, null)
  assert.match(opencodeFallback.overrideReason, /OPENCODE_ENABLE_QUESTION_TOOL=false/)

  const orca = questionAdapter('orca', {})
  assert.equal(orca.mode, 'host')
  assert.match(orca.tool, /orca orchestration ask/)
  assert.match(orca.description, /--ask\/--option/)

  const codex = questionAdapter('codex', {})
  assert.equal(codex.mode, 'numbered-text')
  assert.equal(codex.tool, null)

  const unknown = questionAdapter('unknown', {})
  assert.equal(unknown.mode, 'numbered-text')
  assert.equal(unknown.tool, null)
})

test('numbered questions render and parse answers; tool and host handlers are used when available', async () => {
  const payload = {
    id: 'scope',
    header: 'Scope',
    question: 'Which scope?',
    options: [
      { label: 'Minimal', description: 'Core only' },
      { label: 'Full', description: 'Everything' }
    ]
  }
  const text = formatNumberedQuestion(payload)
  assert.match(text, /## Scope/)
  assert.match(text, /1\. Minimal - Core only/)
  assert.match(text, /2\. Full - Everything/)
  assert.match(text, /Reply with the number or the option label\./)
  assert.equal(parseNumberedAnswer('1', payload.options), 'Minimal')
  assert.equal(parseNumberedAnswer(' 2 ', payload.options), 'Full')
  assert.equal(parseNumberedAnswer('full', payload.options), 'Full')
  assert.equal(parseNumberedAnswer('maybe', payload.options), null)
  assert.equal(parseNumberedAnswer('', payload.options), null)

  const fallback = await askUser(questionAdapter('codex'), payload, { askText: async () => '2' })
  assert.equal(fallback.selected, 'Full')

  const toolPayload = await askUser(questionAdapter('claude'), payload, {
    askTool: async (p) => ({ answers: { scope: p.options[0].label } })
  })
  assert.equal(toolPayload.answers.scope, 'Minimal')

  const hostPayload = await askUser(questionAdapter('orca'), payload, {
    askHost: async (p) => ({ answers: { scope: p.options[1].label } })
  })
  assert.equal(hostPayload.answers.scope, 'Full')

  await assert.rejects(() => askUser(questionAdapter('codex'), payload, {}), (err) => err.code === 'question_unavailable')
})

test('role routing produces harness-appropriate launch hints and OpenCode agents', () => {
  const opencode = buildPresetConfig('opencode-orca')
  const orcaHost = resolveHost(opencode, { env: { ORCA_SESSION_ID: 'x' }, commands: ALL_COMMANDS })
  const planner = routeRole(opencode, 'planner', { hostInfo: orcaHost })
  assert.equal(planner.harness, 'opencode')
  assert.equal(planner.model, 'openrouter/moonshotai/kimi-k3.1-pro')
  assert.equal(planner.reasoning, 'high')
  assert.equal(planner.opencodeModel, 'openrouter/moonshotai/kimi-k3.1-pro#high')
  assert.match(planner.launch.cli, /opencode run --model openrouter\/moonshotai\/kimi-k3\.1-pro#high --agent spec-relay-planner/)
  assert.match(planner.launch.orcaWorkerStart, /--agent opencode --model openrouter\/moonshotai\/kimi-k3\.1-pro --effort high/)
  assert.equal(planner.execution.mode, 'orca-worker')
  assert.doesNotMatch(planner.notes.join(' '), /not accept --effort|not --effort/)
  assert.equal(variantModel('opencode', 'openrouter/foo/bar#low', 'high'), 'openrouter/foo/bar#low')

  const implementer = routeRole(opencode, 'implementer', { hostInfo: orcaHost })
  assert.equal(implementer.model, 'openrouter/deepseek/deepseek-v4.1-flash-1214')
  assert.equal(implementer.execution.mode, 'orca-worker')

  const qwen = buildPresetConfig('qwen4-local')
  const qwenRoute = routeRole(qwen, 'implementer', { hostInfo: orcaHost })
  assert.match(qwenRoute.execution.command, /--agent opencode --model orbilyte\/qwen4-local --effort low /)
  assert.deepEqual(qwenRoute.supportedReasoning, ['low', 'high', 'xhigh'])
  qwen.roles.implementer.model = 'orbilyte/qwen4-local#high'
  const variantRoute = routeRole(qwen, 'implementer', { hostInfo: orcaHost })
  assert.match(variantRoute.execution.command, /--model orbilyte\/qwen4-local --effort high /)
  assert.equal(variantRoute.effective.reasoning, 'high')

  const claude = routeRole(buildPresetConfig('claude'), 'reviewer', { hostInfo: orcaHost })
  assert.match(claude.launch.cli, /^claude --model claude-opus-5-5 --effort high -p/)
  assert.match(claude.launch.orcaWorkerStart, /--agent claude --model claude-opus-5-5 --effort high/)
  assert.equal(claude.execution.mode, 'orca-worker')

  const codex = routeRole(buildPresetConfig('codex'), 'planner', { hostInfo: orcaHost })
  assert.match(codex.launch.cli, /^codex exec -m gpt-6\.3-astra -c model_reasoning_effort="high"/)
  assert.match(codex.launch.orcaWorkerStart, /--agent codex --model gpt-6\.3-astra --effort high/)
  assert.equal(routeRole(buildPresetConfig('codex'), 'implementer', { hostInfo: orcaHost }).model, 'gpt-6.2-sol')

  assert.throws(() => routeRole(opencode, 'nobody', { hostInfo: orcaHost }), (err) => err instanceof RelayError && err.code === 'unknown_role')

  const reviewerAgent = renderOpencodeAgent('reviewer', opencode)
  assert.match(reviewerAgent, /^---\ndescription: /)
  assert.match(reviewerAgent, /mode: subagent/)
  assert.match(reviewerAgent, /model: openrouter\/moonshotai\/kimi-k3\.1-pro#high/)
  assert.match(reviewerAgent, /action: "\*"[\s\S]*effect: deny/)
  assert.doesNotMatch(reviewerAgent, /action: (edit|shell)/)
  assert.match(reviewerAgent, /re-run the relevant checks/)
  const implementerAgent = renderOpencodeAgent('implementer', opencode)
  assert.match(implementerAgent, /model: openrouter\/deepseek\/deepseek-v4\.1-flash-1214#high/)
  assert.match(implementerAgent, /every report line needs evidence/)
  assert.doesNotMatch(implementerAgent, /effect: deny/)
})

test('outside Orca only same-host execution is advertised; other harness roles fall back to the host preset', () => {
  const claudeCfg = buildPresetConfig('claude')
  // Claude host + Claude roles -> Claude subagent/CLI.
  const claudeHost = resolveHost(claudeCfg, { env: {}, commands: { claude: '/bin/claude' } })
  const claudeRole = routeRole(claudeCfg, 'planner', { hostInfo: claudeHost })
  assert.equal(claudeRole.execution.mode, 'claude-subagent')
  assert.equal(claudeRole.effective.model, 'claude-opus-5-5')
  assert.equal(claudeRole.execution.targetHarness, 'claude')

  // Codex host + Codex roles -> fresh codex process.
  const codexCfg = buildPresetConfig('codex')
  const codexHost = resolveHost(codexCfg, { env: {}, commands: { codex: '/bin/codex' } })
  assert.equal(routeRole(codexCfg, 'planner', { hostInfo: codexHost }).execution.mode, 'codex-process')

  // OpenCode host + OpenCode roles -> OpenCode subagent file.
  const opencodeCfg = buildPresetConfig('opencode-orca')
  const opencodeHost = resolveHost(opencodeCfg, { env: {}, commands: { opencode: '/bin/opencode' } })
  const ocRole = routeRole(opencodeCfg, 'planner', { hostInfo: opencodeHost })
  assert.equal(ocRole.execution.mode, 'opencode-subagent')
  assert.equal(ocRole.execution.targetHarness, 'opencode')

  // Claude host with an OpenCode preset: no cross-harness launch; fall back to Claude models.
  const fallback = routeRole(opencodeCfg, 'planner', { hostInfo: claudeHost })
  assert.equal(fallback.harness, 'opencode')
  assert.equal(fallback.model, 'openrouter/moonshotai/kimi-k3.1-pro')
  assert.equal(fallback.execution.mode, 'host-fallback')
  assert.equal(fallback.execution.targetHarness, 'claude')
  assert.equal(fallback.execution.model, 'claude-opus-5-5')
  assert.equal(fallback.execution.requested.harness, 'opencode')
  assert.match(fallback.execution.command, /^claude --model claude-opus-5-5/)
  assert.match(fallback.execution.notes.join(' '), /cannot launch other harnesses outside Orca/)

  // Unknown host: current session only, no fabricated subagent/CLI command.
  const unknownHost = resolveHost(opencodeCfg, { env: {}, commands: {} })
  const manual = routeRole(opencodeCfg, 'planner', { hostInfo: unknownHost })
  assert.equal(manual.execution.mode, 'current-session')
  assert.equal(manual.execution.command, null)
  assert.equal(manual.execution.targetHarness, null)
  assert.match(manual.execution.notes.join(' '), /no subagent or worker launch/)

  // OpenCode agents generated from a Claude preset use the documented OpenCode fallback models.
  const claudePresetAgent = renderOpencodeAgent('planner', claudeCfg)
  assert.match(claudePresetAgent, /model: openrouter\/moonshotai\/kimi-k3\.1-pro#high/)
  assert.match(claudePresetAgent, /configured role harness is "claude"/)
  const claudePresetImplementer = renderOpencodeAgent('implementer', claudeCfg)
  assert.match(claudePresetImplementer, /model: openrouter\/deepseek\/deepseek-v4\.1-flash-1214#high/)
})
