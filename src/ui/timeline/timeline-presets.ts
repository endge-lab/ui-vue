import type { ModuleReference, ModuleTimelinePresetDescriptor, RuntimeScope, TimelinePresetDefinition, TimelineRecipeLayout, TimelineRecipeTarget, WorkspaceTimelinePresetReference } from '@endge/core'
import type { TimelineChartHandle, TimelineChartMountConfig } from '@nova-lab/timeline'

import { Endge, isSharedResourceSelection, moduleResourceAttachment, timelinePresetManagedPaths, validateTimelinePresetManagedPaths, WORKSPACE_MODULE_ATTACHMENT_PREFIX, workspaceModuleAttachment } from '@endge/core'
import { VUE_MODULE_TIMELINE_PRESETS } from '@/services/modules/vue-module'

interface TimelinePresetFieldBase {
  label: string
}

export type TimelinePresetField = TimelinePresetFieldBase & (
  | { type: 'boolean', default?: boolean }
  | { type: 'number', default?: number }
  | { type: 'string' | 'color', default?: string, values?: readonly string[] }
)

export interface TimelinePresetDescriptor extends ModuleTimelinePresetDescriptor {
  fields: Readonly<Record<string, TimelinePresetField>>
  compact?: boolean
}

export interface TimelinePresetContext {
  settings: Readonly<Record<string, unknown>>
  collapsed: boolean
}

export interface TimelinePresetEditableRecipe {
  name?: string
  kind?: string
  target?: TimelineRecipeTarget
  when?: string
  recipe: TimelineRecipeLayout
}

export interface TimelinePresetProvider {
  // Optional Source templates keyed by the IDs returned in configure().taskProfiles or configure().visualProfiles.backgroundProfiles.
  editableRecipes?: Readonly<Record<string, TimelinePresetEditableRecipe>>
  columnHeaders?: Readonly<Record<string, NonNullable<NonNullable<TimelineChartMountConfig['visuals']>['groupColumnHeader']>>>
  configure?: (context: TimelinePresetContext) => Partial<Omit<TimelineChartMountConfig, 'id'>>
  mounted?: (chart: TimelineChartHandle, context: TimelinePresetContext) => void | (() => void)
}

export interface TimelinePresetEntry {
  descriptor: TimelinePresetDescriptor
  provider?: TimelinePresetProvider
  definition?: TimelinePresetDefinition
}

const presets = new Map<string, TimelinePresetEntry>()

// Компоненты разрешают только те реализации, которые явно зарегистрировал Vue-хост.
export function registerTimelinePreset(descriptor: TimelinePresetDescriptor, provider?: TimelinePresetProvider): () => void {
  const name = descriptor.name
  if (!name.trim() || presets.has(name)) {
    throw new Error(`Preset Timeline "${name}" уже зарегистрирован или не имеет имени.`)
  }
  validateTimelinePresetManagedPaths(descriptor.managed)
  const entry = { descriptor: structuredClone(descriptor), provider }
  presets.set(name, entry)
  return () => {
    if (presets.get(name) === entry) {
      presets.delete(name)
    }
  }
}

export function listTimelinePresets(scope?: RuntimeScope | null): TimelinePresetDescriptor[] {
  const available = new Map(presets)
  const workspaceScope = Endge.runtime.workspaceModuleScope
  for (const reference of workspaceTimelinePresets()) {
    const entry = resolveWorkspaceTimelinePreset(workspaceScope, reference)
    available.set(reference.name, entry?.value ?? { descriptor: { name: reference.name, fields: {} } })
  }
  for (const [name, { value }] of Endge.runtime.modules.list<TimelinePresetEntry>(scope ?? null, VUE_MODULE_TIMELINE_PRESETS, workspaceScope)) {
    available.set(name, value)
  }
  return [...available.values()].map(({ descriptor }) => structuredClone(descriptor))
}

