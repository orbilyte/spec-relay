import fs from 'node:fs'
import path from 'node:path'
import { RelayError } from './errors.mjs'
import { DEFAULT_LIMITS } from './presets.mjs'

export const STATE_VERSION = 1

export const PHASES = [
  'intake',
  'spec_draft',
  'spec_approved',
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
const EVIDENCE_KINDS = ['file', 'command', 'test', 'diff', 'review', 'report']
const EVIDENCE_STATUSES = ['pass', 'fail', 'deviation']
// Fresh-context checks, recorded as review evidence in the phase they guard.
const CHECK_PHASES = { spec: 'spec_draft', plan: 'planned' }
const MAX_CHECK_RUNS = 2
const TERMINAL_PHASES = new Set(['done', 'escalated'])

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

export function hasVerificationEvidence(state) {
  return (state.evidence || []).some(
    (entry) => (entry.kind === 'test' || entry.kind === 'command') && (entry.status === 'pass' || entry.status === 'deviation')
  )
}

export function hasReportEvidence(state) {
  return (state.evidence || []).some((entry) => entry.kind === 'report' && entry.summary)
}

function lastReview(state) {
  return state.reviews && state.reviews.length > 0 ? state.reviews[state.reviews.length - 1] : null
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

function checkRuns(state, check) {
  return state.evidence.filter((entry) => entry.check === check)
}

/** A failed first run must be repeated. A failed last run opened a blocker, which the user has decided by now. */
function requireNoFailedCheck(state, check, action) {
  const runs = checkRuns(state, check)
  if (runs.at(-1)?.status === 'fail' && runs.length < MAX_CHECK_RUNS) {
    fail('check_required', `The ${check} check failed. Fix the findings and repeat the check once before ${action}`, { check })
  }
}

function openBlocker(state, kind, reason, now) {
  if (state.phase !== 'blocked') state.previousPhase = state.phase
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

export function parseTasks(markdown) {
  if (typeof markdown !== 'string') return { provided: false, total: 0, checked: 0, unchecked: 0 }
  let checked = 0
  let unchecked = 0
  for (const line of markdown.split('\n')) {
    const match = /^\s*[-*]\s+\[( |x|X)\]\s+/.exec(line)
    if (!match) continue
    if (match[1].toLowerCase() === 'x') checked += 1
    else unchecked += 1
  }
  return { provided: true, total: checked + unchecked, checked, unchecked }
}

/**
 * Definition-of-Done checklist: all Spec Kit tasks checked, verification
 * evidence (test/command pass or documented deviation), independent review
 * pass, final report evidence and no open blockers.
 */
export function evaluateDefinitionOfDone(state, { tasksMarkdown } = {}) {
  const tasks = parseTasks(tasksMarkdown)
  const review = lastReview(state)
  const checks = [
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
      ok: Boolean(review) && review.verdict === 'pass',
      detail: review ? `last review verdict: ${review.verdict}` : 'no review recorded'
    },
    {
      id: 'report_recorded',
      ok: hasReportEvidence(state),
      detail: 'needs evidence kind "report" with the final report summary'
    },
    {
      id: 'no_open_blockers',
      ok: openBlockerCount(state) === 0,
      detail: `${openBlockerCount(state)} open blocker(s)`
    }
  ]
  return { ok: checks.every((check) => check.ok), checks, tasks }
}

/**
 * Pure state machine transition. Returns a new state plus a small result object
 * describing what the caller should do next.
 */
export function transition(previousState, event, { now = new Date().toISOString() } = {}) {
  if (!event || typeof event.type !== 'string') {
    fail('invalid_event', 'Event needs a "type" string')
  }
  if (!EVENTS.includes(event.type)) {
    fail('invalid_event', `Unknown event "${event.type}". Available: ${EVENTS.join(', ')}`)
  }
  const state = structuredClone(previousState)
  if (!Array.isArray(state.evidence)) state.evidence = []
  if (!Array.isArray(state.blockers)) state.blockers = []
  if (!Array.isArray(state.assumptions)) state.assumptions = []
  if (!Array.isArray(state.reviews)) state.reviews = []
  const payload = event.payload || {}
  let result = { event: event.type }

  if (TERMINAL_PHASES.has(state.phase)) {
    fail('invalid_transition', `Workflow is already finished in phase "${state.phase}"`, { phase: state.phase, event: event.type })
  }

  switch (event.type) {
    case 'spec_draft': {
      requirePhase(state, ['intake'], event.type)
      state.phase = 'spec_draft'
      result.next = 'run the spec check if the spec is large or risky, then present the spec for explicit approval'
      break
    }
    case 'request_changes': {
      requirePhase(state, ['spec_draft'], event.type)
      state.specRevisions += 1
      result.next = 'revise spec and present again'
      break
    }
    case 'approve_spec': {
      requireNoOpenBlockers(state, 'approving the spec')
      requirePhase(state, ['spec_draft'], event.type)
      requireNoFailedCheck(state, 'spec', 'approving the spec')
      state.phase = 'spec_approved'
      state.approvedAt = now
      state.approvedBy = payload.by || 'user'
      result.next = 'create plan and tasks, then implement'
      break
    }
    case 'plan_ready': {
      requireNoOpenBlockers(state, 'creating the implementation plan')
      requirePhase(state, ['spec_approved'], event.type)
      state.phase = 'planned'
      result.next = 'run the plan check, record it as evidence, then start implementation'
      break
    }
    case 'start_implementation': {
      if (!state.approvedAt) {
        fail('approval_required', 'Implementation requires explicit spec approval first', { phase: state.phase })
      }
      requireNoOpenBlockers(state, 'starting implementation')
      requirePhase(state, ['planned'], event.type)
      if (checkRuns(state, 'plan').length === 0) {
        fail('check_required', 'Implementation needs the plan check first: run it with fresh context and record it with "state evidence --kind review --check plan --status pass|fail|deviation --summary ..."', { check: 'plan' })
      }
      requireNoFailedCheck(state, 'plan', 'starting implementation')
      state.phase = 'implementing'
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
        if (kind !== 'review' || !Object.hasOwn(CHECK_PHASES, check) || !EVIDENCE_STATUSES.includes(status)) {
          fail('invalid_payload', `A check needs kind "review", "check" one of: ${Object.keys(CHECK_PHASES).join(', ')} and "status" one of: ${EVIDENCE_STATUSES.join(', ')}`)
        }
        // The questions a check raises may already have blocked its phase.
        if (state.phase !== 'blocked' || state.previousPhase !== CHECK_PHASES[check]) {
          requirePhase(state, [CHECK_PHASES[check]], `${check} check`)
        }
        const run = checkRuns(state, check).length + 1
        if (run > MAX_CHECK_RUNS) {
          fail('check_limit', `The ${check} check already ran ${MAX_CHECK_RUNS} times; the user decides how to continue`, { check })
        }
        entry.check = check
        entry.status = status
        if (status === 'fail' && run === MAX_CHECK_RUNS) {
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
      } else if (typeof payload.path === 'string' && payload.path.trim()) {
        entry.path = payload.path.trim()
      }
      state.evidence.push(entry)
      result.evidence = entry
      break
    }
    case 'submit_review': {
      requirePhase(state, ['implementing'], event.type)
      const reviewable = state.evidence.some((entry) => ['test', 'command', 'file', 'diff'].includes(entry.kind))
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
        result.next = 'record report evidence, run state dod, then state finish with tasks.md'
      } else if (round >= state.maxReviewRounds) {
        state.phase = 'escalated'
        result.action = 'escalated'
        result.next = 'review rounds exhausted; escalate to the user with concrete findings'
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
      requirePhase(state, ['blocked'], event.type)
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
        state.previousPhase = null
        result.resumed = true
        result.next = `blocker resolved; continue from ${state.phase}`
      } else {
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
      const dod = evaluateDefinitionOfDone(state, { tasksMarkdown: payload.tasksMarkdown })
      result.dod = dod
      if (!dod.ok) {
        const missing = dod.checks.filter((check) => !check.ok).map((check) => `${check.id}: ${check.detail}`)
        fail('dod_incomplete', `Definition of Done is not complete: ${missing.join('; ')}`, { checks: dod.checks })
      }
      state.phase = 'done'
      result.action = 'done'
      result.next = 'write the final report with result, evidence, assumptions, open points and reviewer verdict'
      break
    }
    case 'escalate': {
      const reason = typeof payload.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : 'escalated by workflow'
      state.phase = 'escalated'
      result.reason = reason
      result.next = 'report the concrete blocker to the user'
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
  try {
    return JSON.parse(raw)
  } catch (err) {
    throw new RelayError('state_invalid', `Invalid JSON in ${file}: ${err.message}`)
  }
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
  for (const blocker of state.blockers) {
    lines.push(
      `  [${blocker.status}] ${blocker.id} ${blocker.kind}: ${blocker.reason}${blocker.decision ? ` -> decision: ${blocker.decision} (${blocker.rationale})` : ''}`
    )
  }
  for (const assumption of state.assumptions) {
    lines.push(`  assumption (${assumption.kind}): ${assumption.text}`)
  }
  for (const entry of state.evidence || []) {
    lines.push(`  evidence ${entry.id} [${entry.kind}${entry.check ? `:${entry.check}` : ''}${entry.status ? `/${entry.status}` : ''}]: ${entry.summary}`)
  }
  for (const review of state.reviews) {
    lines.push(`  review #${review.round}: ${review.verdict}${review.note ? ` - ${review.note}` : ''}`)
  }
  return lines.join('\n')
}
