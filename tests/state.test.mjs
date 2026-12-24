import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  amendmentCode,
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
  transition,
  upgradeState
} from '../skills/spec-relay/scripts/lib/state.mjs'
import { RelayError } from '../skills/spec-relay/scripts/lib/errors.mjs'

const NOW = '2026-12-16T00:00:00.000Z'
const TASKS_DONE = '- [x] T001 Build\n- [x] T002 Test\n'
const TASKS_OPEN = '- [x] T001 Build\n- [ ] T002 Test\n'

const DOCS = { 'spec.md': '# Spec\n', 'plan.md': '# Plan\n', 'tasks.md': TASKS_DONE }
const PULL_REQUEST = 'https://github.com/acme/shop/pull/7'

function apply(state, type, payload, documents = DOCS) {
  return transition(state, { type, ...(payload ? { payload } : {}) }, { now: NOW, documents })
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

function addPullRequest(state) {
  return apply(state, 'add_evidence', { kind: 'pull-request', summary: 'opened', url: PULL_REQUEST }).state
}

function addCheck(state, check, status = 'pass', summary = 'no findings', documents = DOCS) {
  return apply(state, 'add_evidence', { kind: 'review', check, status, summary }, documents).state
}

function toPlanned(feature = '001-demo') {
  const state = apply(createState(feature, { now: NOW }), 'spec_draft').state
  return apply(state, 'plan_ready').state
}

function toApproved(feature) {
  return apply(addCheck(toPlanned(feature), 'plan'), 'approve_spec', { by: 'user' }).state
}

function toImplementing(feature) {
  return apply(toApproved(feature), 'start_implementation').state
}

function toValidated(feature) {
  const state = apply(addTest(toImplementing(feature)), 'submit_review').state
  return apply(state, 'review_result', { verdict: 'pass' }).state
}

test('happy path requires explicit approval, evidence, independent review and DoD finish', () => {
  let state = createState('001-demo', { now: NOW })
  assert.equal(state.phase, 'intake')
  assert.equal(openBlockerCount(state), 0)

  expectCode(() => apply(state, 'start_implementation'), 'approval_required')
  expectCode(() => apply(state, 'plan_ready'), 'invalid_transition')

  state = apply(state, 'spec_draft').state
  expectCode(() => apply(state, 'start_implementation'), 'approval_required')
  // The user approves spec and plan together, so there is nothing to approve yet.
  expectCode(() => apply(state, 'approve_spec', { by: 'user' }), 'invalid_transition')

  state = apply(state, 'plan_ready').state
  expectCode(() => apply(state, 'approve_spec', { by: 'user' }), 'check_required')
  state = addCheck(state, 'plan')
  expectCode(() => apply(state, 'start_implementation'), 'approval_required')
  state = apply(state, 'approve_spec', { by: 'user' }).state
  assert.equal(state.phase, 'planned')
  assert.equal(state.approvedBy, 'user')
  assert.equal(state.approvedAt, NOW)
  assert.deepEqual(Object.keys(state.approvedFiles), ['spec.md', 'plan.md', 'tasks.md'])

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
  expectCode(() => apply(state, 'finish'), 'dod_incomplete')
  state = addPullRequest(addReport(state))
  const dod = evaluateDefinitionOfDone(state, { documents: DOCS })
  assert.equal(dod.ok, true)
  assert.equal(dod.checks.length, 7)
  const finished = apply(state, 'finish')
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
  let state = { ...toImplementing('002-demo'), maxReviewRounds: 1 }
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

  const planBlocker = apply(state, 'block', { kind: 'access', reason: 'API key missing' }).state
  assert.equal(planBlocker.phase, 'blocked')
  assert.equal(planBlocker.previousPhase, 'spec_draft')
  expectCode(() => apply(planBlocker, 'plan_ready'), 'blocked')
  const resumed = apply(planBlocker, 'resolve_blocker', { id: 'B2', decision: 'Key in CI', rationale: 'Ops added secret and access was verified' }).state
  assert.equal(resumed.phase, 'spec_draft')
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
  let state = toApproved('006-demo')
  state = apply(state, 'block', { kind: 'dependency', reason: 'Upstream API not ready' }).state
  expectCode(() => apply(state, 'start_implementation'), 'blocked')
  state = apply(state, 'resolve_blocker', { decision: 'Use mock behind flag', rationale: 'Upstream confirmed 2-week delay; flag is reversible' }).state
  assert.equal(state.phase, 'planned')
  state = apply(state, 'start_implementation').state
  assert.equal(state.phase, 'implementing')
})

test('approval needs a plan check; a failed check must be repeated and a second fail goes to the user', () => {
  let state = createState('010-demo', { now: NOW })
  state = apply(state, 'spec_draft').state
  expectCode(() => addCheck(state, 'plan'), 'invalid_transition')
  state = apply(state, 'plan_ready').state
  expectCode(() => apply(state, 'approve_spec'), 'check_required')
  // An ordinary review entry is not the plan check.
  state = apply(state, 'add_evidence', { kind: 'review', summary: 'looked at it' }).state
  expectCode(() => apply(state, 'approve_spec'), 'check_required')

  const failed = addCheck(state, 'plan', 'fail', 'T002 needs a design decision')
  assert.equal(failed.phase, 'planned')
  expectCode(() => apply(failed, 'approve_spec'), 'check_required')
  for (const status of ['pass', 'deviation']) {
    assert.ok(apply(addCheck(failed, 'plan', status), 'approve_spec').state.approvedAt)
  }

  state = addCheck(failed, 'plan', 'fail', 'T002 still open')
  assert.equal(state.phase, 'blocked')
  assert.equal(state.previousPhase, 'planned')
  assert.equal(state.blockers[0].kind, 'product')
  assert.match(state.blockers[0].reason, /T002 still open/)
  expectCode(() => apply(state, 'approve_spec'), 'blocked')
  state = apply(state, 'resolve_blocker', { decision: 'Split T002', rationale: 'User decided' }).state
  expectCode(() => addCheck(state, 'plan'), 'check_limit')
  // Carrying out the decision changes the plan; that needs the approval, not a third check.
  const decided = { ...DOCS, 'plan.md': '# Plan with T002 split\n' }
  state = apply(state, 'approve_spec', {}, decided).state
  assert.equal(apply(state, 'start_implementation', {}, decided).state.phase, 'implementing')
})

test('the spec check is optional, but a failed or outdated one stops the plan', () => {
  let state = createState('011-demo', { now: NOW })
  expectCode(() => addCheck(state, 'spec'), 'invalid_transition')
  state = apply(state, 'spec_draft').state
  assert.equal(apply(state, 'plan_ready').state.phase, 'planned')
  state = addCheck(state, 'spec', 'fail', 'FR-002 contradicts FR-004')
  expectCode(() => apply(state, 'plan_ready'), 'check_required')
  state = addCheck(state, 'spec', 'deviation', 'wording fixed')
  expectCode(() => apply(state, 'plan_ready', {}, { ...DOCS, 'spec.md': '# Other spec\n' }), 'check_required')
  state = apply(state, 'plan_ready').state
  // The spec check neither replaces nor uses up the plan check.
  expectCode(() => apply(state, 'approve_spec'), 'check_required')
  state = addCheck(state, 'plan')
  assert.match(describeState(state), /\[review:plan\/pass\]/)
})

test('the plan is only ready with spec, plan and at least one task on disk', () => {
  const state = apply(createState('016-demo', { now: NOW }), 'spec_draft').state
  for (const missing of [{ 'spec.md': null }, { 'plan.md': ' \n' }, { 'tasks.md': null }, { 'tasks.md': '# Tasks\n' }]) {
    expectCode(() => apply(state, 'plan_ready', {}, { ...DOCS, ...missing }), 'files_missing')
  }
})

test('the approval holds for exactly the approved files; ticking a task is not a change', () => {
  const documents = { ...DOCS, 'tasks.md': '- [ ] T001 Build\n- [ ] T002 Test\n' }
  let state = toPlanned('017-demo')
  state = addCheck(state, 'plan', 'pass', 'no findings', documents)
  // Changed after the check: the check is due again.
  expectCode(() => apply(state, 'approve_spec', {}, { ...documents, 'plan.md': '# New plan\n' }), 'check_required')
  const approved = apply(state, 'approve_spec', {}, documents).state

  for (const file of ['spec.md', 'plan.md', 'tasks.md']) {
    const changed = { ...documents, [file]: `${documents[file]}- [ ] T003 More\n` }
    expectCode(() => apply(approved, 'start_implementation', {}, changed), 'approval_required')
    assert.throws(() => apply(approved, 'start_implementation', {}, changed), new RegExp(file))
    // Check and approval are due again, then the build may start.
    expectCode(() => apply(approved, 'approve_spec', {}, changed), 'check_required')
    const again = apply(addCheck(approved, 'plan', 'pass', 'no findings', changed), 'approve_spec', {}, changed).state
    assert.equal(apply(again, 'start_implementation', {}, changed).state.phase, 'implementing')
  }
  expectCode(() => apply(approved, 'start_implementation', {}, { ...documents, 'plan.md': null }), 'approval_required')

  // A check that fails after the approval still stops the start.
  expectCode(() => apply(addCheck(approved, 'plan', 'fail', 'late finding', documents), 'start_implementation', {}, documents), 'check_required')

  // Ticked with either letter, and unticked again.
  state = apply(approved, 'start_implementation', {}, { ...documents, 'tasks.md': '- [x] T001 Build\n- [X] T002 Test\n' }).state
  assert.equal(apply(addTest(state), 'submit_review', {}, documents).state.phase, 'reviewing')
  // Other line endings, for example after a checkout on Windows, are the same content.
  const windows = Object.fromEntries(Object.entries(documents).map(([name, text]) => [name, text.replaceAll('\n', '\r\n')]))
  assert.equal(apply(approved, 'start_implementation', {}, windows).state.phase, 'implementing')
})

test('only failed runs use up a check, so a late correction can be checked again', () => {
  const edited = { ...DOCS, 'plan.md': '# Plan, corrected\n' }
  let state = addCheck(toPlanned('022-demo'), 'plan', 'fail', 'gap')
  state = addCheck(state, 'plan', 'deviation', 'gap closed')
  expectCode(() => apply(state, 'approve_spec', {}, edited), 'check_required')
  assert.ok(apply(addCheck(state, 'plan', 'pass', 'ok', edited), 'approve_spec', {}, edited).state.approvedAt)
  assert.equal(addCheck(state, 'plan', 'fail', 'new gap', edited).phase, 'blocked')
})

test('a spec corrected after its check needs that check again before the approval', () => {
  const edited = { ...DOCS, 'spec.md': '# Spec, corrected\n' }
  let state = apply(createState('023-demo', { now: NOW }), 'spec_draft').state
  state = apply(addCheck(state, 'spec'), 'plan_ready').state
  state = addCheck(state, 'plan', 'deviation', 'contradiction fixed', edited)
  expectCode(() => apply(state, 'approve_spec', {}, edited), 'check_required')
  state = addCheck(state, 'spec', 'pass', 'ok', edited)
  assert.ok(apply(state, 'approve_spec', {}, edited).state.approvedAt)
})

test('code that has to change after the review goes back to the build and needs a new review, not a new approval', () => {
  const validated = addPullRequest(addReport(toValidated('024-demo')))
  let state = apply(validated, 'start_implementation', { note: 'CI fails on Node 20' }).state
  assert.equal(state.phase, 'implementing')
  assert.equal(state.approvedAt, NOW)
  assert.equal(evaluateDefinitionOfDone(state, { documents: DOCS }).checks.find((c) => c.id === 'independent_review').ok, false)
  state = apply(state, 'submit_review').state
  // Two rounds again: one finding does not escalate.
  state = apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:3' }).state
  assert.equal(state.phase, 'implementing')
  state = apply(apply(state, 'submit_review').state, 'review_result', { verdict: 'pass' }).state
  assert.equal(apply(state, 'finish').state.phase, 'done')
  expectCode(() => apply(validated, 'start_implementation', {}, { ...DOCS, 'plan.md': '# Other\n' }), 'approval_required')
  // Also in a state file from before the plan check.
  assert.equal(apply({ ...legacy(validated, 'validated'), evidence: [] }, 'start_implementation').state.phase, 'implementing')
})

test('every later step refuses a plan that changed after the approval', () => {
  const changed = { ...DOCS, 'plan.md': '# Other plan\n' }
  const evidence = { kind: 'report', summary: 'x' }
  const implementing = addTest(toImplementing('018-demo'))
  const reviewing = apply(implementing, 'submit_review').state
  const validated = apply(reviewing, 'review_result', { verdict: 'pass' }).state
  const blocked = apply(implementing, 'block', { kind: 'product', reason: 'Late question' }).state
  for (const [state, type, payload] of [
    [implementing, 'add_evidence', evidence],
    [implementing, 'submit_review'],
    [reviewing, 'review_result', { verdict: 'pass' }],
    [validated, 'add_evidence', { kind: 'pull-request', summary: 'x', url: PULL_REQUEST }],
    [addPullRequest(addReport(validated)), 'finish'],
    [blocked, 'add_evidence', evidence]
  ]) {
    expectCode(() => apply(state, type, payload, changed), 'approval_required')
    apply(state, type, payload)
  }
  // Questions stay possible, otherwise the user could not decide about the change.
  assert.equal(apply(implementing, 'block', { kind: 'product', reason: 'New plan?' }, changed).state.phase, 'blocked')
  const dod = evaluateDefinitionOfDone(validated, { documents: changed })
  assert.equal(dod.checks.find((c) => c.id === 'approval_current').ok, false)
})

/** The user confirms exactly the diff that belongs to the code. */
function amend(state, documents, overrides = {}) {
  const payload = { by: 'maintainer', reason: 'Typo in the plan', confirm: amendmentCode(state, documents), ...overrides }
  return apply(state, 'amend_approval', payload, documents).state
}

test('amend: the user confirms a small change; evidence and review rounds stay, the final review must cover it', () => {
  const amended = { ...DOCS, 'plan.md': '# Plan, typo fixed\n' }
  const implementing = addTest(toImplementing('040-demo'))
  const reviewing = apply(implementing, 'submit_review').state
  const validated = addPullRequest(addReport(toValidated('040-demo')))
  for (const from of [implementing, reviewing, validated]) {
    let state = amend(from, amended)
    // A review of the content before the change does not count for the final state.
    assert.equal(state.phase, 'implementing')
    assert.equal(evaluateDefinitionOfDone(state, { documents: amended }).checks.find((c) => c.id === 'independent_review').ok, false)
    assert.deepEqual(state.evidence, from.evidence)
    assert.deepEqual(state.reviews, from.reviews)
    assert.equal(state.reviewRounds, from.reviewRounds)
    assert.equal(state.approvedBy, 'user')
    assert.deepEqual(state.amendments, [{ at: NOW, by: 'maintainer', reason: 'Typo in the plan', files: ['plan.md'] }])
    assert.match(describeState(state), /amended by maintainer: plan\.md \(Typo in the plan\)/)
    // The approval now holds for the new content only.
    expectCode(() => apply(state, 'submit_review'), 'approval_required')
    state = apply(state, 'submit_review', {}, amended).state
    state = apply(state, 'review_result', { verdict: 'pass' }, amended).state
    assert.equal(evaluateDefinitionOfDone(state, { documents: amended }).checks.find((c) => c.id === 'independent_review').ok, true)
  }
  let state = amend(validated, amended)
  state = apply(apply(state, 'submit_review', {}, amended).state, 'review_result', { verdict: 'pass' }, amended).state
  assert.equal(apply(state, 'finish', {}, amended).state.phase, 'done')
})

test('after an amendment only failed reviews use up the limit', () => {
  const amended = { ...DOCS, 'plan.md': '# Plan, typo fixed\n' }
  const review = (state, verdict, documents = amended) =>
    apply(apply(state, 'submit_review', {}, documents).state, 'review_result', { verdict, note: 'src/a.ts:3' }, documents).state
  // One passed review before the amendment, so this is the first failed one.
  let state = review(amend(toValidated('043-demo'), amended), 'needs_fix')
  assert.equal(state.phase, 'implementing')
  assert.equal(review(state, 'needs_fix').phase, 'escalated')
  // A failed review from before the amendment still counts, also after an unrelated blocker.
  state = review(review(addTest(toImplementing('043-demo')), 'needs_fix', DOCS), 'pass', DOCS)
  state = apply(amend(state, amended), 'block', { kind: 'product', reason: 'Late question' }, amended).state
  state = apply(state, 'resolve_blocker', { decision: 'x', rationale: 'y' }, amended).state
  assert.equal(review(state, 'needs_fix').phase, 'escalated')
})

test('amendments of an earlier approval are not shown for the current one', () => {
  const amended = { ...DOCS, 'plan.md': '# Plan, typo fixed\n' }
  let state = apply(amend(toImplementing('044-demo'), amended), 'request_changes', { note: 'x' }, amended).state
  assert.doesNotMatch(describeState(state), /amended by/)
  state = { ...state, approvedAt: '2026-12-17T00:00:00.000Z' }
  assert.doesNotMatch(describeState(state), /amended by/)
  assert.equal(state.amendments.length, 1)
})

test('the refusal names state amend only where it works', () => {
  const changed = { ...DOCS, 'plan.md': '# Plan, typo fixed\n' }
  assert.throws(() => apply(toApproved('045-demo'), 'start_implementation', {}, changed), (err) => !/state amend/.test(err.message))
  assert.throws(() => apply(addTest(toImplementing('045-demo')), 'submit_review', {}, changed), /state amend/)
})

test('amend needs a name, a reason and the code of the shown diff', () => {
  const amended = { ...DOCS, 'plan.md': '# Plan, typo fixed\n' }
  const state = toImplementing('041-demo')
  for (const missing of [{ by: undefined }, { by: ' ' }, { reason: undefined }, { reason: '' }]) {
    expectCode(() => amend(state, amended, missing), 'invalid_payload')
  }
  for (const confirm of [undefined, '', 'yes', amendmentCode(state, DOCS)]) {
    expectCode(() => amend(state, amended, { confirm }), 'confirmation_required')
  }
  // Changed again after the user saw the diff.
  const later = { ...amended, 'spec.md': '# Other spec\n' }
  expectCode(() => amend(state, later, { confirm: amendmentCode(state, amended) }), 'confirmation_required')
})

test('amend only changes an approval that is in use', () => {
  const amended = { ...DOCS, 'plan.md': '# Plan, typo fixed\n' }
  const state = toImplementing('042-demo')
  expectCode(() => amend(state, DOCS), 'invalid_transition')
  // Ticking a task off is not a change.
  expectCode(() => amend(state, { ...DOCS, 'tasks.md': TASKS_OPEN }), 'invalid_transition')
  expectCode(() => amend(state, { ...DOCS, 'plan.md': null }), 'files_missing')
  const blocked = apply(state, 'block', { kind: 'product', reason: 'Late question' }).state
  for (const other of [toPlanned('042-demo'), toApproved('042-demo'), blocked, toEscalated('042-demo')]) {
    expectCode(() => amend(other, amended), 'invalid_transition')
  }
})

test('a requested change goes back to the spec: checks, approval, tests and review are due again', () => {
  const changed = { ...DOCS, 'spec.md': '# Spec v2\n' }
  for (const from of [toApproved('019-demo'), toImplementing('019-demo'), addPullRequest(addReport(toValidated('019-demo')))]) {
    let state = apply(from, 'request_changes', { note: 'also as PDF' }, changed).state
    assert.equal(state.phase, 'spec_draft')
    assert.equal(state.approvedAt, null)
    assert.equal(state.reviewRounds, 0)
    state = apply(state, 'plan_ready', {}, changed).state
    expectCode(() => apply(state, 'approve_spec', {}, changed), 'check_required')
    // The limit of two runs counts per requested change.
    state = addCheck(state, 'plan', 'fail', 'gap', changed)
    state = addCheck(state, 'plan', 'pass', 'fixed', changed)
    expectCode(() => apply(state, 'start_implementation', {}, changed), 'approval_required')
    state = apply(state, 'approve_spec', {}, changed).state
    state = apply(state, 'start_implementation', {}, changed).state
    // Results for the old plan prove nothing about the new one, but stay in the log.
    expectCode(() => apply(state, 'submit_review', {}, changed), 'evidence_required')
    assert.equal(hasReportEvidence(state), false)
    const open = evaluateDefinitionOfDone(state, { documents: changed }).checks.filter((c) => !c.ok).map((c) => c.id)
    assert.deepEqual(open, ['verification_evidence', 'independent_review', 'report_recorded', 'pull_request'])
    assert.ok(state.evidence.length >= from.evidence.length)
  }
})

test('a spec check is due again when a requested change touches the spec', () => {
  let state = apply(createState('020-demo', { now: NOW }), 'spec_draft').state
  state = apply(addCheck(state, 'spec'), 'plan_ready').state
  state = apply(state, 'request_changes', { note: 'x' }).state
  assert.equal(apply(state, 'plan_ready', {}, { ...DOCS, 'plan.md': '# Plan v2\n' }).state.phase, 'planned')
  expectCode(() => apply(state, 'plan_ready', {}, { ...DOCS, 'spec.md': '# Spec v2\n' }), 'check_required')
})

test('finish needs the pull request or a deviation with a reason', () => {
  const state = addReport(toValidated('021-demo'))
  expectCode(() => apply(state, 'finish'), 'dod_incomplete')
  assert.throws(() => apply(state, 'finish'), /pull_request/)
  for (const payload of [
    { summary: 'opened' },
    { summary: 'opened', url: 'not a link' },
    { summary: 'opened', url: 'file:///tmp/pr' },
    { summary: 'opened', status: 'pass' },
    { summary: '', status: 'deviation' },
    { summary: 'no remote', status: 'deviation', url: PULL_REQUEST }
  ]) {
    expectCode(() => apply(state, 'add_evidence', { kind: 'pull-request', ...payload }), 'invalid_payload')
  }
  // It is the last step: not before the review passed.
  expectCode(() => addPullRequest(toImplementing('021-demo')), 'invalid_transition')
  assert.match(describeState(addPullRequest(state)), new RegExp(PULL_REQUEST))
  assert.equal(apply(addPullRequest(state), 'finish').state.phase, 'done')
  const without = apply(state, 'add_evidence', { kind: 'pull-request', status: 'deviation', summary: 'The project has no remote' }).state
  assert.equal(apply(without, 'finish').state.phase, 'done')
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
  expectCode(() => apply(state, 'plan_ready'), 'check_required')
  state = apply(state, 'block', { kind: 'product', reason: 'Late question' }).state
  state = addCheck(state, 'spec', 'fail', 'FR-002 still open')
  assert.equal(openBlockerCount(state), 2)
  assert.equal(state.previousPhase, 'spec_draft')
})

/** What the CLI wrote before the approval covered the plan: no file hashes and no evidence mark. */
function legacy(state, phase) {
  const { approvedFiles, evidenceFrom, ...old } = structuredClone(state)
  for (const entry of old.evidence) delete entry.content
  return upgradeState({ ...old, phase, approvedAt: NOW, approvedBy: 'user' })
}

test('older state files: a running build continues, a build that has not started needs the new approval', () => {
  const changed = { ...DOCS, 'plan.md': '# Edited during the build\n' }
  // Already building, even without a plan check: goes on, but finishes with a pull request.
  let state = { ...legacy(toImplementing('013-demo'), 'implementing'), evidence: [] }
  state = apply(addTest(state), 'submit_review', {}, changed).state
  state = addReport(apply(state, 'review_result', { verdict: 'pass' }, changed).state)
  expectCode(() => apply(state, 'finish'), 'dod_incomplete')
  assert.equal(apply(addPullRequest(state), 'finish').state.phase, 'done')
  // Paused during the build: resumes there.
  const blocked = apply(legacy(toImplementing('014-demo'), 'implementing'), 'block', { kind: 'product', reason: 'Late question' }).state
  assert.equal(apply(blocked, 'resolve_blocker', { decision: 'x', rationale: 'y' }).state.phase, 'implementing')

  // Spec approved, no plan yet: that approval did not cover the plan.
  state = apply(legacy(createState('014-demo', { now: NOW }), 'spec_approved'), 'plan_ready').state
  expectCode(() => apply(state, 'start_implementation'), 'approval_required')
  state = apply(addCheck(state, 'plan'), 'approve_spec').state
  assert.equal(apply(state, 'start_implementation').state.phase, 'implementing')
  // Plan already checked: the check counts, only the approval is due.
  state = legacy(addCheck(toPlanned('014-demo'), 'plan'), 'planned')
  expectCode(() => apply(state, 'start_implementation'), 'approval_required')
  assert.equal(apply(apply(state, 'approve_spec').state, 'start_implementation').state.phase, 'implementing')
  // Finished stays finished.
  expectCode(() => apply(legacy(state, 'done'), 'request_changes'), 'invalid_transition')
})

const DECISION = { decision: 'Fix the header, skip the footer', rationale: 'User decided after reading the findings' }

function toEscalated(feature) {
  let state = apply(addTest(toImplementing(feature)), 'submit_review').state
  state = apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:3 header missing' }).state
  state = apply(state, 'submit_review').state
  return apply(state, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:3 still missing' }).state
}

test('two failed reviews: the decision of the user leads back to the build with fresh rounds and the same approval', () => {
  const escalated = toEscalated('030-demo')
  assert.equal(escalated.phase, 'escalated')
  assert.match(escalated.blockers[0].reason, /src\/a\.ts:3 still missing/)
  // Nothing goes on without a decision and its reason.
  for (const payload of [{}, { decision: 'go on' }, { rationale: 'because' }]) {
    expectCode(() => apply(escalated, 'resolve_blocker', payload), 'invalid_payload')
  }
  for (const [type, payload] of [
    ['submit_review'],
    ['start_implementation'],
    ['request_changes', { note: 'x' }],
    ['add_evidence', { kind: 'report', summary: 'x' }],
    ['add_assumption', { text: 'x' }],
    ['block', { kind: 'product', reason: 'x' }],
    ['escalate', { reason: 'x' }]
  ]) {
    expectCode(() => apply(escalated, type, payload), 'invalid_transition')
  }

  const { state, result } = apply(escalated, 'resolve_blocker', DECISION)
  assert.equal(result.resumed, true)
  assert.equal(state.phase, 'implementing')
  assert.equal(state.previousPhase, null)
  assert.equal(state.reviewRounds, 0)
  assert.equal(state.approvedAt, NOW)
  assert.deepEqual(state.approvedFiles, escalated.approvedFiles)
  // Findings and decision stay visible.
  assert.match(describeState(state), /header missing[\s\S]*still missing/)
  assert.match(renderBlockersMarkdown(state), /still missing \| Fix the header, skip the footer/)

  // Two new rounds, then the user again. The log numbers all reviews in order.
  let again = apply(state, 'submit_review').state
  again = apply(again, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:9' }).state
  assert.equal(again.phase, 'implementing')
  assert.match(describeState(again), /review #3: needs_fix - src\/a\.ts:9/)
  again = apply(again, 'submit_review').state
  const twice = apply(again, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:9' }).state
  assert.equal(twice.phase, 'escalated')
  assert.match(twice.blockers[1].reason, /review #4/)
  assert.equal(apply(again, 'review_result', { verdict: 'pass' }).state.phase, 'validated')

  // The approval still holds only for the approved plan; another plan goes through request_changes.
  expectCode(() => apply(state, 'submit_review', {}, { ...DOCS, 'plan.md': '# Other\n' }), 'approval_required')
  assert.equal(apply(state, 'request_changes', { note: 'other plan' }).state.phase, 'spec_draft')
})

test('a manual escalation returns to the phase it came from', () => {
  const validated = addPullRequest(addReport(toValidated('031-demo')))
  const reviewing = apply(addTest(toImplementing('031-demo')), 'submit_review').state
  for (const from of [createState('031-demo', { now: NOW }), toApproved('031-demo'), toImplementing('031-demo'), reviewing, validated]) {
    const escalated = apply(from, 'escalate', { reason: 'missing staging access' }).state
    assert.equal(escalated.phase, 'escalated')
    const { state } = apply(escalated, 'resolve_blocker', DECISION)
    assert.equal(state.phase, from.phase)
    assert.equal(state.approvedAt, from.approvedAt)
  }
  // Only used-up review rounds start again: one failed review before stays counted.
  const oneFailed = apply(reviewing, 'review_result', { verdict: 'needs_fix', note: 'src/a.ts:3' }).state
  const back = apply(apply(oneFailed, 'escalate', { reason: 'x' }).state, 'resolve_blocker', DECISION).state
  assert.equal(back.reviewRounds, 1)
  // The passed review still counts.
  const resumed = apply(apply(validated, 'escalate', { reason: 'x' }).state, 'resolve_blocker', DECISION).state
  assert.equal(apply(resumed, 'finish').state.phase, 'done')

  // From a blocked phase every open question needs its own decision.
  let state = apply(toImplementing('031-demo'), 'block', { kind: 'access', reason: 'API key' }).state
  state = apply(state, 'escalate', { reason: 'cannot go on' }).state
  expectCode(() => apply(state, 'resolve_blocker', DECISION), 'invalid_payload')
  state = apply(state, 'resolve_blocker', { ...DECISION, id: 'B1' }).state
  assert.equal(state.phase, 'escalated')
  assert.equal(apply(state, 'resolve_blocker', DECISION).state.phase, 'implementing')
})

test('older escalated state files can go on, with the phase taken from the history', () => {
  /** What the CLI wrote before: no blocker for the escalation and no phase to return to. */
  const old = (state) => ({ ...state, previousPhase: null, blockers: state.blockers.slice(0, -1) })
  const resume = (state) => apply(upgradeState(structuredClone(state)), 'resolve_blocker', DECISION).state

  const reviewed = resume(old(toEscalated('032-demo')))
  assert.equal(reviewed.phase, 'implementing')
  assert.equal(reviewed.reviewRounds, 0)
  assert.match(reviewed.blockers[0].reason, /still missing/)
  for (const from of [toPlanned('032-demo'), addTest(toImplementing('032-demo'))]) {
    assert.equal(resume(old(apply(from, 'escalate', { reason: 'x' }).state)).phase, from.phase)
  }
  // Escalated while blocked: both questions need a decision, and the phase was kept.
  const blocked = apply(toImplementing('032-demo'), 'block', { kind: 'access', reason: 'API key' }).state
  blocked.history.push({ at: NOW, event: 'escalate', phase: 'escalated', note: 'cannot go on' })
  const both = upgradeState({ ...blocked, phase: 'escalated' })
  assert.deepEqual(both.blockers.map((b) => b.reason), ['API key', 'cannot go on'])
  // Upgrading again adds nothing, also when only the first question is left.
  const left = apply(both, 'resolve_blocker', { ...DECISION, id: 'B2' }).state
  assert.equal(upgradeState(structuredClone(left)).blockers.length, 2)
  assert.equal(left.phase, 'blocked')
  assert.equal(both.blockers[1].at, NOW)
  assert.equal(resume(left).phase, 'implementing')
  // An approval of the spec alone still does not start a build.
  const specOnly = apply(createState('032-demo', { now: NOW }), 'spec_draft').state
  specOnly.history.push({ at: NOW, event: 'approve_spec', phase: 'spec_approved' }, { at: NOW, event: 'escalate', phase: 'escalated', note: 'x' })
  const draft = resume({ ...specOnly, phase: 'escalated', approvedAt: NOW, approvedFiles: undefined })
  assert.equal(draft.phase, 'spec_draft')
  assert.equal(draft.approvedAt, null)
  assert.equal(resume({ ...specOnly, phase: 'escalated', history: [] }).phase, 'intake')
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
  let dod = evaluateDefinitionOfDone(state, { documents: { ...DOCS, 'tasks.md': TASKS_OPEN } })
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
  state = addPullRequest(addReport(state))
  dod = evaluateDefinitionOfDone(state, { documents: DOCS })
  assert.equal(dod.ok, true)
  assert.equal(hasReportEvidence(state), true)
  assert.equal(evaluateDefinitionOfDone(state, { documents: { ...DOCS, 'tasks.md': TASKS_OPEN } }).checks.find((c) => c.id === 'tasks_complete').ok, false)
  expectCode(() => apply(state, 'finish', {}, { ...DOCS, 'tasks.md': TASKS_OPEN }), 'dod_incomplete')
  const finished = apply(state, 'finish')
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
    resumed = addPullRequest(addReport(resumed))
    resumed = apply(resumed, 'finish').state
    assert.equal(resumed.phase, 'done')
    saveState(dir, resumed)
    assert.equal(loadState(dir).phase, 'done')
    // Loading already shows what an older escalated run waits for.
    saveState(dir, { ...toEscalated('009-demo'), blockers: [], previousPhase: null })
    assert.equal(openBlockerCount(loadState(dir)), 1)
    saveState(dir, resumed)
    const status = stateStatus(resumed)
    assert.equal(status.phase, 'done')
    assert.equal(status.openBlockers, 0)
    assert.equal(status.evidenceCount, 4)
    assert.match(describeState(resumed), /Phase: done/)
    assert.match(fs.readFileSync(blockersPath(dir), 'utf8'), /Keep it simple/)
    assert.throws(() => loadState(path.join(dir, 'missing')), (err) => err instanceof RelayError && err.code === 'state_missing')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