export function resolveTimelinePresetContribution(
  scope: RuntimeScope | null,
  name: string,
  workspaceOnly = false,
): { value: TimelinePresetEntry, visualToken?: string, reference?: Readonly<ModuleReference> } | undefined {
  const workspaceScope = Endge.runtime.workspaceModuleScope
  const local = workspaceOnly ? undefined : Endge.runtime.modules.resolve<TimelinePresetEntry>(scope, VUE_MODULE_TIMELINE_PRESETS, name, workspaceScope)
  if (local) {
    return local
  }
  const reference = workspaceTimelinePresets().find(preset => preset.name === name)
  if (reference) {
    return resolveWorkspaceTimelinePreset(workspaceScope, reference) ?? { value: { descriptor: { name, fields: {} } }, reference: isSharedResourceSelection(reference) ? undefined : reference }
  }
  const global = workspaceOnly ? undefined : presets.get(name)
  return global ? { value: global } : undefined
}

function workspaceTimelinePresets(): readonly WorkspaceTimelinePresetReference[] {
  return Endge.configuration.isResolved && Endge.mode !== 'debugger'
    ? Endge.configuration.current.timelinePresets ?? []
    : []
}

function resolveWorkspaceTimelinePreset(scope: RuntimeScope | null, reference: WorkspaceTimelinePresetReference) {
  return Endge.runtime.modules.resolveAttachment<TimelinePresetEntry>(
    scope,
    isSharedResourceSelection(reference)
      ? `${WORKSPACE_MODULE_ATTACHMENT_PREFIX}${moduleResourceAttachment(reference.resource)}`
      : workspaceModuleAttachment(reference),
    VUE_MODULE_TIMELINE_PRESETS,
    reference.name,
  )
}

function validPresetField(field: TimelinePresetField, value: unknown): boolean {
  if (field.type === 'number') {
    return typeof value === 'number' && Number.isFinite(value)
  }
  if (field.type === 'boolean') {
    return typeof value === 'boolean'
  }
  return typeof value === 'string' && (!field.values || field.values.includes(value))
}

export function compatibleTimelinePresetSettings(
  descriptor: TimelinePresetDescriptor | undefined,
  stored: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(descriptor?.fields ?? {}).flatMap(([key, field]) =>
    validPresetField(field, stored[key]) ? [[key, stored[key]]] : []))
}

export function resolveTimelinePreset(name: unknown, settings: unknown, entry?: TimelinePresetEntry, stored?: Record<string, unknown>) {
  if (name == null || name === '') {
    if (settings != null && Object.keys(settings).length) {
      throw new Error('Укажите пресет Timeline для settings.')
    }
    return undefined
  }
  const preset = entry ?? (typeof name === 'string' ? presets.get(name) : undefined)
  if (!preset?.provider) {
    throw new Error(`Реализация пресета Timeline "${String(name)}" недоступна в текущем хосте.`)
  }
  if (settings != null && (typeof settings !== 'object' || Array.isArray(settings))) {
    throw new TypeError('Настройки пресета Timeline должны быть объектом.')
  }
  const authored = stored ? compatibleTimelinePresetSettings(preset.descriptor, stored) : (settings ?? {}) as Record<string, unknown>
  const fields = preset.descriptor.fields
  for (const key of Object.keys(authored)) {
    if (!Object.hasOwn(fields, key)) {
      throw new Error(`Неизвестный параметр пресета Timeline: ${key}.`)
    }
  }
  const values = Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    const value = authored[key] ?? field.default
    if (value !== undefined && !validPresetField(field, value)) {
      throw new Error(`Некорректное значение параметра Timeline: ${key}.`)
    }
    return [key, value]
  }))
  validateTimelinePresetManagedPaths(preset.descriptor.managed)
  return { provider: preset.provider, definition: preset.definition, managed: timelinePresetManagedPaths(preset.definition, preset.descriptor.managed), compact: preset.descriptor.compact === true, settings: Object.freeze(values) }
}
