import assert from 'node:assert/strict'
import { buildPresetConfig, PRESET_NAMES, ROLE_NAMES } from './presets.mjs'
import { routeRole } from './router.mjs'
import { resolveHost } from './host.mjs'
import { createState, evaluateDefinitionOfDone, openBlockerCount, renderBlockersMarkdown, transition } from './state.mjs'
import { askUser, formatNumberedQuestion, parseNumberedAnswer, questionAdapter } from './adapters.mjs'

const NOW = '2026-12-16T00:00:00.000Z'
const TASKS_DONE = '- [x] T001 Build the thing\n- [x] T002 Test the thing\n'
const TASKS_OPEN = '- [x] T001 Build the thing\n- [ ] T002 Test the thing\n'

const DOCS = { 'spec.md': '# Spec\n', 'plan.md': '# Plan\n', 'tasks.md': TASKS_DONE }
const DOCS_OPEN = { ...DOCS, 'tasks.md': TASKS_OPEN }

function apply(state, event, payload, documents = DOCS) {
  return transition(state, { type: event, ...(payload ? { payload } : {}) }, { now: NOW, documents })
}

function expectError(fn, code) {
  let caught = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  assert.ok(caught, `expected error ${code}`)
  assert.equal(caught.code, code)
}

function addPassingTest(state, label = 'unit tests') {
  return apply(state, 'add_evidence', {
    kind: 'test',
    summary: label,
    command: 'node --test tests/*.test.mjs',
    result: 'all tests passed',
    status: 'pass'
  }).state
}

function addPlanCheck(state) {
  return apply(state, 'add_evidence', { kind: 'review', check: 'plan', status: 'pass', summary: 'no findings' }).state
}

function addReport(state) {
  return apply(state, 'add_evidence', {
    kind: 'report',
    summary: 'Final report: built and verified; verdict PASS; assumptions and open points listed.'
  }).state
}

function addPullRequest(state) {
  return apply(state, 'add_evidence', { kind: 'pull-request', summary: 'opened', url: 'https://github.com/acme/shop/pull/7' }).state
}

