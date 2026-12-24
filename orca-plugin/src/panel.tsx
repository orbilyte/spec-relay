// No build step: Orca transpiles this TSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  CodeView,
  files,
  Heading,
  Input,
  plugin,
  read,
  Row,
  Select,
  set,
  Stack,
  Text,
  update,
  type PanelContext
} from 'orca'

import {
  CUSTOM_MODEL,
  DEFAULT_CONFIG,
  HARNESS_OPTIONS,
  HARNESS_SELECTION_OPTIONS,
  MODELS,
  PRESET_CONFIGS,
  PRESET_OPTIONS,
  REASONING,
  cloneConfig,
  defaultRole,
  groupRoles,
  hasSupportedReasoning,
  isValidConfig,
  modelReasoning,
  presetConfig,
  setGroupRole,
  type Group
} from './models'
import type { RelayConfig } from './protocol'

type Status = { tone: 'neutral' | 'success' | 'warning' | 'danger'; title: string; text: string }

const configAtom = atom<RelayConfig>('config', cloneConfig(DEFAULT_CONFIG), { persist: 'storage' })
const pathAtom = atom<string>('')
const statusAtom = atom<Status>({ tone: 'neutral', title: 'Configuration', text: 'Loading configuration…' })

function applyPreset(name: string): void {
  const next = presetConfig(name)
  // Keep a host the user selected, but not one that only came with the previous preset.
  const current = read(configAtom)
  const selected = current.harness !== PRESET_CONFIGS[current.preset]?.harness
  if (next.harness === 'auto' && selected) next.harness = current.harness || 'auto'
  set(configAtom, next)
  update(statusAtom, () => ({ tone: 'neutral', title: 'Preset loaded', text: `Preset "${name}" loaded. Save to write it to disk.` }))
}

function setExecutionHarness(harness: string): void {
  update(configAtom, (current) => ({ ...current, harness }))
}

function updateGroup(group: Group, patch: { harness?: string; model?: string; reasoning?: string }): void {
  update(configAtom, (current) => setGroupRole(current, group, patch))
}

function changeHarness(group: Group, harness: string): void {
  updateGroup(group, defaultRole(harness, group))
}

function loadConfig(): void {
  set(statusAtom, { tone: 'neutral', title: 'Configuration', text: 'Loading configuration…' })
  void plugin
    .request('config.load')
    .then((answer) => {
      set(configAtom, answer.config)
      set(pathAtom, answer.path)
      const sourceText =
        answer.source === 'file'
          ? `Loaded from ${answer.path}`
          : answer.source === 'storage'
            ? `Loaded from Orca plugin storage; saving writes ${answer.path}`
            : `No config yet; showing the built-in default. Saving writes ${answer.path}`
      set(statusAtom, { tone: 'neutral', title: 'Configuration loaded', text: sourceText })
    })
    .catch((error: unknown) => {
      set(statusAtom, {
        tone: 'danger',
        title: 'Could not load configuration',
        text: error instanceof Error ? error.message : String(error)
      })
    })
}

async function saveConfig(): Promise<void> {
  const config = read(configAtom)
  if (!isValidConfig(config) || !hasSupportedReasoning(config)) {
    set(statusAtom, { tone: 'danger', title: 'Invalid configuration', text: 'Every role needs a harness, a model and a reasoning level the model supports.' })
    return
  }
  set(statusAtom, { tone: 'neutral', title: 'Saving…', text: 'Writing the shared configuration file.' })
  try {
    const answer = await plugin.request('config.save', { config })
    set(pathAtom, answer.path)
    if (answer.saved) {
      set(statusAtom, { tone: 'success', title: 'Saved', text: `Written to ${answer.path}. The spec-relay skill reads this file automatically.` })
    } else {
      set(statusAtom, {
        tone: 'warning',
        title: 'Stored in Orca only',
        text: `Could not write ${answer.path}${answer.error ? ` (${answer.error})` : ''}. Use "Export JSON…" and save the file there manually.`
      })
    }
  } catch (error: unknown) {
    set(statusAtom, {
      tone: 'danger',
      title: 'Save failed',
      text: error instanceof Error ? error.message : String(error)
    })
  }
}

async function exportConfig(): Promise<void> {
  try {
    const result = await files.saveAs({
      suggestedName: 'config.json',
      mimeType: 'application/json',
      data: JSON.stringify(read(configAtom), null, 2) + '\n'
    })
    set(
      statusAtom,
      result.status === 'saved'
        ? {
            tone: 'success',
            title: 'Exported',
            text: 'Save it as ~/.config/spec-relay/config.json, or import it with "relay config import --file <path>".'
          }
        : { tone: 'neutral', title: 'Export cancelled', text: 'No file was saved.' }
    )
  } catch (error: unknown) {
    set(statusAtom, {
      tone: 'danger',
      title: 'Export failed',
      text: error instanceof Error ? error.message : String(error)
    })
  }
}

