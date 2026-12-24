// Spec Relay Orca plugin worker.
// It owns reading and writing the shared config file that the skill's
// scripts/relay.mjs reads (~/.config/spec-relay/config.json, overridable
// with SPEC_RELAY_CONFIG or XDG_CONFIG_HOME). The worker runs with Node
// access, so it writes the file directly; the panel also offers "Save JSON as"
// through Orca's files.saveAs as a fallback.
import type { OrcaWorkerApi } from 'orca/worker'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { DEFAULT_CONFIG, cloneConfig, hasSupportedReasoning, isValidConfig, normalizeConfig } from './models'
import type { RelayConfig } from './protocol'

const STORAGE_KEY = 'config'

export function resolveConfigPath(env: Record<string, string | undefined> = process.env): string {
  if (env.SPEC_RELAY_CONFIG) return path.resolve(env.SPEC_RELAY_CONFIG)
  const xdg = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'spec-relay', 'config.json')
}

function readFileConfig(file: string): RelayConfig | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return isValidConfig(parsed) ? normalizeConfig(parsed) : null
  } catch {
    return null
  }
}

async function readStoredConfig(orca: OrcaWorkerApi): Promise<RelayConfig | null> {
  const value = await orca.storage.get(STORAGE_KEY)
  return isValidConfig(value) ? normalizeConfig(value) : null
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('config.load', async () => {
    const file = resolveConfigPath()
    const fromFile = readFileConfig(file)
    if (fromFile) return { config: fromFile, source: 'file' as const, path: file }
    const stored = await readStoredConfig(orca)
    if (stored) return { config: stored, source: 'storage' as const, path: file }
    return { config: cloneConfig(DEFAULT_CONFIG), source: 'default' as const, path: file }
  })

  orca.panels.handle('config.save', async ({ config }) => {
    if (!isValidConfig(config) || !hasSupportedReasoning(config)) {
      const err = new Error('Config needs version 1, a preset, all four roles with harness/model and a reasoning level the model supports, and limits.maxReviewRounds') as Error & { code?: string }
      err.code = 'invalid_config'
      throw err
    }
    const normalized = normalizeConfig(config)
    await orca.storage.set(STORAGE_KEY, normalized)
    const file = resolveConfigPath()
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(normalized, null, 2) + '\n', 'utf8')
      return { saved: true, path: file, config: normalized }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      orca.log(`Could not write ${file}: ${message}`)
      return { saved: false, path: file, config: normalized, error: message }
    }
  })
}
