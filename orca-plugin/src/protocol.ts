export type RelayRole = 'planner' | 'implementer' | 'reviewer' | 'coordinator'

export interface RoleAssignment {
  harness: string
  model: string
  reasoning: string
}

export interface RelayConfig {
  version: 1
  preset: string
  /** auto | claude | codex | opencode | orca — execution host selection. */
  harness?: string
  roles: Record<RelayRole, RoleAssignment>
  limits: {
    maxReviewRounds: number
    maxTaskMinutes?: number
  }
}

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Reads the config from disk, then plugin storage, then the built-in default. */
    'config.load': {
      output: { config: RelayConfig; source: 'file' | 'storage' | 'default'; path: string }
    }
    /** Stores the config in plugin storage and writes the shared config file. */
    'config.save': {
      input: { config: RelayConfig }
      output: { saved: boolean; path: string; config: RelayConfig; error?: string }
    }
  }
}
