import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RelayError } from './errors.mjs'
import { DEFAULT_LIMITS } from './presets.mjs'

export const STATE_VERSION = 1

export const PHASES = [
  'intake',
  'spec_draft',
  'planned',
  'implementing',
  'reviewing',
  'validated',
  'blocked',
  'escalated',
  'done'
]

export const EVENTS = [
  'spec_draft',
  'request_changes',
  'approve_spec',
  'amend_approval',
  'plan_ready',
  'start_implementation',
  'add_assumption',
  'add_evidence',
  'submit_review',
  'review_result',
  'resolve_blocker',
  'block',
  'finish',
  'escalate'
]

const BLOCKER_KINDS = ['product', 'access', 'dependency', 'technical']
const EVIDENCE_KINDS = ['file', 'command', 'test', 'diff', 'review', 'report', 'pull-request']
const EVIDENCE_STATUSES = ['pass', 'fail', 'deviation']
// The user approves the content of these files; from then on it is fixed.
const APPROVED_FILES = ['spec.md', 'plan.md', 'tasks.md']
// Fresh-context checks: when they can be recorded, what they read, and whether the approval needs one.
const CHECKS = {
  spec: { phases: ['spec_draft', 'planned'], files: ['spec.md'], required: false },
  plan: { phases: ['planned'], files: APPROVED_FILES, required: true }
}
const MAX_FAILED_CHECKS = 2
const TASK_LINE = /^([ \t]*[-*][ \t]+)\[([ xX])\](?=[ \t])/gm
// Both wait for the user and return to previousPhase after the last decision.
const PAUSED_PHASES = ['blocked', 'escalated']
const APPROVAL_BOUND_PHASES = ['implementing', 'reviewing', 'validated']
const APPROVAL_BOUND_EVENTS = ['add_evidence', 'submit_review', 'review_result', 'finish']

export function createState(feature, { maxReviewRounds = DEFAULT_LIMITS.maxReviewRounds, now = new Date().toISOString() } = {}) {
  return {
    version: STATE_VERSION,
    feature,
    phase: 'intake',
    previousPhase: null,
    specRevisions: 0,
    reviewRounds: 0,
    maxReviewRounds,
    approvedAt: null,
    approvedBy: null,
    approvedFiles: null,
    amendments: [],
    evidenceFrom: 0,
    assumptions: [],
    blockers: [],
    evidence: [],
    reviews: [],
    history: [{ at: now, event: 'init', phase: 'intake' }]
  }
}

function fail(code, message, details) {
  throw new RelayError(code, message, details)
}

function openBlockers(state) {
  return state.blockers.filter((b) => b.status === 'open')
}

export function openBlockerCount(state) {
  return openBlockers(state).length
}

/** Evidence since the last requested change. Older entries describe a plan that no longer applies. */
function currentEvidence(state) {
  return (state.evidence || []).slice(state.evidenceFrom)
}

export function hasVerificationEvidence(state) {
  return currentEvidence(state).some(
    (entry) => (entry.kind === 'test' || entry.kind === 'command') && (entry.status === 'pass' || entry.status === 'deviation')
  )
}

export function hasReportEvidence(state) {
  return currentEvidence(state).some((entry) => entry.kind === 'report' && entry.summary)
}

function lastReview(state) {
  // The rounds restart when the plan or the reviewed code changes; earlier reviews no longer count.
  return state.reviewRounds > 0 ? state.reviews.at(-1) : null
}

/** Used-up review rounds: a review that passed, for example before an amendment, does not count. */
function failedReviews(state) {
  return state.reviewRounds > 0 ? state.reviews.slice(-state.reviewRounds).filter((review) => review.verdict === 'needs_fix').length : 0
}

function record(state, event, extra = {}) {
  state.history.push({ at: extra.at, event: event.type, phase: state.phase, ...(extra.note ? { note: extra.note } : {}) })
}

function requirePhase(state, allowed, eventType) {
  if (!allowed.includes(state.phase)) {
    fail(
      'invalid_transition',
      `Event "${eventType}" is not allowed in phase "${state.phase}" (allowed from: ${allowed.join(', ')})`,
      { phase: state.phase, event: eventType, allowed }
    )
  }
}

