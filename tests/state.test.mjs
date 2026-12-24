import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  blockersPath,
  createState,
  describeState,
  evaluateDefinitionOfDone,
  hasReportEvidence,
  hasVerificationEvidence,
  loadState,
  openBlockerCount,
  parseTasks,
  renderBlockersMarkdown,
  saveState,
  statePath,
  stateStatus,
  transition
} from '../skills/spec-relay/scripts/lib/state.mjs'
import { RelayError } from '../skills/spec-relay/scripts/lib/errors.mjs'

const NOW = '2026-12-16T00:00:00.000Z'
const TASKS_DONE = '- [x] T001 Build\n- [x] T002 Test\n'
const TASKS_OPEN = '- [x] T001 Build\n- [ ] T002 Test\n'

function apply(state, type, payload) {
  return transition(state, { type, ...(payload ? { payload } : {}) }, { now: NOW })
}

function expectCode(fn, code) {
  assert.throws(fn, (err) => err instanceof RelayError && err.code === code)
}

function addTest(state, overrides = {}) {
  return apply(state, 'add_evidence', {
    kind: 'test',
    summary: 'unit tests',
    command: 'node --test tests/*.test.mjs',
    result: '32 passed',
    status: 'pass',
    ...overrides
  }).state
}

function addReport(state) {
  return apply(state, 'add_evidence', { kind: 'report', summary: 'Final report: result, evidence, assumptions, open points, review PASS' }).state
}

function addCheck(state, check, status = 'pass', summary = 'no findings') {
  return apply(state, 'add_evidence', { kind: 'review', check, status, summary }).state
}