function readyToImplement(feature) {
  let state = createState(feature, { now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'plan_ready').state
  state = addPlanCheck(state)
  state = apply(state, 'approve_spec', { by: 'mock-user' }).state
  state = apply(state, 'start_implementation').state
  return state
}

/**
 * Dry run of the whole workflow with a mock adapter. No model is called and no
 * files are written.
 */
export async function runSmoke({ preset = 'opencode-orca' } = {}) {
  const config = buildPresetConfig(preset)
  const orcaHost = resolveHost(config, {
    env: { ORCA_TERMINAL_HANDLE: 'mock', OPENCODE: '1' },
    commands: { claude: '/bin/claude', codex: '/bin/codex', opencode: '/bin/opencode', orca: '/bin/orca', specify: '/bin/specify' }
  })
  const routes = Object.fromEntries(ROLE_NAMES.map((role) => [role, routeRole(config, role, { hostInfo: orcaHost })]))
  const scenarios = []

  // 1. Happy path: question fallback, technical assumption, product blocker gate + resolution, evidence, review, DoD finish.
  {
    const adapter = questionAdapter('opencode', { OPENCODE_ENABLE_QUESTION_TOOL: 'false' })
    assert.equal(adapter.mode, 'numbered-text')
    const question = {
      id: 'scope',
      header: 'Scope',
      question: 'Which scope should the spec cover?',
      options: [
        { label: 'Minimal', description: 'Only the core flow' },
        { label: 'Full', description: 'Core and extras' }
      ]
    }
    const rendered = formatNumberedQuestion(question)
    assert.match(rendered, /1\. Minimal/)
    assert.equal(parseNumberedAnswer('1', question.options), 'Minimal')
    assert.equal(parseNumberedAnswer('full', question.options), 'Full')
    assert.equal(parseNumberedAnswer('unknown', question.options), null)
    const asked = await askUser(adapter, question, { askText: async (text) => (text.includes('1. Minimal') ? '1' : '') })
    assert.equal(asked.selected, 'Minimal')

    let state = createState('001-demo', { now: NOW })
    state = apply(state, 'block', { kind: 'technical', reason: 'Use Node built-in test runner' }).state
    assert.equal(state.phase, 'intake')
    assert.equal(state.assumptions.length, 1)
    state = apply(state, 'spec_draft').state
    const blocked = apply(state, 'block', { kind: 'product', reason: 'Should export be PDF or CSV?' })
    assert.equal(blocked.state.phase, 'blocked')
    expectError(() => apply(blocked.state, 'approve_spec'), 'blocked')
    const resolved = apply(blocked.state, 'resolve_blocker', {
      decision: 'CSV only',
      rationale: 'User confirmed CSV is the only required format for v1'
    })
    assert.equal(resolved.state.phase, 'spec_draft')
    assert.equal(openBlockerCount(resolved.state), 0)
    assert.match(renderBlockersMarkdown(resolved.state), /CSV only/)
    state = apply(resolved.state, 'plan_ready').state
    expectError(() => apply(state, 'submit_review'), 'invalid_transition')
    expectError(() => apply(state, 'approve_spec'), 'check_required')
    state = addPlanCheck(state)
    expectError(() => apply(state, 'start_implementation'), 'approval_required')
    state = apply(state, 'approve_spec', { by: 'mock-user' }).state
    state = apply(state, 'start_implementation').state
    expectError(() => apply(state, 'submit_review'), 'evidence_required')
    state = addPassingTest(state, 'happy path tests')
    state = apply(state, 'submit_review').state
    const reviewed = apply(state, 'review_result', { verdict: 'pass', note: 'acceptance criteria verified' })
    state = reviewed.state
    assert.equal(state.phase, 'validated')
    assert.equal(reviewed.result.action, 'validated')
    state = addReport(state)
    expectError(() => apply(state, 'finish'), 'dod_incomplete')
    state = addPullRequest(state)
    const finished = apply(state, 'finish')
    state = finished.state
    assert.equal(state.phase, 'done')
    assert.equal(finished.result.action, 'done')
    assert.equal(finished.result.dod.ok, true)
    assert.equal(state.reviewRounds, 1)
    assert.equal(routes.planner.model, config.roles.planner.model)
    assert.equal(routes.implementer.model, config.roles.implementer.model)
    assert.equal(routes.planner.execution.mode, 'orca-worker')
    assert.notEqual(config.roles.planner.model, config.roles.implementer.model)
    scenarios.push({
      name: 'happy_path',
      ok: true,
      summary: 'questions -> technical assumption -> blocker with decision -> plan check -> one approval -> evidence -> review pass -> pull request -> DoD finish'
    })
  }

  // 2. Review needs fix once, cheap implementer fixes, second review passes.
  {
    let state = readyToImplement('002-demo')
    state = addPassingTest(state, 'first implementation tests')
    state = apply(state, 'submit_review').state
    let step = apply(state, 'review_result', { verdict: 'needs_fix', note: 'tests/a.test.mjs:14 missing edge case' })
    assert.equal(step.result.action, 'fix')
    assert.equal(step.state.phase, 'implementing')
    state = addPassingTest(step.state, 'fix tests')
    state = apply(state, 'submit_review').state
    step = apply(state, 'review_result', { verdict: 'pass' })
    assert.equal(step.state.phase, 'validated')
    state = addPullRequest(addReport(step.state))
    step = apply(state, 'finish')
    assert.equal(step.state.phase, 'done')
    assert.equal(step.state.reviewRounds, 2)
    scenarios.push({ name: 'needs_fix_then_pass', ok: true, summary: 'one fix round with evidence, second review passes, DoD finish' })
  }

  // 3. Two needs-fix rounds escalate to the user instead of looping.
  {
    let state = readyToImplement('003-demo')
    state = addPassingTest(state)
    state = apply(state, 'submit_review').state
    state = apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:10 bug' }).state
    state = apply(state, 'submit_review').state
    const step = apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:10 still wrong' })
    assert.equal(step.result.action, 'escalated')
    assert.equal(step.state.phase, 'escalated')
    assert.equal(step.state.reviewRounds, 2)
    expectError(() => apply(step.state, 'submit_review'), 'invalid_transition')
    expectError(() => apply(step.state, 'resolve_blocker'), 'invalid_payload')
    state = apply(step.state, 'resolve_blocker', { decision: 'Fix it like this', rationale: 'User decided' }).state
    assert.equal(state.phase, 'implementing')
    assert.equal(state.reviewRounds, 0)
    state = apply(state, 'submit_review').state
    assert.equal(apply(state, 'review_result', { verdict: 'pass' }).state.phase, 'validated')
    scenarios.push({ name: 'max_rounds_escalates', ok: true, summary: 'two needs-fix rounds escalate; the decision of the user leads back to the build' })
  }

  // 4. Approval gate, blocker gate (decision + rationale) and resume.
  {
    let state = createState('004-demo', { now: NOW })
    expectError(() => apply(state, 'start_implementation'), 'approval_required')
    state = apply(state, 'spec_draft').state
    expectError(() => apply(state, 'start_implementation'), 'approval_required')
    state = apply(state, 'plan_ready').state
    state = apply(addPlanCheck(state), 'approve_spec').state
    state = apply(state, 'block', { kind: 'access', reason: 'API key for staging missing' }).state
    assert.equal(state.phase, 'blocked')
    assert.equal(openBlockerCount(state), 1)
    expectError(() => apply(state, 'start_implementation'), 'blocked')
    expectError(() => apply(state, 'resolve_blocker', { decision: 'Use staging' }), 'invalid_payload')
    const resolved = apply(state, 'resolve_blocker', {
      decision: 'Staging key provided by ops',
      rationale: 'Key stored in CI secret store; verified access'
    })
    assert.equal(resolved.state.phase, 'planned')
    assert.equal(resolved.result.resumed, true)
    state = resolved.state
    const changed = { ...DOCS, 'plan.md': '# Other plan\n' }
    expectError(() => apply(state, 'start_implementation', {}, changed), 'approval_required')
    state = apply(state, 'start_implementation').state
    assert.equal(state.phase, 'implementing')
    expectError(() => apply(addPassingTest(state), 'submit_review', {}, changed), 'approval_required')
    // Ticked tasks are progress, so both task lists match the same approval.
    apply(addPassingTest(state), 'submit_review', {}, DOCS_OPEN)
    state = apply(state, 'request_changes', { note: 'other plan' }, changed).state
    state = apply(state, 'plan_ready', {}, changed).state
    expectError(() => apply(state, 'approve_spec', {}, changed), 'check_required')
    expectError(() => apply(state, 'start_implementation', {}, changed), 'approval_required')
    scenarios.push({
      name: 'approval_and_blocker_gates',
      ok: true,
      summary: 'approval holds for the approved files only, a change needs check and approval again; blocker needs decision and rationale before resume'
    })
  }

  // 5. Evidence and DoD gates: no claims without evidence, finish only when DoD is complete.
  {
    let state = readyToImplement('005-demo')
    expectError(() => apply(state, 'submit_review'), 'evidence_required')
    expectError(() => apply(state, 'add_evidence', { kind: 'test', summary: 'tests', status: 'pass' }), 'invalid_payload')
    state = apply(state, 'add_evidence', { kind: 'file', summary: 'src/app.ts implements spec', files: ['src/app.ts'] }).state
    state = apply(state, 'submit_review').state
    expectError(() => apply(state, 'review_result', { verdict: 'needs_fix' }), 'invalid_payload')
    expectError(() => apply(state, 'review_result', { verdict: 'pass' }), 'evidence_required')
    state = addPassingTest(state)
    state = apply(state, 'review_result', { verdict: 'pass' }).state
    assert.equal(state.phase, 'validated')
    expectError(() => apply(state, 'finish'), 'dod_incomplete')
    state = addPullRequest(addReport(state))
    expectError(() => apply(state, 'finish', {}, DOCS_OPEN), 'dod_incomplete')
    const dodBefore = evaluateDefinitionOfDone(state, { documents: DOCS_OPEN })
    assert.equal(dodBefore.ok, false)
    assert.equal(dodBefore.checks.find((check) => check.id === 'tasks_complete').ok, false)
    const finished = apply(state, 'finish')
    assert.equal(finished.state.phase, 'done')
    scenarios.push({
      name: 'evidence_and_dod_gates',
      ok: true,
      summary: 'evidence required for review, pass needs verification evidence, finish requires full DoD incl. pull request'
    })
  }

  // 6. Persistence: JSON round-trip mid-workflow resumes with evidence, blockers and phase intact.
  {
    let state = readyToImplement('006-demo')
    state = addPassingTest(state, 'before restart')
    const persisted = JSON.stringify(state)
    state = JSON.parse(persisted)
    assert.equal(state.phase, 'implementing')
    assert.equal(state.evidence.length, 2)
    state = apply(state, 'submit_review').state
    state = apply(state, 'review_result', { verdict: 'pass' }).state
    state = addPullRequest(addReport(state))
    state = apply(state, 'finish').state
    assert.equal(state.phase, 'done')
    scenarios.push({ name: 'resume_after_restart', ok: true, summary: 'state.json round-trip keeps phase, evidence and progress across a restart' })
  }

  // 7. Every preset routes strong roles to the strong model and cheap roles to the cheap model.
  for (const name of PRESET_NAMES) {
    const cfg = buildPresetConfig(name)
    assert.equal(cfg.roles.planner.model, cfg.roles.reviewer.model)
    assert.notEqual(cfg.roles.planner.model, cfg.roles.coordinator.model)
    assert.notEqual(cfg.roles.planner.model, cfg.roles.implementer.model)
    const orca = resolveHost(cfg, { env: { ORCA_SESSION_ID: 'x' } })
    assert.equal(orca.host, 'orca')
    assert.equal(routeRole(cfg, 'planner', { hostInfo: orca }).launch.cli.includes(cfg.roles.planner.model), true)
    assert.equal(routeRole(cfg, 'implementer', { hostInfo: orca }).execution.mode, 'orca-worker')
  }
  scenarios.push({
    name: 'preset_routing',
    ok: true,
    summary: `${PRESET_NAMES.length} presets route planner/reviewer and implementer/coordinator to distinct models`
  })

  return {
    ok: true,
    mock: true,
    preset,
    scenarios,
    route: {
      host: { host: routes.planner.host.host, source: routes.planner.host.source },
      planner: {
        harness: routes.planner.harness,
        model: routes.planner.model,
        reasoning: routes.planner.reasoning,
        mode: routes.planner.execution.mode
      },
      implementer: {
        harness: routes.implementer.harness,
        model: routes.implementer.model,
        reasoning: routes.implementer.reasoning,
        mode: routes.implementer.execution.mode
      }
    }
  }
}