function requireNoOpenBlockers(state, action) {
  if (openBlockerCount(state) > 0) {
    fail('blocked', `Resolve all open blockers (with decision and rationale) before ${action}`, {
      openBlockers: openBlockers(state)
    })
  }
}

/** The content an approval covers. Ticking a task off is progress, not a change of the plan. */
function approvalText(name, text) {
  const unix = text.replaceAll('\r\n', '\n')
  return name === 'tasks.md' ? unix.replace(TASK_LINE, '$1[ ]') : unix
}

function hash(text) {
  return createHash('sha256').update(text).digest('hex')
}

function fingerprint(documents, files = APPROVED_FILES) {
  return Object.fromEntries(
    files.map((name) => [name, typeof documents[name] === 'string' ? hash(approvalText(name, documents[name])) : null])
  )
}

/** Names the files that differ from a recorded fingerprint. State files of older versions have none. */
function changedFiles(recorded, documents) {
  const current = fingerprint(documents)
  return Object.keys(recorded || {}).filter((name) => recorded[name] !== current[name])
}

function requireApprovedFiles(state, documents) {
  const changed = changedFiles(state.approvedFiles, documents)
  if (changed.length > 0) {
    const way = APPROVAL_BOUND_PHASES.includes(activePhase(state))
      ? 'get the change approved: "state amend" if scope, behavior and data model stay the same, otherwise "state request-changes"'
      : 'run "state request-changes" and get a new approval'
    fail(
      'approval_required',
      `Changed since the approval: ${changed.join(', ')}. Restore the approved content, or ${way}`,
      { changed }
    )
  }
}

/** Stands for one diff: from the approved files to the current ones. */
export function amendmentCode(state, documents) {
  return hash(JSON.stringify([state.approvedFiles, fingerprint(documents)])).slice(0, 12)
}

function requireAmendable(state, documents) {
  requirePhase(state, APPROVAL_BOUND_PHASES, 'amend_approval')
  requirePlanFiles(documents)
  const changed = changedFiles(state.approvedFiles, documents)
  if (changed.length === 0) fail('invalid_transition', 'Nothing to amend: the approved files are unchanged')
  return changed
}

function requirePlanFiles(documents) {
  const missing = APPROVED_FILES.filter((name) => !documents[name]?.trim())
  if (missing.length > 0) fail('files_missing', `Missing or empty: ${missing.join(', ')}`, { missing })
  if (parseTasks(documents['tasks.md']).total === 0) fail('files_missing', 'tasks.md has no checklist tasks ("- [ ] ...")')
}

function failedChecks(state, check) {
  return currentEvidence(state).filter((entry) => entry.check === check && entry.status === 'fail').length
}

/**
 * The last check must have passed for the current files. The exception is a
 * second failure: it opened a blocker, which the user has decided by now.
 */
function requireCurrentCheck(state, check, documents, action) {
  const last = state.evidence.findLast((entry) => entry.check === check)
  if (!last) {
    if (!CHECKS[check].required) return
    fail('check_required', `The ${check} check is due before ${action}: run it with fresh context and record it with "state evidence --kind review --check ${check} --status pass|fail|deviation --summary ..."`, { check })
  }
  if (last.status === 'fail') {
    if (failedChecks(state, check) >= MAX_FAILED_CHECKS) return
    fail('check_required', `The ${check} check failed. Fix the findings and repeat the check once before ${action}`, { check })
  }
  const changed = changedFiles(last.content, documents)
  if (changed.length > 0) {
    fail('check_required', `Changed since the ${check} check: ${changed.join(', ')}. Repeat the check before ${action}`, { check, changed })
  }
}

function openBlocker(state, kind, reason, now) {
  if (!PAUSED_PHASES.includes(state.phase)) state.previousPhase = state.phase
  state.phase = 'blocked'
  const blocker = {
    id: `B${state.blockers.length + 1}`,
    kind,
    reason,
    status: 'open',
    decision: '',
    rationale: '',
    at: now
  }
  state.blockers.push(blocker)
  return blocker
}

/** Stops the run until the user decides; the blocker holds the reason and later the decision. */
function escalate(state, reason, now) {
  const blocker = openBlocker(state, 'escalation', reason, now)
  state.phase = 'escalated'
  return blocker
}

/** The phase a run is in, or was in when it paused. */
function activePhase(state) {
  return PAUSED_PHASES.includes(state.phase) ? state.previousPhase : state.phase
}