function toImplementing(feature = '001-demo') {
  let state = createState(feature, { now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'approve_spec', { by: 'user' }).state
  state = apply(state, 'plan_ready').state
  state = addCheck(state, 'plan')
  return apply(state, 'start_implementation').state
}

test('happy path requires explicit approval, evidence, independent review and DoD finish', () => {
  let state = createState('001-demo', { now: NOW })
  assert.equal(state.phase, 'intake')
  assert.equal(openBlockerCount(state), 0)

  expectCode(() => apply(state, 'start_implementation'), 'approval_required')
  expectCode(() => apply(state, 'plan_ready'), 'invalid_transition')

  state = apply(state, 'spec_draft').state
  expectCode(() => apply(state, 'start_implementation'), 'approval_required')

  const approved = apply(state, 'approve_spec', { by: 'user' })
  state = approved.state
  assert.equal(state.phase, 'spec_approved')
  assert.equal(state.approvedBy, 'user')
  assert.equal(state.approvedAt, NOW)

  state = apply(state, 'plan_ready').state
  state = addCheck(state, 'plan')
  state = apply(state, 'start_implementation').state
  expectCode(() => apply(state, 'submit_review'), 'evidence_required')

  state = addTest(state)
  state = apply(state, 'submit_review').state
  const reviewed = apply(state, 'review_result', { verdict: 'pass', note: 'acceptance criteria verified' })
  state = reviewed.state
  assert.equal(state.phase, 'validated')
  assert.equal(reviewed.result.action, 'validated')
  assert.equal(state.reviewRounds, 1)
  assert.equal(state.reviews.length, 1)

  // validated is not done: finish requires the complete Definition of Done.
  expectCode(() => apply(state, 'finish', { tasksMarkdown: TASKS_DONE }), 'dod_incomplete')
  state = addReport(state)
  const dod = evaluateDefinitionOfDone(state, { tasksMarkdown: TASKS_DONE })
  assert.equal(dod.ok, true)
  assert.equal(dod.checks.length, 5)
  const finished = apply(state, 'finish', { tasksMarkdown: TASKS_DONE })
  state = finished.state
  assert.equal(state.phase, 'done')
  assert.equal(finished.result.action, 'done')
  expectCode(() => apply(state, 'submit_review'), 'invalid_transition')
})

test('spec change requests keep the draft in review and can repeat', () => {
  let state = createState('001-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'request_changes', { note: 'tighten acceptance criteria' }).state
  assert.equal(state.phase, 'spec_draft')
  assert.equal(state.specRevisions, 1)
  state = apply(state, 'request_changes', { note: 'add edge cases' }).state
  assert.equal(state.specRevisions, 2)
  state = apply(state, 'approve_spec').state
  assert.equal(state.phase, 'spec_approved')
})

test('needs-fix review requires findings and loops back; second needs-fix escalates', () => {
  let state = toImplementing('002-demo')
  state = addTest(state)
  state = apply(state, 'submit_review').state

  expectCode(() => apply(state, 'review_result', { verdict: 'needs_fix' }), 'invalid_payload')
  let step = apply(state, 'review_result', { verdict: 'needs_fix', note: 'tests/a.test.mjs:12 missing edge case' })
  assert.equal(step.result.action, 'fix')
  assert.equal(step.state.phase, 'implementing')
  assert.equal(step.state.reviewRounds, 1)
  assert.equal(step.state.reviews[0].verdict, 'needs_fix')

  state = apply(step.state, 'submit_review').state
  step = apply(state, 'review_result', { verdict: 'needs_fix', note: 'tests/a.test.mjs:12 still failing' })
  assert.equal(step.result.action, 'escalated')
  assert.equal(step.state.phase, 'escalated')
  assert.equal(step.state.reviewRounds, 2)
  expectCode(() => apply(step.state, 'submit_review'), 'invalid_transition')
})

test('first needs-fix then pass finishes in two review rounds', () => {
  let state = toImplementing('002-demo')
  state = addTest(state)
  state = apply(state, 'submit_review').state
  state = apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:4 fix' }).state
  state = addTest(state, { summary: 'fix tests' })
  state = apply(state, 'submit_review').state
  const passed = apply(state, 'review_result', { verdict: 'pass' })
  assert.equal(passed.state.phase, 'validated')
  assert.equal(passed.state.reviewRounds, 2)
})

test('review verdict is validated, max rounds configurable, pass needs verification evidence', () => {
  let state = createState('002-demo', { maxReviewRounds: 1, now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'approve_spec').state
  state = apply(state, 'plan_ready').state
  state = addCheck(state, 'plan')
  state = apply(state, 'start_implementation').state
  expectCode(() => apply(state, 'submit_review'), 'evidence_required')
  // File/diff evidence allows submitting, but a pass still needs executed verification evidence.
  state = apply(state, 'add_evidence', { kind: 'file', summary: 'src/app.ts implements feature', files: ['src/app.ts'] }).state
  state = apply(state, 'submit_review').state
  expectCode(() => apply(state, 'review_result', { verdict: 'pass' }), 'evidence_required')
  // A failed test does not satisfy verification evidence until a passing/deviation result exists.
  state = addTest(state, { status: 'fail', result: '1 failed' })
  assert.equal(hasVerificationEvidence(state), false)
  expectCode(() => apply(state, 'review_result', { verdict: 'pass' }), 'evidence_required')
  state = addTest(state, { status: 'deviation', result: 'flaky UI test skipped and documented' })
  assert.equal(hasVerificationEvidence(state), true)
  expectCode(() => apply(state, 'review_result', { verdict: 'maybe' }), 'invalid_payload')
  const step = apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/app.ts:8 missing case' })
  assert.equal(step.state.phase, 'escalated')
  assert.equal(step.state.reviewRounds, 1)
})

test('evidence validation: test/command need command, result and status; file/diff need files; summary required', () => {
  let state = createState('003-demo', { now: NOW })
  expectCode(() => apply(state, 'add_evidence', { kind: 'bogus', summary: 'x' }), 'invalid_payload')
  expectCode(() => apply(state, 'add_evidence', { kind: 'file', files: ['a'], summary: '' }), 'invalid_payload')
  expectCode(() => apply(state, 'add_evidence', { kind: 'test', summary: 'x', status: 'pass' }), 'invalid_payload')
  expectCode(() => apply(state, 'add_evidence', { kind: 'test', summary: 'x', command: 'npm test', result: 'ok', status: 'great' }), 'invalid_payload')
  expectCode(() => apply(state, 'add_evidence', { kind: 'file', summary: 'x', files: [] }), 'invalid_payload')
  expectCode(() => apply(state, 'add_evidence', { kind: 'diff', summary: 'x' }), 'invalid_payload')
  const file = apply(state, 'add_evidence', { kind: 'file', summary: 'changed', files: 'src/a.ts, src/b.ts' })
  assert.deepEqual(file.result.evidence.files, ['src/a.ts', 'src/b.ts'])
  assert.equal(file.result.evidence.id, 'E1')
  const cmd = apply(file.state, 'add_evidence', { kind: 'command', summary: 'lint', command: 'npm run lint', result: 'clean', status: 'pass' })
  assert.equal(cmd.result.evidence.id, 'E2')
  assert.equal(cmd.state.evidence.length, 2)
})

test('blockers: product/access/dependency pause, need decision and rationale, mirror in blockers.md; technical defaults become assumptions', () => {
  let state = createState('004-demo', { now: NOW })
  const technical = apply(state, 'block', { kind: 'technical', reason: 'Use Node test runner' })
  assert.equal(technical.state.phase, 'intake')
  assert.equal(technical.result.blocked, false)
  assert.equal(technical.state.assumptions.length, 1)
  assert.equal(technical.state.assumptions[0].kind, 'technical-default')
  state = technical.state

  state = apply(state, 'spec_draft').state
  const blocked = apply(state, 'block', { kind: 'product', reason: 'Should export be PDF or CSV?' })
  state = blocked.state
  assert.equal(state.phase, 'blocked')
  assert.equal(state.previousPhase, 'spec_draft')
  assert.equal(openBlockerCount(state), 1)
  assert.equal(blocked.result.blocker.id, 'B1')
  expectCode(() => apply(state, 'approve_spec'), 'blocked')

  expectCode(() => apply(state, 'resolve_blocker', { decision: 'CSV' }), 'invalid_payload')
  expectCode(() => apply(state, 'resolve_blocker', { rationale: 'Only format needed' }), 'invalid_payload')
  expectCode(() => apply(state, 'resolve_blocker', { decision: 'CSV', rationale: '' }), 'invalid_payload')

  const resolved = apply(state, 'resolve_blocker', {
    decision: 'CSV only',
    rationale: 'User confirmed CSV is the only required format for v1'
  })
  state = resolved.state
  assert.equal(state.phase, 'spec_draft')
  assert.equal(openBlockerCount(state), 0)
  assert.equal(resolved.result.resumed, true)
  assert.equal(state.blockers[0].status, 'resolved')
  assert.equal(state.blockers[0].decision, 'CSV only')
  assert.match(state.blockers[0].rationale, /only required format/)

  const markdown = renderBlockersMarkdown(state)
  assert.match(markdown, /# Blockers — 004-demo/)
  assert.match(markdown, /\| B1 \| product \| resolved \| Should export be PDF or CSV\? \| CSV only \|/)
  assert.match(markdown, /Use Node test runner/)

  state = apply(state, 'approve_spec').state
  const planBlocker = apply(state, 'block', { kind: 'access', reason: 'API key missing' }).state
  assert.equal(planBlocker.phase, 'blocked')
  assert.equal(planBlocker.previousPhase, 'spec_approved')
  expectCode(() => apply(planBlocker, 'plan_ready'), 'blocked')
  const resumed = apply(planBlocker, 'resolve_blocker', { id: 'B2', decision: 'Key in CI', rationale: 'Ops added secret and access was verified' }).state
  assert.equal(resumed.phase, 'spec_approved')
  expectCode(() => apply(resumed, 'block', { kind: 'nonsense', reason: 'x' }), 'invalid_payload')
  expectCode(() => apply(resumed, 'block', { kind: 'product', reason: '' }), 'invalid_payload')
})

test('multiple open blockers need explicit ids; resolving them one by one resumes only after the last', () => {
  let state = createState('005-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'block', { kind: 'product', reason: 'Decision A' }).state
  // Can only block while blocked appends without losing previousPhase.
  state = apply(state, 'block', { kind: 'access', reason: 'Access B' }).state
  assert.equal(state.blockers.length, 2)
  assert.equal(state.previousPhase, 'spec_draft')
  expectCode(() => apply(state, 'resolve_blocker', { decision: 'x', rationale: 'y' }), 'invalid_payload')
  const first = apply(state, 'resolve_blocker', { id: 'B1', decision: 'Yes', rationale: 'Approved by user' })
  assert.equal(first.result.resumed, false)
  assert.equal(first.state.phase, 'blocked')
  assert.equal(first.result.remainingOpenBlockers, 1)
  expectCode(() => apply(first.state, 'resolve_blocker', { id: 'B9', decision: 'x', rationale: 'y' }), 'invalid_payload')
  const second = apply(first.state, 'resolve_blocker', { id: 'B2', decision: 'Granted', rationale: 'Token provisioned' })
  assert.equal(second.result.resumed, true)
  assert.equal(second.state.phase, 'spec_draft')
})

test('blocker gate blocks implementation until every blocker is resolved', () => {
  let state = createState('006-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'approve_spec').state
  state = apply(state, 'plan_ready').state
  state = apply(state, 'block', { kind: 'dependency', reason: 'Upstream API not ready' }).state
  expectCode(() => apply(state, 'start_implementation'), 'blocked')
  state = apply(state, 'resolve_blocker', { decision: 'Use mock behind flag', rationale: 'Upstream confirmed 2-week delay; flag is reversible' }).state
  assert.equal(state.phase, 'planned')
  state = addCheck(state, 'plan')
  state = apply(state, 'start_implementation').state
  assert.equal(state.phase, 'implementing')
})

test('implementation needs a plan check; a failed check must be repeated and a second fail goes to the user', () => {
  let state = createState('010-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  expectCode(() => addCheck(state, 'plan'), 'invalid_transition')
  state = apply(state, 'approve_spec').state
  state = apply(state, 'plan_ready').state
  expectCode(() => apply(state, 'start_implementation'), 'check_required')
  // An ordinary review entry is not the plan check.
  state = apply(state, 'add_evidence', { kind: 'review', summary: 'looked at it' }).state
  expectCode(() => apply(state, 'start_implementation'), 'check_required')

  const failed = addCheck(state, 'plan', 'fail', 'T002 needs a design decision')
  assert.equal(failed.phase, 'planned')
  expectCode(() => apply(failed, 'start_implementation'), 'check_required')
  for (const status of ['pass', 'deviation']) {
    assert.equal(apply(addCheck(failed, 'plan', status), 'start_implementation').state.phase, 'implementing')
  }

  state = addCheck(failed, 'plan', 'fail', 'T002 still open')
  assert.equal(state.phase, 'blocked')
  assert.equal(state.previousPhase, 'planned')
  assert.equal(state.blockers[0].kind, 'product')
  assert.match(state.blockers[0].reason, /T002 still open/)
  expectCode(() => apply(state, 'start_implementation'), 'blocked')
  state = apply(state, 'resolve_blocker', { decision: 'Start anyway', rationale: 'User accepts T002 as is' }).state
  expectCode(() => addCheck(state, 'plan'), 'check_limit')
  assert.equal(apply(state, 'start_implementation').state.phase, 'implementing')
})

test('the spec check is optional, but a failed one stops the approval', () => {
  let state = createState('011-demo', { now: NOW })
  expectCode(() => addCheck(state, 'spec'), 'invalid_transition')
  state = apply(state, 'spec_draft').state
  assert.equal(apply(state, 'approve_spec').state.phase, 'spec_approved')
  state = addCheck(state, 'spec', 'fail', 'FR-002 contradicts FR-004')
  expectCode(() => apply(state, 'approve_spec'), 'check_required')
  state = addCheck(state, 'spec', 'deviation', 'wording fixed')
  state = apply(state, 'approve_spec').state
  state = apply(state, 'plan_ready').state
  // The spec check neither replaces nor uses up the plan check.
  expectCode(() => apply(state, 'start_implementation'), 'check_required')
  state = addCheck(state, 'plan')
  assert.match(describeState(state), /\[review:plan\/pass\]/)
})

test('check evidence needs kind review, a known check and a status', () => {
  let state = createState('012-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  for (const payload of [
    { kind: 'review', check: 'code', status: 'pass' },
    { kind: 'review', check: 'spec' },
    { kind: 'review', status: 'fail' },
    { kind: 'report', check: 'spec', status: 'pass' }
  ]) {
    expectCode(() => apply(state, 'add_evidence', { summary: 'x', ...payload }), 'invalid_payload')
  }
})

test('a check result can be recorded while its questions are open blockers', () => {
  let state = createState('015-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  state = apply(state, 'block', { kind: 'product', reason: '30 or 14 days?' }).state
  expectCode(() => addCheck(state, 'plan'), 'invalid_transition')
  state = addCheck(state, 'spec', 'fail', 'FR-001 contradicts SC-001')
  assert.equal(state.phase, 'blocked')
  state = apply(state, 'resolve_blocker', { decision: '30', rationale: 'User decided' }).state
  expectCode(() => apply(state, 'approve_spec'), 'check_required')
  state = apply(state, 'block', { kind: 'product', reason: 'Late question' }).state
  state = addCheck(state, 'spec', 'fail', 'FR-002 still open')
  assert.equal(openBlockerCount(state), 2)
  assert.equal(state.previousPhase, 'spec_draft')
})

test('state files written before the plan check keep working', () => {
  // Already implementing without a check: continues to done.
  let state = toImplementing('013-demo')
  state.evidence = []
  state = addTest(state)
  state = apply(state, 'submit_review').state
  state = addReport(apply(state, 'review_result', { verdict: 'pass' }).state)
  assert.equal(apply(state, 'finish', { tasksMarkdown: TASKS_DONE }).state.phase, 'done')
  // Paused during implementation: resumes there.
  const paused = { ...toImplementing('014-demo'), evidence: [] }
  const blocked = apply(paused, 'block', { kind: 'product', reason: 'Late question' }).state
  assert.equal(apply(blocked, 'resolve_blocker', { decision: 'x', rationale: 'y' }).state.phase, 'implementing')
})

test('escalate stops any active phase and unknown events are rejected', () => {
  const state = createState('007-demo', { now: NOW })
  expectCode(() => transition(state, { type: 'nope' }), 'invalid_event')
  expectCode(() => transition(state, { payload: {} }), 'invalid_event')
  const escalated = apply(state, 'escalate', { reason: 'missing staging access' })
  assert.equal(escalated.state.phase, 'escalated')
  assert.equal(escalated.result.reason, 'missing staging access')
  expectCode(() => apply(escalated.state, 'spec_draft'), 'invalid_transition')
})

test('Definition of Done evaluation reports every missing item', () => {
  let state = toImplementing('008-demo')
  let dod = evaluateDefinitionOfDone(state, { tasksMarkdown: TASKS_OPEN })
  assert.equal(dod.ok, false)
  assert.equal(dod.checks.find((c) => c.id === 'tasks_complete').ok, false)
  assert.equal(dod.checks.find((c) => c.id === 'verification_evidence').ok, false)
  assert.equal(dod.checks.find((c) => c.id === 'independent_review').ok, false)
  assert.equal(dod.checks.find((c) => c.id === 'report_recorded').ok, false)
  assert.equal(dod.checks.find((c) => c.id === 'no_open_blockers').ok, true)
  assert.deepEqual(parseTasks(TASKS_OPEN), { provided: true, total: 2, checked: 1, unchecked: 1 })
  assert.equal(parseTasks(undefined).provided, false)

  state = addTest(state)
  state = apply(state, 'submit_review').state
  state = apply(state, 'review_result', { verdict: 'pass' }).state
  state = addReport(state)
  dod = evaluateDefinitionOfDone(state, { tasksMarkdown: TASKS_DONE })
  assert.equal(dod.ok, true)
  assert.equal(hasReportEvidence(state), true)
  assert.equal(evaluateDefinitionOfDone(state, { tasksMarkdown: TASKS_OPEN }).checks.find((c) => c.id === 'tasks_complete').ok, false)
  expectCode(() => apply(state, 'finish', { tasksMarkdown: TASKS_OPEN }), 'dod_incomplete')
  const finished = apply(state, 'finish', { tasksMarkdown: TASKS_DONE })
  assert.equal(finished.state.phase, 'done')
  assert.equal(finished.result.dod.ok, true)
})

test('state file save/load round-trip writes state.json and blockers.md and resumes after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-relay-state-'))
  try {
    let state = toImplementing('009-demo')
    state = addTest(state, { summary: 'first tests' })
    state = apply(state, 'block', { kind: 'product', reason: 'Late question' }).state
    const file = saveState(dir, state)
    assert.equal(file, statePath(dir))
    assert.equal(path.basename(file), 'state.json')
    assert.ok(fs.existsSync(blockersPath(dir)))
    assert.equal(path.basename(blockersPath(dir)), 'blockers.md')
    const blockersMd = fs.readFileSync(blockersPath(dir), 'utf8')
    assert.match(blockersMd, /Late question/)
    assert.match(blockersMd, /\| open \|/)

    // Simulate a restart: reload from disk and continue without losing progress.
    let resumed = loadState(dir)
    assert.deepEqual(resumed, state)
    assert.equal(resumed.phase, 'blocked')
    assert.equal(resumed.evidence.length, 2)
    resumed = apply(resumed, 'resolve_blocker', { decision: 'Keep it simple', rationale: 'User answered while work was paused' }).state
    assert.equal(resumed.phase, 'implementing')
    assert.equal(resumed.evidence[1].summary, 'first tests')
    resumed = apply(resumed, 'submit_review').state
    resumed = apply(resumed, 'review_result', { verdict: 'pass' }).state
    resumed = addReport(resumed)
    resumed = apply(resumed, 'finish', { tasksMarkdown: TASKS_DONE }).state
    assert.equal(resumed.phase, 'done')
    saveState(dir, resumed)
    assert.equal(loadState(dir).phase, 'done')
    const status = stateStatus(resumed)
    assert.equal(status.phase, 'done')
    assert.equal(status.openBlockers, 0)
    assert.equal(status.evidenceCount, 3)
    assert.match(describeState(resumed), /Phase: done/)
    assert.match(fs.readFileSync(blockersPath(dir), 'utf8'), /Keep it simple/)
    assert.throws(() => loadState(path.join(dir, 'missing')), (err) => err instanceof RelayError && err.code === 'state_missing')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