function modelOptions(harness: string, current: string): { value: string; label: string }[] {
  const curated = MODELS[harness] || []
  const options = [...curated]
  if (!curated.some((option) => option.value === current)) {
    options.push({ value: CUSTOM_MODEL, label: `Custom: ${current}` })
  } else {
    options.push({ value: CUSTOM_MODEL, label: 'Custom model ID…' })
  }
  return options
}

function modelSelectValue(harness: string, current: string): string {
  const curated = MODELS[harness] || []
  return curated.some((option) => option.value === current) ? current : CUSTOM_MODEL
}

function reasoningOptions(harness: string, model: string, current: string): { value: string; label: string }[] {
  const levels = modelReasoning(model) || REASONING[harness] || []
  const list = levels.includes(current) ? levels : [...levels, current]
  return list.map((level) => ({ value: level, label: level }))
}

const GROUP_TEXT: Record<Group, { title: string; description: string }> = {
  strong: { title: 'Planner & Reviewer (strong model)', description: 'Spec decisions, risks and the final review.' },
  implementer: { title: 'Implementer (fast model)', description: 'Implements, tests and fixes.' },
  coordinator: { title: 'Coordinator (fast model)', description: 'Decomposes tasks and coordinates.' }
}

function GroupEditor({ group }: { group: Group }) {
  const config = read(configAtom)
  const role = config.roles[groupRoles(group)[0]]
  const harness = role.harness
  const model = role.model
  const reasoning = role.reasoning
  const selectValue = modelSelectValue(harness, model)
  const { title, description } = GROUP_TEXT[group]

  return (
    <Card title={title} description={description}>
      <Stack gap="sm">
        <Select
          label="Harness"
          value={harness}
          options={HARNESS_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={(value) => changeHarness(group, value)}
        />
        <Select
          label="Model"
          value={selectValue}
          options={modelOptions(harness, model)}
          onChange={(value) => {
            if (value !== CUSTOM_MODEL) updateGroup(group, { model: value })
          }}
        />
        {selectValue === CUSTOM_MODEL ? (
          <Input
            label="Custom model ID"
            value={model}
            placeholder={harness === 'opencode' ? 'openrouter/provider/model' : 'provider-model-id'}
            onChange={(value) => updateGroup(group, { model: value })}
          />
        ) : null}
        <Select
          label="Reasoning"
          value={reasoning}
          options={reasoningOptions(harness, model, reasoning)}
          onChange={(value) => updateGroup(group, { reasoning: value })}
        />
      </Stack>
    </Card>
  )
}

export function setup(_ctx: PanelContext): void {
  loadConfig()
}

export default function Panel() {
  const config = read(configAtom)
  const status = read(statusAtom)
  const configPath = read(pathAtom)

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading>Spec Relay</Heading>
        <Badge tone="accent">{config.preset}</Badge>
      </Row>
      <Text muted size="xs">
        Choose the models once. The skill routes planning and review to the strong model, implementation and coordination to the fast models.
      </Text>

      <Select
        label="Execution harness"
        value={config.harness || 'auto'}
        options={HARNESS_SELECTION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
        onChange={setExecutionHarness}
      />
      <Text muted size="xs">
        Auto detects the running host, then installed CLIs. Outside Orca a role configured for another harness falls back to the host preset model; Orca can launch Claude, Codex and OpenCode workers.
      </Text>

      <Stack gap="xs">
        <Text size="sm" weight="medium">
          Presets
        </Text>
        <Row gap="xs" wrap>
          {PRESET_OPTIONS.map((preset) => (
            <Button
              key={preset.value}
              variant={config.preset === preset.value ? 'solid' : 'outline'}
              size="sm"
              onPress={() => applyPreset(preset.value)}
            >
              {preset.label}
            </Button>
          ))}
        </Row>
      </Stack>

      <GroupEditor group="strong" />
      <GroupEditor group="implementer" />
      <GroupEditor group="coordinator" />

      <Row gap="xs" wrap>
        <Button onPress={saveConfig} icon="check">
          Save configuration
        </Button>
        <Button variant="outline" onPress={exportConfig} icon="download">
          Export JSON…
        </Button>
        <Button variant="ghost" onPress={loadConfig} icon="refresh">
          Reload
        </Button>
      </Row>

      <Callout tone={status.tone} title={status.title}>
        {status.text}
      </Callout>
      {configPath ? (
        <Text muted size="xs">
          Shared config file: {configPath}
        </Text>
      ) : null}

      <CodeView label="Effective config (config.json)" language="json" code={JSON.stringify(config, null, 2)} maxHeight="md" />
      <Text muted size="xs">
        OpenRouter models run through OpenCode (harness: opencode, model: openrouter/…). Reasoning is stored as the model variant for OpenCode.
        After saving, check it with: node skills/spec-relay/scripts/relay.mjs config show
      </Text>
    </Stack>
  )
}