export function parseTasks(markdown) {
  if (typeof markdown !== 'string') return { provided: false, total: 0, checked: 0, unchecked: 0 }
  let checked = 0
  let unchecked = 0
  for (const [, , mark] of markdown.matchAll(TASK_LINE)) {
    if (mark === ' ') unchecked += 1
    else checked += 1
  }
  return { provided: true, total: checked + unchecked, checked, unchecked }
}

/**
 * Definition-of-Done checklist: approved files unchanged, all Spec Kit tasks
 * checked, verification evidence (test/command pass or documented deviation),
 * independent review pass, final report evidence, pull request (or documented
 * deviation) and no open blockers.
 */
export function evaluateDefinitionOfDone(state, { documents = {} } = {}) {
  const tasks = parseTasks(documents['tasks.md'])
  const changed = changedFiles(state.approvedFiles, documents)
  const pullRequest = currentEvidence(state).findLast((entry) => entry.kind === 'pull-request')
  const review = lastReview(state)
  // Back in the build, for example after an amendment, a passed review did not see the final state.
  const reviewDue = review?.verdict === 'pass' && !['validated', 'done'].includes(activePhase(state))
  const checks = [
    {
      id: 'approval_current',
      ok: Boolean(state.approvedAt) && changed.length === 0,
      detail: !state.approvedAt
        ? 'spec and plan are not approved'
        : changed.length > 0
          ? `changed since the approval: ${changed.join(', ')}`
          : `approved by ${state.approvedBy}`
    },
    {
      id: 'tasks_complete',
      ok: tasks.provided && tasks.total > 0 && tasks.unchecked === 0,
      detail: !tasks.provided
        ? 'tasks.md content not provided'
        : tasks.total === 0
          ? 'no checklist tasks found in tasks.md'
          : `${tasks.checked}/${tasks.total} tasks checked, ${tasks.unchecked} open`
    },
    {
      id: 'verification_evidence',
      ok: hasVerificationEvidence(state),
      detail: 'needs at least one test/command evidence entry with status pass or deviation'
    },
    {
      id: 'independent_review',
      ok: Boolean(review) && review.verdict === 'pass' && !reviewDue,
      detail: reviewDue ? 'a new review of the final state is due' : review ? `last review verdict: ${review.verdict}` : 'no review recorded'
    },
    {
      id: 'report_recorded',
      ok: hasReportEvidence(state),
      detail: 'needs evidence kind "report" with the final report summary'
    },
    {
      id: 'pull_request',
      ok: Boolean(pullRequest),
      detail: pullRequest
        ? pullRequest.url || `none, because: ${pullRequest.summary}`
        : 'needs evidence kind "pull-request" with the link, or status deviation with the reason why there is none'
    },
    {
      id: 'no_open_blockers',
      ok: openBlockerCount(state) === 0,
      detail: `${openBlockerCount(state)} open blocker(s)`
    }
  ]
  return { ok: checks.every((check) => check.ok), checks, tasks }
}

/** Brings a state file of an older version up to date. Changes and returns the given state. */
export function upgradeState(state, now = new Date().toISOString()) {
  for (const list of ['evidence', 'blockers', 'assumptions', 'reviews', 'amendments']) {
    if (!Array.isArray(state[list])) state[list] = []
  }
  // An escalation used to be final: no blocker to resolve and no phase to return to.
  if (state.phase === 'escalated' && !state.blockers.some((blocker) => blocker.kind === 'escalation')) {
    const last = state.history.at(-1)
    state.phase =
      last?.event === 'review_result'
        ? 'implementing'
        : state.previousPhase || state.history.findLast((entry) => !PAUSED_PHASES.includes(entry.phase))?.phase || 'intake'
    escalate(state, last?.note || 'escalated by workflow', last?.at || now)
  }
  // The approval used to cover only the spec and came before the plan. A running
  // build keeps it; before the build, spec and plan are approved together.
  for (const key of ['phase', 'previousPhase']) {
    if (state[key] === 'spec_approved') state[key] = 'spec_draft'
  }
  if (!state.approvedFiles && ['spec_draft', 'planned'].includes(activePhase(state))) {
    state.approvedAt = null
    state.approvedBy = null
  }
  return state
}

