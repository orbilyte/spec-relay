// `orca plugin check` renders one scenario per entry with the worker on a fresh host.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  fresh: {},
  storedConfig: {
    storage: {
      config: {
        version: 1,
        preset: 'claude',
        harness: 'auto',
        roles: {
          planner: { harness: 'claude', model: 'claude-opus-5-5', reasoning: 'high' },
          reviewer: { harness: 'claude', model: 'claude-opus-5-5', reasoning: 'high' },
          implementer: { harness: 'claude', model: 'claude-sonnet-5-5', reasoning: 'high' },
          coordinator: { harness: 'claude', model: 'claude-sonnet-5-5', reasoning: 'high' }
        },
        limits: { maxReviewRounds: 2 }
      }
    }
  }
})