/**
 * Pure state machine transition. Returns a new state plus a small result object
 * describing what the caller should do next. "documents" holds the current text
 * of spec.md, plan.md and tasks.md (see readDocuments).
 */
export function transition(previousState, event, { now = new Date().toISOString(), documents = {} } = {}) {
  if (!event || typeof event.type !== 'string') {
    fail('invalid_event', 'Event needs a "type" string')
  }
  if (!EVENTS.includes(event.type)) {
    fail('invalid_event', `Unknown event "${event.type}". Available: ${EVENTS.join(', ')}`)
  }
  const state = structuredClone(previousState)
  const payload = event.payload || {}
  let result = { event: event.type }

  if (state.phase === 'done') {
    fail('invalid_transition', 'Workflow is already finished', { phase: state.phase, event: event.type })
  }
  if (state.phase === 'escalated' && event.type !== 'resolve_blocker') {
    fail('invalid_transition', 'Workflow is escalated: ask the user, then record their decision with "state resolve-blocker"', {
      phase: state.phase,
      event: event.type
    })
  }

  if (APPROVAL_BOUND_PHASES.includes(activePhase(state)) && APPROVAL_BOUND_EVENTS.includes(event.type)) {
    requireApprovedFiles(state, documents)
  }

  switch (event.type) {
    case 'spec_draft': {
      requirePhase(state, ['intake'], event.type)
      state.phase = 'spec_draft'
      result.next = 'run the spec check if the spec is large or risky, then create plan and tasks and run plan_ready'
      break
    }
    case 'request_changes': {
      requirePhase(state, ['spec_draft', 'planned', ...APPROVAL_BOUND_PHASES], event.type)
      state.phase = 'spec_draft'
      state.specRevisions += 1
      state.reviewRounds = 0
      state.approvedAt = null
      state.approvedBy = null
      state.approvedFiles = null
      state.evidenceFrom = state.evidence.length
      result.next = 'revise the spec or the plan, then plan_ready, plan check and a new approval'
      break
    }
    case 'plan_ready': {
      requireNoOpenBlockers(state, 'finishing the plan')
      requirePhase(state, ['spec_draft'], event.type)
      requirePlanFiles(documents)
      requireCurrentCheck(state, 'spec', documents, 'finishing the plan')
      state.phase = 'planned'
      result.next = 'run the plan check, record it as evidence, then present spec and plan together for approval'
      break
    }
    case 'approve_spec': {
      requireNoOpenBlockers(state, 'the approval')
      requirePhase(state, ['planned'], event.type)
      requirePlanFiles(documents)
      for (const check of Object.keys(CHECKS)) requireCurrentCheck(state, check, documents, 'the approval')
      state.approvedAt = now
      state.approvedBy = payload.by || 'user'
      state.approvedFiles = fingerprint(documents)
      result.next = 'start_implementation, then work on without asking until the pull request is open'
      break
    }
    case 'amend_approval': {
      const files = requireAmendable(state, documents)
      const by = typeof payload.by === 'string' ? payload.by.trim() : ''
      const reason = typeof payload.reason === 'string' ? payload.reason.trim() : ''
      if (!by) fail('invalid_payload', 'amend_approval needs "by": the name of the person who approved the diff')
      if (!reason) fail('invalid_payload', 'amend_approval needs a non-empty "reason"')
      if (payload.confirm !== amendmentCode(state, documents)) {
        fail('confirmation_required', 'The code does not belong to the current files. Run "state amend" without options, show the user this diff and use its code')
      }
      state.approvedFiles = fingerprint(documents)
      state.amendments.push({ at: now, by, reason, files })
      // Evidence and review rounds stay, but the final review has to see these files.
      state.phase = 'implementing'
      result.next = 'finish the tasks, then submit_review: the independent review must cover the amended files'
      break
    }
    case 'start_implementation': {
      // From "validated": the code has to change once more, for example because CI fails.
      const reopened = state.phase === 'validated'
      if (!state.approvedAt) {
        fail('approval_required', 'Implementation requires the explicit approval of spec and plan first', { phase: state.phase })
      }
      requireNoOpenBlockers(state, 'starting implementation')
      requirePhase(state, ['planned', 'validated'], event.type)
      requireApprovedFiles(state, documents)
      if (!reopened) requireCurrentCheck(state, 'plan', documents, 'starting implementation')
      state.phase = 'implementing'
      if (reopened) state.reviewRounds = 0
      result.next = 'coordinator implements tasks with the cheap model and records evidence'
      break
    }
    case 'add_assumption': {
      const text = typeof payload.text === 'string' ? payload.text.trim() : ''
      if (!text) fail('invalid_payload', 'add_assumption needs a non-empty "text"')
      const assumption = { text, kind: payload.kind || 'assumption', at: now }
      state.assumptions.push(assumption)
      result.assumption = assumption
      break
    }
    case 'add_evidence': {
      const kind = payload.kind
      if (!EVIDENCE_KINDS.includes(kind)) {
        fail('invalid_payload', `Evidence kind must be one of: ${EVIDENCE_KINDS.join(', ')}`, { kind })
      }
      const summary = typeof payload.summary === 'string' ? payload.summary.trim() : ''
      if (!summary) fail('invalid_payload', 'add_evidence needs a non-empty "summary"')
      const entry = { id: `E${state.evidence.length + 1}`, kind, summary, at: now }
      if (payload.check !== undefined) {
        const { check, status } = payload
        if (kind !== 'review' || !Object.hasOwn(CHECKS, check) || !EVIDENCE_STATUSES.includes(status)) {
          fail('invalid_payload', `A check needs kind "review", "check" one of: ${Object.keys(CHECKS).join(', ')} and "status" one of: ${EVIDENCE_STATUSES.join(', ')}`)
        }
        // The questions a check raises may already have blocked its phase.
        if (state.phase !== 'blocked' || !CHECKS[check].phases.includes(state.previousPhase)) {
          requirePhase(state, CHECKS[check].phases, `${check} check`)
        }
        const failed = failedChecks(state, check)
        if (failed >= MAX_FAILED_CHECKS) {
          fail('check_limit', `The ${check} check already failed ${MAX_FAILED_CHECKS} times; the user decides how to continue. Their change starts with "state request-changes"`, { check })
        }
        entry.check = check
        entry.status = status
        entry.content = fingerprint(documents, CHECKS[check].files)
        if (status === 'fail' && failed + 1 === MAX_FAILED_CHECKS) {
          result.blocker = openBlocker(state, 'product', `${check} check failed twice: ${summary}`, now)
          result.next = 'ask the user how to continue, then resolve_blocker'
        }
      } else if (kind === 'review' && payload.status !== undefined) {
        fail('invalid_payload', 'A status on review evidence needs "check" (spec or plan)')
      }
      if (kind === 'test' || kind === 'command') {
        for (const field of ['command', 'result']) {
          if (typeof payload[field] !== 'string' || !payload[field].trim()) {
            fail('invalid_payload', `Evidence kind "${kind}" needs a non-empty "${field}"`)
          }
        }
        if (!EVIDENCE_STATUSES.includes(payload.status)) {
          fail('invalid_payload', `Evidence kind "${kind}" needs "status" one of: ${EVIDENCE_STATUSES.join(', ')}`)
        }
        entry.command = payload.command.trim()
        entry.result = payload.result.trim()
        entry.status = payload.status
      } else if (kind === 'file' || kind === 'diff') {
        const files = Array.isArray(payload.files)
          ? payload.files
          : typeof payload.files === 'string'
            ? payload.files.split(',').map((item) => item.trim()).filter(Boolean)
            : []
        const normalized = files.map((item) => String(item).trim()).filter(Boolean)
        if (normalized.length === 0) {
          fail('invalid_payload', `Evidence kind "${kind}" needs non-empty "files"`)
        }
        entry.files = normalized
      } else if (kind === 'pull-request') {
        requirePhase(state, ['validated'], 'pull-request evidence')
        const { url, status } = payload
        const isLink = typeof url === 'string' && /^https?:\/\/[^\s/]+\/\S+$/.test(url)
        if (isLink && status === undefined) entry.url = url
        else if (url === undefined && status === 'deviation') entry.status = status
        else fail('invalid_payload', 'Pull request evidence needs "url" with the link. Only if none is possible: status "deviation" and the reason as "summary"')
      } else if (typeof payload.path === 'string' && payload.path.trim()) {
        entry.path = payload.path.trim()
      }
      state.evidence.push(entry)
      result.evidence = entry
      break
    }
    case 'submit_review': {
      requirePhase(state, ['implementing'], event.type)
      const reviewable = currentEvidence(state).some((entry) => ['test', 'command', 'file', 'diff'].includes(entry.kind))
      if (!reviewable) {
        fail('evidence_required', 'Record at least one test, command, file or diff evidence entry before submitting for review', {
          phase: state.phase
        })
      }
      state.phase = 'reviewing'
      result.next = 'reviewer checks the actual implementation and evidence, then returns verdict'
      break
    }
    case 'review_result': {
      requirePhase(state, ['reviewing'], event.type)
      const verdict = payload.verdict
      if (verdict !== 'pass' && verdict !== 'needs_fix') {
        fail('invalid_payload', 'review_result needs verdict "pass" or "needs_fix"', { verdict })
      }
      const note = typeof payload.note === 'string' ? payload.note.trim() : ''
      if (verdict === 'needs_fix' && !note) {
        fail('invalid_payload', 'needs_fix review needs concrete file-related findings in "note"')
      }
      if (verdict === 'pass' && !hasVerificationEvidence(state)) {
        fail('evidence_required', 'A pass verdict needs at least one test/command evidence entry with status pass or deviation')
      }
      state.reviewRounds += 1
      const round = state.reviewRounds
      state.reviews.push({ round, verdict, note, at: now })
      if (verdict === 'pass') {
        state.phase = 'validated'
        result.action = 'validated'
        result.next = 'open the pull request, record it and the report as evidence, then state finish; never merge'
      } else if (failedReviews(state) >= state.maxReviewRounds) {
        state.phase = 'implementing'
        result.blocker = escalate(state, `No pass in review #${state.reviews.length}: ${note}`, now)
        result.action = 'escalated'
        result.next = 'review rounds exhausted; show the user the findings, then resolve_blocker with their decision'
      } else {
        state.phase = 'implementing'
        result.action = 'fix'
        result.next = 'implementer fixes findings, records evidence, then submit_review again'
      }
      result.round = round
      result.verdict = verdict
      break
    }
    case 'resolve_blocker': {
      requirePhase(state, PAUSED_PHASES, event.type)
      const decision = typeof payload.decision === 'string' ? payload.decision.trim() : ''
      const rationale = typeof payload.rationale === 'string' ? payload.rationale.trim() : ''
      if (!decision) fail('invalid_payload', 'resolve_blocker needs a non-empty "decision"')
      if (!rationale) fail('invalid_payload', 'resolve_blocker needs a non-empty "rationale"')
      const open = openBlockers(state)
      if (open.length === 0) fail('invalid_transition', 'No open blockers to resolve', { phase: state.phase })
      let blocker
      if (payload.id) {
        blocker = open.find((item) => item.id === payload.id)
        if (!blocker) {
          fail('invalid_payload', `Open blocker "${payload.id}" not found`, { open: open.map((item) => item.id) })
        }
      } else if (open.length > 1) {
        fail('invalid_payload', 'Multiple open blockers; pass "id" to resolve one', { open: open.map((item) => item.id) })
      } else {
        blocker = open[0]
      }
      blocker.status = 'resolved'
      blocker.decision = decision
      blocker.rationale = rationale
      blocker.resolvedAt = now
      const remaining = openBlockerCount(state)
      result.blocker = blocker
      result.remainingOpenBlockers = remaining
      if (remaining === 0) {
        state.phase = state.previousPhase || 'intake'
        // The review rounds were used up; the user's decision allows new ones.
        if (state.phase === 'implementing' && failedReviews(state) >= state.maxReviewRounds) state.reviewRounds = 0
        state.previousPhase = null
        result.resumed = true
        result.next = `blocker resolved; continue from ${state.phase}`
      } else {
        if (!openBlockers(state).some((item) => item.kind === 'escalation')) state.phase = 'blocked'
        result.resumed = false
        result.next = 'resolve the remaining open blockers with decision and rationale'
      }
      break
    }
    case 'block': {
      const reason = typeof payload.reason === 'string' ? payload.reason.trim() : ''
      const kind = payload.kind || 'product'
      if (!reason) fail('invalid_payload', 'block needs a non-empty "reason"')
      if (!BLOCKER_KINDS.includes(kind)) {
        fail('invalid_payload', `block kind must be one of: ${BLOCKER_KINDS.join(', ')}`, { kind })
      }
      if (kind === 'technical') {
        const assumption = { text: reason, kind: 'technical-default', at: now }
        state.assumptions.push(assumption)
        result.blocked = false
        result.assumption = assumption
        result.next = 'continue with the noted default assumption'
      } else {
        result.blocked = true
        result.blocker = openBlocker(state, kind, reason, now)
        result.next = 'ask the user to resolve the blocker with decision and rationale, then resolve_blocker'
      }
      break
    }
    case 'finish': {
      requirePhase(state, ['validated'], event.type)
      const dod = evaluateDefinitionOfDone(state, { documents })
      result.dod = dod
      if (!dod.ok) {
        const missing = dod.checks.filter((check) => !check.ok).map((check) => `${check.id}: ${check.detail}`)
        fail('dod_incomplete', `Definition of Done is not complete: ${missing.join('; ')}`, { checks: dod.checks })
      }
      state.phase = 'done'
      result.action = 'done'
      result.next = 'push the final state files to the pull request, then send the final report; merging is up to the user'
      break
    }
    case 'escalate': {
      const reason = typeof payload.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : 'escalated by workflow'
      result.blocker = escalate(state, reason, now)
      result.reason = reason
      result.next = 'report the concrete blocker to the user, then resolve_blocker with their decision'
      break
    }
    default:
      fail('invalid_event', `Unhandled event "${event.type}"`)
  }

  record(state, event, { at: now, note: payload.note || payload.reason || payload.text || payload.summary || '' })
  return { state, result }
}

export function statePath(featureDir) {
  return path.join(featureDir, 'state.json')
}

export function blockersPath(featureDir) {
  return path.join(featureDir, 'blockers.md')
}

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

export function renderBlockersMarkdown(state) {
  const lines = [
    `# Blockers — ${state.feature}`,
    '',
    'Mirrored from `state.json` by the relay CLI. Status is `open` or `resolved`; resolving a blocker requires a decision and a rationale.',
    '',
    '| ID | Kind | Status | Reason | Decision | Rationale | Opened | Resolved |',
    '|---|---|---|---|---|---|---|---|'
  ]
  if (state.blockers.length === 0) {
    lines.push('| — | — | none | — | — | — | — | — |')
  } else {
    for (const blocker of state.blockers) {
      lines.push(
        `| ${escapeCell(blocker.id)} | ${escapeCell(blocker.kind)} | ${escapeCell(blocker.status)} | ${escapeCell(blocker.reason)} | ${escapeCell(blocker.decision)} | ${escapeCell(blocker.rationale)} | ${escapeCell(blocker.at)} | ${escapeCell(blocker.resolvedAt || '')} |`
      )
    }
  }
  if (state.assumptions.length > 0) {
    lines.push('', '## Recorded assumptions (technical, reversible defaults)', '', '| Kind | Assumption | Recorded |', '|---|---|---|')
    for (const assumption of state.assumptions) {
      lines.push(`| ${escapeCell(assumption.kind)} | ${escapeCell(assumption.text)} | ${escapeCell(assumption.at)} |`)
    }
  }
  return lines.join('\n') + '\n'
}

export function writeBlockersFile(featureDir, state) {
  fs.mkdirSync(featureDir, { recursive: true })
  const file = blockersPath(featureDir)
  fs.writeFileSync(file, renderBlockersMarkdown(state), 'utf8')
  return file
}

/** Reads the files the approval covers; a missing file is null. */
export function readDocuments(featureDir, tasksFile = path.join(featureDir, 'tasks.md')) {
  return Object.fromEntries(
    APPROVED_FILES.map((name) => {
      const file = name === 'tasks.md' ? tasksFile : path.join(featureDir, name)
      return [name, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null]
    })
  )
}

/** The approved text of a file from the git history; state.json only keeps its hash. */
function approvedText(featureDir, name, approvedHash) {
  const git = (...args) => spawnSync('git', args, { cwd: featureDir, encoding: 'utf8' }).stdout || ''
  for (const commit of git('log', '--format=%H', '--', name).split('\n').filter(Boolean)) {
    const text = approvalText(name, git('show', `${commit}:./${name}`))
    if (hash(text) === approvedHash) return text
  }
  return fail('approved_text_missing', `The approved ${name} is not in the git history of this branch, so there is no diff to show. Restore it, or use "state request-changes"`, { file: name })
}

/** What the user has to confirm for "state amend": the diff to the approved files and its code. Changes nothing. */
export function previewAmendment(featureDir, state, documents) {
  const changed = requireAmendable(state, documents)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-relay-amend-'))
  try {
    for (const side of ['approved', 'current']) fs.mkdirSync(path.join(dir, side))
    for (const name of changed) {
      fs.writeFileSync(path.join(dir, 'approved', name), approvedText(featureDir, name, state.approvedFiles[name]))
      fs.writeFileSync(path.join(dir, 'current', name), approvalText(name, documents[name]))
    }
    const { stdout } = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--text', 'approved', 'current'], { cwd: dir, encoding: 'utf8' })
    if (!stdout) fail('diff_failed', 'git could not show the diff, so there is nothing the user could confirm')
    return { changed, diff: stdout, confirm: amendmentCode(state, documents) }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function loadState(featureDir) {
  const file = statePath(featureDir)
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new RelayError('state_missing', `No relay state at ${file}. Run "relay state init ${featureDir}" first.`)
    }
    throw err
  }
  let state
  try {
    state = JSON.parse(raw)
  } catch (err) {
    throw new RelayError('state_invalid', `Invalid JSON in ${file}: ${err.message}`)
  }
  return upgradeState(state)
}

export function saveState(featureDir, state) {
  fs.mkdirSync(featureDir, { recursive: true })
  const file = statePath(featureDir)
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n', 'utf8')
  writeBlockersFile(featureDir, state)
  return file
}

export function stateStatus(state) {
  return {
    feature: state.feature,
    phase: state.phase,
    previousPhase: state.previousPhase,
    specRevisions: state.specRevisions,
    reviewRounds: state.reviewRounds,
    maxReviewRounds: state.maxReviewRounds,
    approvedAt: state.approvedAt,
    approvedBy: state.approvedBy,
    amendments: state.amendments,
    openBlockers: openBlockerCount(state),
    blockers: state.blockers,
    assumptions: state.assumptions.length,
    evidenceCount: state.evidence ? state.evidence.length : 0,
    hasVerificationEvidence: hasVerificationEvidence(state),
    hasReportEvidence: hasReportEvidence(state),
    reviews: state.reviews
  }
}

export function describeState(state) {
  const lines = [
    `Feature: ${state.feature}`,
    `Phase: ${state.phase}${state.previousPhase ? ` (paused from ${state.previousPhase})` : ''}`,
    `Spec revisions: ${state.specRevisions} | Review rounds: ${state.reviewRounds}/${state.maxReviewRounds}`,
    `Approved: ${state.approvedAt ? `${state.approvedAt} by ${state.approvedBy}` : 'no'}`,
    `Open blockers: ${openBlockerCount(state)} | Assumptions: ${state.assumptions.length} | Evidence: ${state.evidence ? state.evidence.length : 0}`,
    `Verification evidence: ${hasVerificationEvidence(state) ? 'yes' : 'no'} | Report evidence: ${hasReportEvidence(state) ? 'yes' : 'no'}`
  ]
  for (const amendment of state.amendments.filter((entry) => state.approvedAt && entry.at >= state.approvedAt)) {
    lines.push(`  amended by ${amendment.by}: ${amendment.files.join(', ')} (${amendment.reason})`)
  }
  for (const blocker of state.blockers) {
    lines.push(
      `  [${blocker.status}] ${blocker.id} ${blocker.kind}: ${blocker.reason}${blocker.decision ? ` -> decision: ${blocker.decision} (${blocker.rationale})` : ''}`
    )
  }
  for (const assumption of state.assumptions) {
    lines.push(`  assumption (${assumption.kind}): ${assumption.text}`)
  }
  for (const entry of state.evidence || []) {
    lines.push(`  evidence ${entry.id} [${entry.kind}${entry.check ? `:${entry.check}` : ''}${entry.status ? `/${entry.status}` : ''}]: ${entry.summary}${entry.url ? ` ${entry.url}` : ''}`)
  }
  for (const [index, review] of state.reviews.entries()) {
    lines.push(`  review #${index + 1}: ${review.verdict}${review.note ? ` - ${review.note}` : ''}`)
  }
  return lines.join('\n')
}
