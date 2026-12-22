<script setup lang="ts">
import type { RComponentSFC_IR_ElementNode, RComponentSFC_IR_Node, RComponentSFC_IR_Value, RuntimeBoundaryPatch, RuntimeTimelineCollection, TimelineDragAppearanceSettings, TimelineMarkerArea, TimelineRuntimeActionTarget, TimelineTooltipDefinition } from '@endge/core'
import type { TimelineChartHandle, TimelineChartMountConfig, TimelineGroupColumnInput, TimelineGroupInput, TimelineMarker, TimelineTaskInput, TimelineTaskSelectionHighlightOptions, TimelineTimeScaleZoomLevel } from '@nova-lab/timeline'
import type { ConfiguredMarkerPosition, ResolvedTimelineMarkerSettings } from './timeline-markers'
import type { TimelinePresetContext, TimelinePresetEntry, TimelinePresetProvider } from './timeline-presets'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { mergeTimelineInteractionAppearance, mergeTimelineMarkerSettings, mergeTimelineSortSettings, readTimelineGroupAppearance, readTimelineGroupingSettings, readTimelineInteractionAppearance, readTimelineMarkerSettings, readTimelineSortSettings, readTimelineTooltipSettings, resolveTimelinePresetValue, resolveTimelineTooltipTiming, timelineIntervalRecipeTarget, timelinePresetLocalState, timelinePresetManages, timelinePresetStateKey } from '@endge/core'
import { ChevronDown, ChevronUp, Flag, Trash2 } from '@lucide/vue'
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { loadVueModuleTimeline } from '@/services/modules/vue-module'
import { SFCVueBoundaryRegistryKey } from '@/ui/render/sfc/SFCRender_BoundaryRegistry'
import { prepareTimelineDragAppearance, timelineDragAppearanceOptions } from './timeline-drag-appearance'
import { createTimelineTime, resolveTimelineTimezone, withTimelineExpressionContext } from './timeline-expression-context'
import { resolveTimelineGrid } from './timeline-grid'
import { compileTimelineGroupAppearance } from './timeline-group-appearance'
import { timelineGroupKey, timelinePreviewFocusKey, timelinePreviewGroupsHiddenKey, timelinePreviewInteractionKey, timelinePreviewSelectionKey } from './timeline-group-context'
import { compactTimelineData, EMPTY_TIMELINE_DATA, expandTimelinePreviewRange, inferTimelineRange, isTimelineRecord, mergeTimelineOptions, nextTimelineId, readDeclaredTimelineColumns, readTimelineColumnNodes, readTimelineColumns, readTimelineData, readTimelineRange, sameTimelineRange, timelineCollections, timelinePixels } from './timeline-input'
import { compileTimelineMarkerExpressions, configuredMarkerTimes, createEndgeTimelineMarkers, isPersonalTimelineMarker, resolveTimelineMarkerSettings } from './timeline-markers'
import { resolveTimelinePreset } from './timeline-presets'
import { compileTimelineRowGrouping, isGeneratedTimelineGroup } from './timeline-row-grouping'
import { createTimelineActionTarget } from './timeline-runtime-actions'
import { subscribeTimelineEvents } from './timeline-runtime-events'
import { createTimelineSortRules } from './timeline-sort-rules'
import { compileTimelinePresetRecipe, createRecipeAssets, createTimelineRecipeProfiles, inheritedTimelineBackgroundProfile, inheritedTimelineProfile, timelineRecipePreviewKey } from './timeline-task-recipes'

import { createTimelineTooltipSpec, prepareTimelineTooltips, timelineTooltipFills, timelineTooltipResolver } from './timeline-tooltips'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  input: Record<string, unknown>
  sourceStart?: number
  sourceChildren?: readonly RComponentSFC_IR_Node[]
  recipeContext?: SFCVueRenderContext
  chartKey: string
  personalMarkerScope?: string
  legacyPersonalMarkerScope?: string
  boundaryId?: string
  modulePreset?: TimelinePresetEntry
  modulePresetIdentity?: string
  modulePresetVersion?: string
  readonly?: boolean
  theme?: 'light' | 'dark'
  splitAfter?: boolean
  observedEvents: string[]
  dispatch: (name: string, payload: unknown, actions: TimelineRuntimeActionTarget, context?: SFCVueRenderContext) => void
  registerActions?: (actions: TimelineRuntimeActionTarget) => (() => void) | undefined
}>()
const timelineId = nextTimelineId()
const group = inject(timelineGroupKey, null)
const previewGroupsHidden = inject(timelinePreviewGroupsHiddenKey, null)
const previewFocus = inject(timelinePreviewFocusKey, null)
const visibleInPreview = computed(() => {
  const focus = previewFocus?.value
  return !focus || (props.sourceStart === focus.sourceStart
    && (focus.chartKey === undefined || String(props.chartKey) === focus.chartKey))
})
const observePreview = inject(timelineRecipePreviewKey, null)
const previewRangeOrigin = Date.now()
const previewInteraction = inject(timelinePreviewInteractionKey, null)
const selectPreviewElement = inject(timelinePreviewSelectionKey, null)
let appliedPreviewDrag = false
const boundaries = inject(SFCVueBoundaryRegistryKey, null)
type TimelineData = NonNullable<TimelineChartMountConfig['data']>
type TimelineUpdates = Parameters<TimelineChartHandle['update']>[0]
const externalDataChange = { source: 'external', history: 'skip' } as const
let clearRecipePreview: (() => void) | undefined
let recipeData: NonNullable<TimelineChartMountConfig['data']> = EMPTY_TIMELINE_DATA
let appliedRecipes: readonly RComponentSFC_IR_ElementNode[] | undefined
let appliedReplacements: readonly RComponentSFC_IR_ElementNode[] | undefined
let localProfiles: ReturnType<typeof createTimelineRecipeProfiles>
let appliedProfileSelection: NonNullable<TimelineChartMountConfig['options']>['profiles']
let appliedSortRules: typeof sortRules.value | undefined
let appliedGrouping: typeof grouping.value
let appliedGroupAppearance: typeof groupAppearance.value
let appliedRecipeContext: SFCVueRenderContext | undefined
let appliedSourceStart: number | undefined
let appliedRecipeTimezone: string | null | undefined
const presetKey = computed(() => timelinePresetStateKey(props.input.preset, props.modulePresetIdentity))
const presetState = computed(() => timelinePresetLocalState(props.input['preset-state'], presetKey.value))
const presetSettings = computed(() => {
  const state = props.input['preset-state']
  const legacyOwner = isTimelineRecord(state) ? state.settingsOwner : undefined
  return legacyOwner === undefined || legacyOwner === presetKey.value ? props.input.settings : undefined
})
const preset = computed(() => {
  try {
    return { value: resolveTimelinePreset(props.input.preset, props.input.preset && !presetState.value?.settings ? presetSettings.value : undefined, props.modulePreset, presetState.value?.settings), error: '' }
  }
  catch (cause) {
    return { value: undefined, error: errorMessage(cause) }
  }
})
const target = ref<HTMLElement>()
let markerLayer: ReturnType<typeof createEndgeTimelineMarkers> | undefined
let appliedMarkers: ResolvedTimelineMarkerSettings | undefined
const personalMarkers = shallowRef<TimelineMarker[]>([])
const liveMarkerTimes = shallowRef<ReadonlyMap<string, number>>(new Map())
const previewTimeScaleRange = shallowRef<{ start: number, end: number }>()
const previewTimeScaleWindowMs = computed(() => {
  const range = previewTimeScaleRange.value
  return range && range.end - range.start
})
const previewTimeScaleManualZoom = ref(false)
const previewGroupColumnRevision = ref(0)
const previewTimeScaleLevels = shallowRef<TimelineTimeScaleZoomLevel[]>()
const liveMarkerIssues = shallowRef<string[]>([])
const personalMarkerTimezone = ref<string>()
const title = computed(() => String(chartAttribute('title') ?? ''))
const columnNodes = computed(() => childElements('Column'))
const authoredRecipes = computed(() => childElements('TimelineTaskRecipe'))
const declaredPreset = computed(() => preset.value.value?.definition)
const managed = computed(() => preset.value.value?.managed ?? [])
function chartAttribute(name: keyof NonNullable<NonNullable<typeof declaredPreset.value>['attributes']>): unknown {
  const declared = declaredPreset.value?.attributes?.[name]
  const value = name === 'timezone' && declared === '$context.timezone' ? props.recipeContext?.context.timezone : declared
  return resolveTimelinePresetValue(value, props.input[name], managed.value, `attributes.${name}`)
}
const resolvedOptionsTimezone = shallowRef<string>()
const expressionTimezone = computed(() => resolvedOptionsTimezone.value ?? resolveTimelineTimezone(
  chartAttribute('timezone'),
  String(resolveTimelinePresetValue(declaredPreset.value?.options?.timezone, isTimelineRecord(props.input.options) ? props.input.options.timezone : undefined, managed.value, 'options.timezone') ?? 'UTC'),
))
const expressionTime = computed(() => createTimelineTime(expressionTimezone.value))
const recipeContext = computed(() => props.recipeContext
  ? withTimelineExpressionContext(props.recipeContext, { time: expressionTime.value })
  : undefined)
const renderVersion = computed(() => boundaries ? recipeContext.value?.renderVersion : undefined)
const markerLocale = computed(() => recipeContext.value?.context.locale ?? 'ru')
const recipeScopeKey = computed(() => JSON.stringify([
  Object.keys(recipeContext.value?.props ?? {}),
  Object.keys(recipeContext.value?.locals ?? {}),
]))
interface CompiledGroupAppearance {
  source: ReturnType<typeof readTimelineGroupAppearance>
  scope: string
  bindings: readonly unknown[]
  runtime: ReturnType<typeof compileTimelineGroupAppearance>
}
const groupAppearance = computed<CompiledGroupAppearance | undefined>((previous) => {
  const local = props.input['group-appearance']
  const inherited = declaredPreset.value?.groupAppearance
  if (local == null && !inherited) {
    return undefined
  }
  const source = readTimelineGroupAppearance(resolveTimelinePresetValue(inherited, local, managed.value, 'groupAppearance') ?? {})
  const scope = recipeScopeKey.value
  const context = recipeContext.value
  const bindings = [context?.props, context?.locals, context?.context]
  if (previous?.scope === scope && sameValue(previous.source, source) && sameValue(previous.bindings, bindings)) {
    return previous
  }
  const runtime = compileTimelineGroupAppearance(source, () => recipeContext.value)
  return { source, scope, bindings, runtime }
})
interface CompiledGrouping {
  settings: ReturnType<typeof readTimelineGroupingSettings>
  scope: string
  bindings: readonly unknown[]
  runtime: ReturnType<typeof compileTimelineRowGrouping>
}
const grouping = computed<CompiledGrouping | undefined>((previous) => {
  const source = resolveTimelinePresetValue(declaredPreset.value?.grouping, props.input.grouping, managed.value, 'grouping')
  if (source == null) {
    return undefined
  }
  const settings = readTimelineGroupingSettings(source)
  const context = recipeContext.value
  const scope = recipeScopeKey.value
  const bindings = settings.mode === 'levels' && settings.levels?.some(level =>
    'expression' in level || (level.row?.mode === 'full-width' && level.row.layout))
    ? [context?.props, context?.locals, context?.context]
    : [context?.context.locale]
  if (previous?.scope === scope && sameValue(previous.settings, settings) && sameValue(previous.bindings, bindings)) {
    return previous
  }
  return { settings, scope, bindings, runtime: compileTimelineRowGrouping(settings, () => recipeContext.value) }
})
const interactionAppearance = computed(() => {
  const local = props.input['interaction-appearance']
  return mergeTimelineInteractionAppearance(undefined, readTimelineInteractionAppearance(
    resolveTimelinePresetValue(declaredPreset.value?.interactionAppearance, local, managed.value, 'interactionAppearance') ?? {},
  ))
})
type SelectionStyleResolver = NonNullable<TimelineTaskSelectionHighlightOptions<TimelineGroupInput, TimelineTaskInput>['resolve']>
const selectionByTarget = computed<{
  settings: NonNullable<typeof interactionAppearance.value.selectionByTarget>
  resolve: SelectionStyleResolver
} | undefined>((previous) => {
  const settings = interactionAppearance.value.selectionByTarget
  if (!settings || !Object.keys(settings).length) {
    return undefined
  }
  if (previous && sameValue(previous.settings, settings)) {
    return previous
  }
  return {
    settings,
    resolve(item) {
      const target = timelineIntervalRecipeTarget(item)
      return target ? settings[target] : undefined
    },
  }
})
const preparedDragAppearance = computed<{
  settings: TimelineDragAppearanceSettings
  scope: string
  prepared: ReturnType<typeof prepareTimelineDragAppearance>
} | undefined>((previous) => {
  const settings = interactionAppearance.value.dragAppearance
  if (!settings) {
    return undefined
  }
  const scope = recipeScopeKey.value
  if (previous?.scope === scope && sameValue(previous.settings, settings)) {
    return previous
  }
  const [names, locals] = JSON.parse(scope) as [string[], string[]]
  return { settings, scope, prepared: prepareTimelineDragAppearance(settings, names, locals) }
})
const dragAppearance = computed<{
  prepared: ReturnType<typeof prepareTimelineDragAppearance>
  bindings: readonly unknown[]
  options: ReturnType<typeof timelineDragAppearanceOptions>
} | undefined>((previous) => {
  const prepared = preparedDragAppearance.value?.prepared
  if (!prepared) {
    return undefined
  }
  const context = prepared.rules.length ? recipeContext.value : undefined
  const bindings = prepared.readsExternalContext
    ? [context?.props, context?.locals, context?.context, context?.context.timezone, context?.renderVersion]
    : [Boolean(context)]
  if (previous?.prepared === prepared && sameValue(previous.bindings, bindings)) {
    return previous
  }
  return { prepared, bindings, options: timelineDragAppearanceOptions(prepared, context) }
})
const preparedTooltips = computed<{
  scope: string
  prepared: ReturnType<typeof prepareTimelineTooltips>
} | undefined>((previous) => {
  const authored = props.input['tooltip-settings']
  const inherited = declaredPreset.value?.tooltips
  if (authored == null && !inherited) {
    return undefined
  }
  const local = readTimelineTooltipSettings(authored ?? { rules: [] })
  const reserved = local.rules.map(rule => rule.id)
  const inheritedRules = (inherited?.rules ?? []).filter(rule => !presetState.value?.pausedTooltips?.includes(rule.id)).map((rule) => {
    const id = distinctPresetId(rule.id, reserved)
    reserved.push(id)
    return { ...rule, id }
  })
  const rules = [...inheritedRules, ...local.rules]
  if (inheritedRules.length) {
    const conditional = (when: string) => Boolean(when.trim() && when.trim() !== 'true')
    rules.sort((a, b) => Number(conditional(b.when)) - Number(conditional(a.when)))
  }
  const timing = resolveTimelinePresetValue(inherited?.timing, local.timing, managed.value, 'tooltips.timing')
  const settings = readTimelineTooltipSettings({
    timing: isTimelineRecord(timing) ? { ...resolveTimelineTooltipTiming({ rules: [] }), ...timing } : undefined,
    rules,
  })
  const scope = recipeScopeKey.value
  if (previous?.scope === scope && sameValue(previous.prepared.settings, settings)) {
    return previous
  }
  const [names, locals] = JSON.parse(scope) as [string[], string[]]
  return { scope, prepared: prepareTimelineTooltips(settings, names, locals) }
})
const sortRules = computed(() => {
  try {
    const authored = props.input['sort-settings']
    const local = isTimelineRecord(authored)
      && (authored.taskOrder === null || (Array.isArray(authored.taskOrder) && authored.taskOrder.length === 0))
      ? { ...authored, taskOrder: undefined }
      : authored
    const inherited = declaredPreset.value?.sorting
    if (local == null && !inherited) {
      return {}
    }
    const settings = mergeTimelineSortSettings(undefined, readTimelineSortSettings(resolveTimelinePresetValue(inherited, local, managed.value, 'sorting') ?? {}))
    return { runtime: createTimelineSortRules(settings, recipeContext.value, () => recipeData) }
  }
  catch (cause) {
    return { error: errorMessage(cause) }
  }
})
const markerSettings = computed(() => {
  try {
    const local = props.input['marker-settings']
    const settings = mergeTimelineMarkerSettings(undefined, readTimelineMarkerSettings(resolveTimelinePresetValue(declaredPreset.value?.markers, local, managed.value, 'markers') ?? {}))
    if (!observePreview && !props.input['marker-settings'] && !declaredPreset.value?.markers && !personalMarkers.value.length) {
      return {}
    }
    const [names, locals] = JSON.parse(recipeScopeKey.value) as [string[], string[]]
    return { settings, expressions: compileTimelineMarkerExpressions(settings, names, locals) }
  }
  catch (cause) {
    return { error: errorMessage(cause) }
  }
})
const markers = computed(() => {
  const { settings, expressions } = markerSettings.value
  return settings && expressions ? resolveTimelineMarkerSettings(settings, expressions, recipeContext.value, expressionTimezone.value) : undefined
})
const personalVariantKinds = computed(() => ({
  line: markers.value?.variants.some(variant => !variant.kind || variant.kind === 'line'),
  range: markers.value?.variants.some(variant => !variant.kind || variant.kind === 'range'),
}))
const hasMarkerShortcut = computed(() => markers.value?.variants.some(variant =>
  variant.shortcut || variant.trigger.some(binding => binding.event === 'keydown'),
) ?? false)
const hasClosablePersonal = computed(() => personalMarkers.value.some(marker => marker.closable !== false))
const markerStateKey = computed(() => `timeline:${props.personalMarkerScope ?? props.chartKey}`)
const canPersistMarkers = () => !observePreview && !props.readonly
function loadPersonalMarkers() {
  const state = props.recipeContext?.runtimeState
  if (observePreview || !state) {
    return []
  }
  const section = 'personal-markers'
  const saved = state.get<unknown>(markerStateKey.value, section, undefined)
  if (Array.isArray(saved)) {
    return saved.filter(isPersonalTimelineMarker)
  }
  if (!canPersistMarkers() || !props.legacyPersonalMarkerScope) {
    return []
  }

  const legacyKey = `timeline:${props.legacyPersonalMarkerScope}`
  if (legacyKey === markerStateKey.value) {
    return []
  }
  const legacy = state.get<unknown>(legacyKey, section, undefined)
  if (!Array.isArray(legacy)) {
    return []
  }
  const migrated = legacy.filter(isPersonalTimelineMarker)
  state.set(markerStateKey.value, section, migrated)
  state.remove(legacyKey, section)
  return migrated
}
watch([() => props.recipeContext?.runtimeState, () => props.recipeContext?.runtimeState?.storageKey, markerStateKey], () => {
  const saved = loadPersonalMarkers()
  if (sameValue(personalMarkers.value, saved)) {
    return
  }
  personalMarkers.value = saved
  if (appliedMarkers) {
    markerLayer?.sync(appliedMarkers, saved)
  }
}, { immediate: true })

const previewTaskMoves = computed(() => Boolean(observePreview && previewInteraction?.value))
const previewDrag = computed(() => previewTaskMoves.value || Boolean(observePreview && markers.value?.readsDrag))
const markerIssues = computed(() => [markerSettings.value.error, ...liveMarkerIssues.value].filter(Boolean))
const markerToolbar = computed(() => /^ru\b/i.test(markerLocale.value)
  ? {
      line: 'Добавить метку',
      range: 'Добавить интервал',
      clear: 'Удалить пользовательские метки',
      personal: 'Мои метки',
      empty: 'Метки пока не добавлены',
      remove: 'Удалить метку',
    }
  : {
      line: 'Add marker',
      range: 'Add time range',
      clear: 'Remove personal markers',
      personal: 'My markers',
      empty: 'No markers added yet',
      remove: 'Remove marker',
    })

const personalMarkerRows = computed(() => {
  const formatter = new Intl.DateTimeFormat(markerLocale.value, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: personalMarkerTimezone.value,
  })
  return personalMarkers.value.flatMap((marker) => {
    if ('time' in marker) {
      return [{ id: marker.id, label: marker.label, closable: marker.closable !== false, time: marker.time, displayTime: formatter.format(marker.time) }]
    }
    if ('startTime' in marker) {
      return [{
        id: marker.id,
        label: marker.label,
        closable: marker.closable !== false,
        time: (marker.startTime + marker.endTime) / 2,
        displayTime: formatter.formatRange(marker.startTime, marker.endTime),
      }]
    }
    return []
  })
})

function beginMarker(kind: 'line' | 'range', variantId?: string) {
  markerLayer?.begin(kind, variantId)
  target.value?.focus({ preventScroll: true })
}

function placeConfiguredMarker(kind: 'line' | 'range', complete: (position?: ConfiguredMarkerPosition) => void, area?: TimelineMarkerArea) {
  return markerLayer?.beginConfigured(kind, complete, area)
}

function markerShortcut(event: KeyboardEvent) {
  const element = target.value
  const origin = event.target
  if (!element || props.readonly || event.defaultPrevented || event.repeat || event.isComposing
    || (origin instanceof HTMLElement && (origin.isContentEditable || origin.closest('input, textarea, select')))) {
    return
  }
  const focused = origin instanceof Node && element.contains(origin)
  if (!element.matches(':hover') && (!focused || element.ownerDocument.querySelector('.endge-timeline-chart__canvas:hover'))) {
    return
  }
  const variant = markerLayer?.matchKey(event)
  if (variant) {
    event.preventDefault()
    const kind = variant.kind === 'range' || (!variant.kind && event.shiftKey) ? 'range' : 'line'
    beginMarker(kind, variant.id)
  }
}

watch([target, hasMarkerShortcut, () => props.readonly], ([element, enabled, readonly], _, onCleanup) => {
  if (element && enabled && !readonly) {
    const owner = element.ownerDocument
    owner.addEventListener('keydown', markerShortcut)
    onCleanup(() => owner.removeEventListener('keydown', markerShortcut))
  }
})

function clearPersonalMarkers() {
  if (props.readonly || !markerLayer) {
    return
  }
  markerLayer.controller.replace(markerLayer.controller.all().filter(marker => !isPersonalTimelineMarker(marker) || marker.closable === false))
}

const columnsReadContext = computed(() => declaredPreset.value?.columns?.some(column =>
  typeof column.titleExpression === 'string' || typeof column.valueExpression === 'string'))
const declaredColumns = computed(() => {
  if (columnsReadContext.value) {
    void recipeScopeKey.value
    void recipeContext.value?.context.timezone
    void recipeContext.value?.context.locale
  }
  return declaredPreset.value?.columns && readDeclaredTimelineColumns(declaredPreset.value.columns, () => recipeContext.value)
})
function distinctPresetId(id: string, reserved: unknown[]): string {
  let key = `preset:${id}`
  while (reserved.includes(key)) {
    key = `preset:${key}`
  }
  return key
}
const presetRecipes = computed(() => {
  const [names, locals] = JSON.parse(recipeScopeKey.value) as [string[], string[]]
  const reserved = authoredRecipes.value.flatMap(node => node.props.id?.kind === 'literal' ? [node.props.id.value] : [])
  return (declaredPreset.value?.recipes ?? []).filter(recipe => !presetState.value?.pausedRecipes?.includes(recipe.id)).map((recipe) => {
    const id = distinctPresetId(recipe.id, reserved)
    reserved.push(id)
    return compileTimelinePresetRecipe({ ...recipe, id }, names, locals)
  })
})
const profileReplacements = computed(() => {
  const [names, locals] = JSON.parse(recipeScopeKey.value) as [string[], string[]]
  return Object.entries(declaredPreset.value?.profiles ?? {}).map(([id, recipe]) =>
    compileTimelinePresetRecipe({ ...recipe, id }, names, locals))
})
const taskRecipes = computed(() => [...presetRecipes.value, ...authoredRecipes.value])
const recipeExpressions = computed(() => [
  ...taskRecipes.value,
  ...profileReplacements.value,
].flatMap(node => Object.values(node.props)).filter(value => value.kind === 'expression'))
const recipesReadGroup = computed(() => recipeExpressions.value.some(value => value.reads.some(read => read.path[0] === '$group')))
const columnTimezone = computed(() => columnNodes.value.some(node => Object.values(node.props).some(readsContext))
  ? recipeContext.value?.context.timezone
  : undefined)
const recipeTimezone = computed(() => recipeExpressions.value.some(readsContext)
  ? recipeContext.value?.context.timezone
  : undefined)
const sourceColumns = computed(() => {
  void columnTimezone.value
  return columnNodes.value.length && recipeContext.value
    ? readTimelineColumnNodes(columnNodes.value, recipeContext.value)
    : undefined
})
const collapsed = ref(false)
const error = ref('')
const loading = ref(true)
const presetHeight = ref<number | string>()
const minimum = computed(() => timelinePixels(chartAttribute('min-height'), 80, 32))
const maximum = computed(() => Math.max(minimum.value, timelinePixels(chartAttribute('max-height'), 2400)))
const baseHeight = computed(() => timelinePixels(timelinePresetManages(managed.value, 'attributes.height') ? declaredPreset.value?.attributes?.height ?? presetHeight.value : chartAttribute('height'), timelinePixels(presetHeight.value, 320)))
const panelHeight = computed(() => clampHeight(group?.height(props.chartKey) ?? baseHeight.value))
const viewportHeight = computed(() => collapsed.value ? 32 : panelHeight.value)
const compact = computed(() => collapsed.value && preset.value.value?.compact === true)
const showCanvas = computed(() => !collapsed.value || compact.value)
const showSplitter = computed(() => group && props.splitAfter && !collapsed.value)

let timeline: Awaited<ReturnType<typeof loadVueModuleTimeline>> | undefined
let chart: TimelineChartHandle | undefined
let releaseTimelineEvents: (() => void) | undefined
let actionTarget: TimelineRuntimeActionTarget | undefined
let runtimeOptions: TimelineChartMountConfig['options']
let runtimeTheme: string | undefined
let dataChangedByAction = false
const cleanup: Array<() => void> = []
let generation = 0
let active = false
let mountedPreset: { name: unknown, version?: string, settings: unknown, compact: boolean } | undefined
let mountedProvider: TimelinePresetProvider | undefined
let mountedDefinition: TimelinePresetEntry['definition']
let appliedOptions: TimelineChartMountConfig['options']
let appliedData: TimelineChartMountConfig['data']
let appliedRenderVersion: number | undefined
let sourceSnapshot: { input: unknown, version: number | undefined, data: TimelineData } | undefined
let entityIds: Partial<Record<RuntimeTimelineCollection, Set<string>>> = {}
let tooltipAssets: ReturnType<typeof createRecipeAssets> | undefined
let tooltipFillKey = ''
let appliedTooltipRuntime: {
  source?: ReturnType<typeof prepareTimelineTooltips>
  overrides?: NonNullable<typeof localProfiles>['tooltips']
  columns?: CompiledGroupAppearance['runtime']
  fallback: boolean
  context?: SFCVueRenderContext
  resolve: ReturnType<typeof timelineTooltipResolver>
} | undefined
let presetConfig: Partial<TimelineChartMountConfig> = {}
let inferredRange: ReturnType<typeof inferTimelineRange>
let appliedTheme: string | undefined
// Literal titles are independent of the current translation catalogue.
const columnLocale = computed(() => Array.isArray(props.input.columns)
  && props.input.columns.some(column => isTimelineRecord(column) && typeof column.titleKey === 'string')
  ? recipeContext.value?.context.locale
  : undefined)
let appliedColumnLocale: string | null | undefined
let columnSource: unknown
let authoredColumns: ReturnType<typeof readTimelineColumns> | undefined
const blankColumnLabel = () => ''
let resizeStart: { pointer: number, y: number, height: number } | undefined

function focusMarker(time: number) {
  if (!chart) {
    return
  }
  const { start, end } = chart.getViewport().timeRange
  const half = (end - start) / 2
  chart.setViewport({ timeRange: { start: time - half, end: time + half } }, { source: 'timeline-marker' })
}

function focusTimeScaleWindow(durationMs: number): void {
  if (!chart) {
    return
  }
  const { start, end } = chart.getViewport().timeRange
  previewTimeScaleManualZoom.value = false
  if (end - start === durationMs) {
    return
  }
  const nextStart = Math.round(start + ((end - start) - durationMs) / 2)
  chart.setViewport({ timeRange: { start: nextStart, end: nextStart + durationMs } }, { source: 'timeline-time-scale-preview' })
}

function setTimeScalePreviewLevels(levels: TimelineTimeScaleZoomLevel[] | undefined): void {
  previewTimeScaleLevels.value = levels
}

function childElements(tag: 'Column' | 'TimelineTaskRecipe'): RComponentSFC_IR_ElementNode[] {
  return props.sourceChildren?.filter((node): node is RComponentSFC_IR_ElementNode => node.kind === 'element' && node.tag === tag) ?? []
}

function readsContext(value: RComponentSFC_IR_Value | undefined): boolean {
  return value?.kind === 'expression' && value.reads.some(read => read.source === 'context')
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function clampHeight(value: number): number {
  return Math.min(maximum.value, Math.max(minimum.value, Math.round(value)))
}

function syncEventBridge(): void {
  releaseTimelineEvents?.()
  const actions = actionTarget
  releaseTimelineEvents = chart && timeline && actions && props.observedEvents.length
    ? subscribeTimelineEvents(chart, timeline.TimelineEvents, new Set(props.observedEvents), (name, payload) => {
        props.dispatch(name, payload, actions, recipeContext.value)
      })
    : undefined
}

function groupTitle(group: TimelineGroupInput): string {
  return typeof (group as TimelineGroupInput & { title?: unknown }).title === 'string'
    ? (group as TimelineGroupInput & { title: string }).title
    : group.id
}
const groupingColumn: TimelineGroupColumnInput = { id: 'endge-grouping', title: '', width: 160, data: groupTitle }
const groupedColumnAccessors = new WeakMap<TimelineGroupColumnInput['data'], TimelineGroupColumnInput['data']>()
function groupedColumnData(data: TimelineGroupColumnInput['data']): TimelineGroupColumnInput['data'] {
  const cached = groupedColumnAccessors.get(data)
  if (cached) {
    return cached
  }
  const accessor: TimelineGroupColumnInput['data'] = group => isGeneratedTimelineGroup(group.id) ? groupTitle(group) : data(group)
  groupedColumnAccessors.set(data, accessor)
  return accessor
}

function projectData(data: TimelineData): TimelineData {
  const rowGrouping = grouping.value
  if (!rowGrouping?.runtime.active) {
    return recipesReadGroup.value && data.groups ? { ...data, groups: data.groups.slice() } : data
  }
  const keepExpansion = appliedGrouping?.settings.defaultExpanded === rowGrouping.settings.defaultExpanded
  const expanded = new Map((keepExpansion ? chart?.getData().groups : [])?.flatMap(group =>
    group && isGeneratedTimelineGroup(group.id) && group.expanded !== undefined ? [[group.id, group.expanded] as const] : []) ?? [])
  return { ...data, groups: rowGrouping.runtime.project(data.groups ?? [], recipeContext.value, expanded) }
}

function configuration(base: Partial<TimelineChartMountConfig>) {
  const definition = preset.value.value?.definition
  const declaredOptions = mergeTimelineOptions(base.options, definition?.options)
  let options = mergeTimelineOptions(undefined, resolveTimelinePresetValue(declaredOptions, props.input.options, managed.value, 'options'))
  const timezoneSource = timelinePresetManages(managed.value, 'options.timezone') ? declaredOptions.timezone : chartAttribute('timezone')
  const lockedTimezone = timelinePresetManages(managed.value, 'options.timezone') || timelinePresetManages(managed.value, 'attributes.timezone')
  const timezone = resolveTimelineTimezone((lockedTimezone ? undefined : runtimeOptions?.timezone) ?? timezoneSource, options.timezone ?? 'UTC')
  resolvedOptionsTimezone.value = timezone
  if (declaredColumns.value) {
    declaredOptions.groups = { ...declaredOptions.groups, columns: declaredColumns.value }
    options.groups = { ...options.groups, columns: declaredColumns.value }
  }
  if (previewTimeScaleLevels.value) {
    options.timeScale = { ...options.timeScale, zoomLevels: previewTimeScaleLevels.value }
  }
  options.timezone = timezone
  const columnsLocked = timelinePresetManages(managed.value, 'columns') || timelinePresetManages(managed.value, 'options.groups.columns')
  if (!columnsLocked && sourceColumns.value) {
    options.groups = { ...options.groups, columns: sourceColumns.value }
  }
  else if (!columnsLocked && props.input.columns != null) {
    if (!authoredColumns || appliedColumnLocale !== columnLocale.value || !sameValue(columnSource, props.input.columns)) {
      authoredColumns = readTimelineColumns(props.input.columns, recipeContext.value)
      appliedColumnLocale = columnLocale.value
      columnSource = props.input.columns
    }
    options.groups = { ...options.groups, columns: authoredColumns }
  }
  const presentation = resolveTimelinePresetValue(definition?.columnPresentation, props.input['column-presentation'], managed.value, 'columnPresentation')
  const inheritedColumns = declaredOptions.groups?.columns
  const authoredAppearance = groupAppearance.value?.runtime
  if (options.groups?.columns && (presentation || inheritedColumns || authoredAppearance)) {
    options.groups = {
      ...options.groups,
      columns: options.groups.columns.map((column) => {
        const inherited = inheritedColumns?.find(item => item.id === column.id)?.presentation
        const common = isTimelineRecord(presentation) ? presentation : undefined
        const merged = {
          ...common,
          ...inherited,
          ...column.presentation,
          header: {
            ...(isTimelineRecord(common?.header) ? common.header : {}),
            ...inherited?.header,
            ...column.presentation?.header,
          },
        }
        const resolve = column.id && authoredAppearance?.resolver(column.id, merged.resolve)
        return { ...column, presentation: resolve ? { ...merged, resolve } : merged }
      }),
    }
  }
  const { groupHover, selection, taskHover, dragPreview, dragShadow, dragOrigin } = interactionAppearance.value
  if (groupHover !== undefined && !timelinePresetManages(managed.value, 'options.groups.hover')) {
    options.groups = { ...options.groups, hover: groupHover }
  }
  if (selection !== undefined && !timelinePresetManages(managed.value, 'options.selectionHighlight')) {
    options.selectionHighlight = selection === false
      ? false
      : { ...(isTimelineRecord(options.selectionHighlight) ? options.selectionHighlight : {}), enabled: true, ...selection }
  }
  if (taskHover !== undefined || dragPreview !== undefined || dragShadow !== undefined || dragOrigin !== undefined) {
    options.tasks = {
      ...options.tasks,
      ...(taskHover === undefined || timelinePresetManages(managed.value, 'options.tasks.hoverOutline') ? {} : { hoverOutline: taskHover }),
      ...(dragPreview === undefined || timelinePresetManages(managed.value, 'options.tasks.dragPreview') ? {} : { dragPreview }),
      ...(dragShadow === undefined || timelinePresetManages(managed.value, 'options.tasks.dragShadow') ? {} : { dragShadow }),
      ...(dragOrigin === undefined || timelinePresetManages(managed.value, 'options.tasks.dragOriginOutline') ? {} : { dragOriginOutline: dragOrigin }),
    }
  }
  if (runtimeOptions) {
    options = {
      ...mergeTimelineOptions(undefined, resolveTimelinePresetValue(options, mergeTimelineOptions(options, runtimeOptions), managed.value, 'options')),
      timezone,
    }
  }
  const categorySelection = selectionByTarget.value
  const previousSelection = appliedOptions?.selectionHighlight
  // Keep the option in a live patch so removing the last category clears its resolver.
  if (categorySelection || (previousSelection && Object.hasOwn(previousSelection, 'resolve'))) {
    const native = options.selectionHighlight === false ? { enabled: false } : options.selectionHighlight
    const resolve = options.selectionHighlight === false ? undefined : options.selectionHighlight?.resolve
    options.selectionHighlight = {
      ...native,
      resolve: categorySelection && resolve
        ? item => categorySelection.resolve(item) ?? resolve(item)
        : categorySelection?.resolve ?? resolve,
    }
  }
  const authoredDrag = dragAppearance.value
  // Clear removed overrides in the mounted chart, whose options API applies patches.
  options.snap ??= null
  options.snapProximityPx ??= 0

  const liveDrag = options.interaction?.tasks?.dragAppearance
  if ((authoredDrag && runtimeOptions?.interaction?.tasks?.dragAppearance === undefined)
    || (liveDrag === undefined && appliedOptions?.interaction?.tasks?.dragAppearance !== undefined)) {
    options.interaction = {
      ...options.interaction,
      tasks: { ...options.interaction?.tasks, dragAppearance: authoredDrag?.options ?? null },
    }
  }
  options.grid = resolveTimelineGrid(options.grid)
  const sort = sortRules.value.runtime
  if (sort) {
    options = sort.options(options, Object.keys(preset.value.value?.provider.columnHeaders ?? {}))
  }
  const rowGrouping = grouping.value
  if (rowGrouping) {
    const { defaultExpanded, disclosureColumnId } = rowGrouping.settings
    const columns = options.groups?.columns?.length ? options.groups.columns : [groupingColumn]
    const tree = { ...options.groups?.tree, enabled: true }
    if (defaultExpanded !== undefined) {
      tree.defaultExpanded = defaultExpanded
    }
    if (disclosureColumnId !== undefined) {
      tree.disclosureColumnId = disclosureColumnId
    }
    const disclosure = columns.find(column => column.id === tree.disclosureColumnId) ?? columns[0]
    options.groups = {
      ...options.groups,
      tree: { ...tree, disclosureColumnId: disclosure.id },
      ...(rowGrouping.runtime.rowPresentation ? { rowPresentation: rowGrouping.runtime.rowPresentation } : {}),
      columns: rowGrouping.runtime.active
        ? columns.map(column => column === disclosure ? { ...column, data: groupedColumnData(column.data ?? groupTitle) } : column)
        : columns,
    }
  }
  if (options.groups?.rowPresentation === undefined && appliedOptions?.groups?.rowPresentation !== undefined) {
    options.groups = { ...options.groups, rowPresentation: null }
  }
  const labelWidth = group?.labelWidth.value
  if (labelWidth !== undefined) {
    const columns = options.groups?.visible === false ? [] : options.groups?.columns ?? []
    const authored = columns.length ? columns : [{ id: 'endge-label', title: '', width: labelWidth, data: blankColumnLabel }]
    const total = authored.reduce((sum, column) => sum + (column.width ?? 160), 0)
    let used = 0
    options.groups = {
      ...options.groups,
      visible: labelWidth > 0,
      columns: labelWidth <= 0
        ? []
        : authored.map((column, index) => {
            const width = index === authored.length - 1 ? labelWidth - used : labelWidth * (column.width ?? 160) / total
            used += width
            return { ...column, width }
          }),
    }
    options.resize = { ...options.resize, groupColumns: 'lazy' }
  }
  if (previewGroupsHidden) {
    options.groups = { ...options.groups, visible: !previewGroupsHidden.value && (options.groups?.visible ?? true) }
  }
  if (props.readonly || !preset.value.value) {
    options.interaction = mergeTimelineOptions(options, {
      interaction: {
        tasks: { drag: { moveGroup: { enabled: false }, moveTime: { enabled: false }, resizeStart: { enabled: false }, resizeEnd: { enabled: false } } },
        points: { drag: { moveTime: { enabled: false }, moveGroup: { enabled: false } } },
        links: { drag: { move: { enabled: false } } },
      },
    }).interaction
  }
  if (previewDrag.value) {
    options.interaction = mergeTimelineOptions(options, {
      interaction: { tasks: { drag: {
        moveGroup: { enabled: true },
        moveTime: { enabled: true },
        resizeStart: { enabled: true },
        resizeEnd: { enabled: true },
      } } },
    }).interaction
  }
  if (sourceSnapshot && (sourceSnapshot.input !== props.input.data || sourceSnapshot.version !== renderVersion.value)) {
    sourceSnapshot = undefined
  }
  const data: TimelineData = sourceSnapshot?.data ?? (props.input.data == null
    ? (base.data ?? EMPTY_TIMELINE_DATA)
    : readTimelineData(props.input.data))
  if (options.timeRange == null) {
    inferredRange ??= inferTimelineRange(data ?? EMPTY_TIMELINE_DATA)
    if (inferredRange) {
      options.timeRange = inferredRange
    }
  }
  const maxPreviewDuration = options.viewport?.maxDurationMs
  if (observePreview && maxPreviewDuration !== undefined) {
    options.timeRange = expandTimelinePreviewRange(options.timeRange ?? {}, maxPreviewDuration, previewRangeOrigin)
  }
  return { data, options }
}

function chartSnapshot(data: TimelineData): TimelineData {
  const snapshot = compactTimelineData(data)
  if (!previewDrag.value || !snapshot.tasks) {
    return snapshot
  }
  // This copy enables the drag gesture in the editor; the source data stays intact.
  return { ...snapshot, tasks: snapshot.tasks.map(task => ({ ...task, editable: true })) }
}

function updatePreviewTaskPositions(changedTasks: readonly TimelineTaskInput[]): void {
  if (!previewTaskMoves.value || !recipeData.tasks || !appliedOptions || !appliedData || !changedTasks.length) {
    return
  }

  const positions = new Map(changedTasks.map(task => [task.id, task]))
  let changed = false
  const tasks = recipeData.tasks.map((task) => {
    const position = task && positions.get(task.id)
    if (!position || (task.groupId === position.groupId && task.startTime === position.startTime && task.endTime === position.endTime)) {
      return task
    }
    changed = true
    return { ...task, groupId: position.groupId, startTime: position.startTime, endTime: position.endTime }
  })
  if (changed) {
    recipeData = { ...recipeData, tasks }
    sortRules.value.runtime?.invalidate()
    publishRecipePreview(presetConfig, { ...appliedOptions, profiles: appliedProfileSelection }, appliedData)
  }
}

function dispose(): void {
  const current = chart
  chart = undefined
  actionTarget = undefined
  dataChangedByAction = false
  syncEventBridge()
  markerLayer = undefined
  appliedMarkers = undefined
  liveMarkerTimes.value = new Map()
  previewTimeScaleRange.value = undefined
  previewTimeScaleManualZoom.value = false
  liveMarkerIssues.value = []
  for (const release of cleanup.splice(0)) {
    try {
      release()
    }
    catch (cause) {
      error.value = errorMessage(cause)
    }
  }
  try {
    current?.destroy()
  }
  catch (cause) {
    error.value = errorMessage(cause)
  }
}

function indexEntities(data: TimelineData): void {
  entityIds = {}
  if (!props.boundaryId) {
    return
  }
  for (const collection of timelineCollections) {
    const ids = new Set<string>()
    const rows = data[collection] ?? []
    for (const row of rows) {
      if (typeof row?.id === 'string') {
        ids.add(row.id)
      }
    }
    if (ids.size === rows.length) {
      entityIds[collection] = ids
    }
  }
}

function applyDataPatch(patch: RuntimeBoundaryPatch): boolean {
  const live = chart
  if (!live || patch.kind !== 'timeline-data-update' || patch.boundaryId !== props.boundaryId || patch.dataSnapshot == null) {
    return false
  }

  try {
    const data = readTimelineData(patch.dataSnapshot)
    // A group can change the selected recipe of any task in that group.
    const sort = sortRules.value.runtime
    const groupPatchNeedsTasks = sort?.taskReadsGroup && patch.updates?.some(update => update.collection === 'groups')
    const grouped = grouping.value?.runtime.active
    const replace = dataChangedByAction || groupPatchNeedsTasks || (grouped && patch.updates?.some(update => update.collection === 'groups')) || previewDrag.value
      || !patch.updates || (recipesReadGroup.value && patch.updates.some(update => update.collection === 'groups'))
      || patch.updates.some(update => !entityIds[update.collection]?.has(update.id))
    sort?.invalidate(replace ? undefined : patch.updates ?? undefined)
    recipeData = replace ? projectData(data) : grouped ? { ...data, groups: recipeData.groups } : data
    if (replace) {
      const range = live.getViewport().timeRange
      const snapshot = chartSnapshot(recipeData)
      live.data(snapshot, externalDataChange)
      dataChangedByAction = false
      indexEntities(snapshot)
      if (!sameTimelineRange(live.getViewport().timeRange, range)) {
        live.setViewport({ timeRange: range }, { source: 'timeline-sync' })
      }
    }
    else if (patch.updates?.length) {
      const updates: TimelineUpdates = {}
      for (const { collection, id, fields } of patch.updates) {
        (updates[collection] ??= []).push({ ...fields, id })
      }
      live.update(updates, externalDataChange)
    }
    sourceSnapshot = { input: props.input.data, version: renderVersion.value, data }
    appliedData = data
    if (observePreview && appliedOptions) {
      publishRecipePreview(presetConfig, { ...appliedOptions, profiles: appliedProfileSelection }, data)
    }
    return true
  }
  catch {
    // Reconcile via the renderer if the native chart cannot apply the change.
    return false
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => sameValue(value, b[index]))
  }
  return isTimelineRecord(a) && isTimelineRecord(b)
    && Object.getPrototypeOf(a) === Object.prototype && Object.getPrototypeOf(b) === Object.prototype
    && Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
}

function removedOptions(previous: unknown, next: unknown): boolean {
  return isTimelineRecord(previous) && (!isTimelineRecord(next)
    || Object.keys(previous).some(key => !Object.hasOwn(next, key)
      || (key !== 'dragAppearance' && removedOptions(previous[key], next[key]))))
}

function pinTooltip(id: string, definition: TimelineTooltipDefinition, focus: boolean): boolean {
  if (!chart || !tooltipAssets) {
    return false
  }
  const task = recipeData.tasks?.find(item => item.id === id)
  if (!task) {
    chart.tooltip.unpin()
    return false
  }
  const group = recipeData.groups?.find(item => item.id === task.groupId)
  const [names, locals] = JSON.parse(recipeScopeKey.value) as [string[], string[]]
  const prepared = prepareTimelineTooltips({ rules: [{ ...definition, id, when: 'true' }] }, names, locals)
  const taskIds = chart.getSelectedTaskIds()
  const selected = taskIds.length === 1 ? recipeData.tasks?.find(item => item?.id === taskIds[0]) ?? null : null
  const evaluate = (source: string) => prepared.evaluate(source, recipeContext.value, task, group, { pointer: null, selection: { taskIds, task: selected } })
  if (focus) {
    chart.focusOnTask(id, { vAlign: 'center', hAlign: 'center', select: false })
  }
  return chart.tooltip.pin(id, { spec: createTimelineTooltipSpec(definition, evaluate, tooltipAssets, task) })
}

function isPortablePresetValue(value: unknown, seen = new Set<object>()): boolean {
  if (value === undefined || value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
  }
  if (typeof value !== 'object' || seen.has(value) || Object.getOwnPropertySymbols(value).length) {
    return false
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    return false
  }
  seen.add(value)
  const portable = Object.values(value).every(item => isPortablePresetValue(item, seen))
  seen.delete(value)
  return portable
}

function publishRecipePreview(base: Partial<TimelineChartMountConfig>, options: NonNullable<TimelineChartMountConfig['options']>, source: TimelineData) {
  if (!observePreview || props.sourceStart === undefined) {
    return
  }
  const profiles = [...new Set([...Object.keys(base.taskProfiles?.profiles ?? {}), ...Object.keys(base.visualProfiles?.backgroundProfiles ?? {})])]
  const ids = new Set(profiles)
  const defaultProfile = options.profiles?.tasks?.default ?? base.defaultTaskProfile ?? base.taskProfiles?.defaultProfileId
  const profileByTask = new Map<string, string>()
  if (ids.size) {
    for (const task of [
      ...(recipeData.tasks ?? []).flatMap(item => item ? [{ ...item, type: 'range' as const }] : []),
      ...(recipeData.backgrounds ?? []).flatMap(item => item ? [{ ...item, type: 'background' as const }] : []),
    ]) {
      const profile = task.type === 'background' ? inheritedTimelineBackgroundProfile(base, options, task) : inheritedTimelineProfile(base, options, task)
      if (profile && ids.has(profile)) {
        profileByTask.set(task.id, profile)
      }
      else if (defaultProfile && ids.has(defaultProfile)) {
        profileByTask.set(task.id, defaultProfile)
      }
    }
  }
  const previous = clearRecipePreview
  clearRecipePreview = observePreview({
    sourceStart: props.sourceStart,
    chartKey: props.chartKey,
    title: title.value || undefined,
    data: recipeData,
    sourceData: source,
    sourceGroups: source.groups,
    groupColumns: options.groups?.columns?.flatMap(({ id, title }) => id ? [{ id, title: title ?? id }] : []),
    sampleGroupCell(id, group) {
      void previewGroupColumnRevision.value
      const live = chart?.options()
      const column = live?.groups.columns.find(column => column.id === id)
      if (!column || !live) {
        return
      }
      return {
        value: group ? column.data(group) : '',
        width: column.width,
        height: live.tasks.height + 2 * live.groups.paddingY,
      }
    },
    sampleGroupRow(group) {
      void previewGroupColumnRevision.value
      const live = chart?.options()
      if (!live) {
        return
      }
      const level = (group as (TimelineGroupInput & { groupingLevel?: number }) | undefined)?.groupingLevel ?? 1
      const width = live.groups.columns.reduce((sum, column) => sum + column.width, 0)
      // The full-width template reserves its tree marker and 8px of padding on each side.
      const inset = 24 + 16 + (level - 1) * (live.groups.tree?.indent ?? 18)
      return {
        width: Math.max(1, width - inset),
        height: live.tasks.height + 2 * live.groups.paddingY,
      }
    },
    presetName: typeof props.input.preset === 'string' ? props.input.preset : undefined,
    presetResolved: Boolean(preset.value.value),
    presetError: preset.value.error || undefined,
    presetOptions: base.options,
    presetModuleVersion: props.modulePresetVersion,
    presetHeight: base.height,
    presetPortable: !preset.value.value?.provider.mounted && !preset.value.value?.provider.columnHeaders
      && !declaredPreset.value?.profiles && Object.keys(base).every(key => key === 'options' || key === 'height')
      && isPortablePresetValue(base.options),
    timeScaleWindowMs: previewTimeScaleWindowMs,
    timeScaleRange: previewTimeScaleRange,
    timeScaleManualZoom: previewTimeScaleManualZoom,
    focusTimeScaleWindow,
    setTimeScalePreviewLevels,
    timeScaleLocale: options.locale || 'ru-RU',
    grid: resolveTimelineGrid(options.grid),
    gridThemeTokens: base.themes?.findLast(theme => theme.id === (runtimeTheme ?? base.theme ?? props.theme ?? 'light'))?.tokens,
    profiles,
    editableRecipes: {
      ...preset.value.value?.provider.editableRecipes,
      ...preset.value.value?.definition?.profiles,
    },
    defaultProfile,
    profileByTask,
    taskHeight: options.tasks?.height,
    markerTimezone: options.timezone,
    markerLocale: markerLocale.value,
    markerTimes: liveMarkerTimes.value,
    liveMarkerTimes,
    placeConfiguredMarker: markerLayer ? placeConfiguredMarker : undefined,
    personalMarkers: markerLayer && (markers.value?.variants.length || personalMarkers.value.length)
      ? {
          items: personalMarkers,
          begin: beginMarker,
          remove: (id) => {
            const marker = markerLayer?.controller.get(id)
            if (!props.readonly && marker && isPersonalTimelineMarker(marker) && marker.closable !== false) {
              markerLayer?.controller.remove(id)
            }
          },
        }
      : undefined,
    sortHeaders: Object.keys(preset.value.value?.provider.columnHeaders ?? {}),
    sortIssue: sortRules.value.error,
    inspectSortFilters: sortRules.value.runtime?.inspect,
    inspectSortSample: sortRules.value.runtime?.inspectSample,
    focusGroup(id) {
      chart?.focusOnGroup(id, 'center')
    },
    setGroupExpanded(id, expanded) {
      if (!chart) {
        return
      }
      const groups = new Map(chart.getData().groups?.flatMap(group => group ? [[group.id, group]] : []) ?? [])
      const ancestors = new Set<string>()
      for (let parent = groups.get(id)?.parentId; parent && parent !== id && !ancestors.has(parent); parent = groups.get(parent)?.parentId) {
        ancestors.add(parent)
      }
      for (const parent of [...ancestors].reverse()) {
        chart.setGroupExpanded(parent, true)
      }
      chart.setGroupExpanded(id, expanded)
      chart.focusOnGroup(id, 'center')
    },
    inspectGroupAppearance(column, group) {
      return groupAppearance.value?.runtime.rule(column, group)?.id
    },
    focusMarker,
    pinTooltip,
    unpinTooltip: () => chart?.tooltip.unpin(),
    expressionBindings: recipeContext.value
      ? { ...recipeContext.value.props, ...recipeContext.value.locals, props: recipeContext.value.props }
      : undefined,
    expressionContext: recipeContext.value,
  })
  previous?.()
}

async function reconcile(): Promise<void> {
  const currentGeneration = ++generation
  if (!active || !showCanvas.value) {
    dispose()
    return
  }
  try {
    // The visual editor can inspect authored recipes using the standard Timeline.
    if (preset.value.error && !observePreview) {
      throw new Error(preset.value.error)
    }
    timeline ??= await loadVueModuleTimeline()
    if (currentGeneration !== generation || !active || !target.value) {
      return
    }
    const selectedPreset = preset.value.value
    const nextPreset = {
      name: props.input.preset,
      version: props.modulePresetVersion,
      settings: selectedPreset?.settings,
      compact: compact.value,
    }
    const presetChanged = selectedPreset?.provider !== mountedProvider
      || selectedPreset?.definition !== mountedDefinition || !sameValue(nextPreset, mountedPreset)
    const context: TimelinePresetContext = { settings: selectedPreset?.settings ?? {}, collapsed: collapsed.value }
    const base = presetChanged ? selectedPreset?.provider.configure?.(context) ?? {} : presetConfig
    const { data, options } = configuration(base)
    const dataChanged = appliedData !== data || appliedRenderVersion !== renderVersion.value || appliedGrouping !== grouping.value
    if (dataChanged) {
      sortRules.value.runtime?.invalidate()
    }
    if (dataChanged || !chart) {
      recipeData = projectData(data)
    }
    const selection = options.profiles
    const recipes = taskRecipes.value
    const recipesChanged = appliedRecipes !== recipes && (appliedRecipes?.length !== recipes.length
      || recipes.some((node, index) => {
        const previous = appliedRecipes?.[index]
        return node.id !== previous?.id || !sameValue(node.props, previous?.props)
      }))
    const selectionChanged = !sameValue(appliedProfileSelection, selection)
    const bindingsChanged = appliedRecipeContext?.props !== recipeContext.value?.props
      || !sameValue(appliedRecipeContext?.locals, recipeContext.value?.locals)
    const recipeContextChanged = recipeExpressions.value.length > 0 && (bindingsChanged
      || appliedRecipeContext?.context !== recipeContext.value?.context
      || appliedRecipeTimezone !== recipeTimezone.value)
    const replacementsChanged = appliedReplacements !== profileReplacements.value
    if (recipesChanged || selectionChanged || presetChanged || replacementsChanged) {
      localProfiles = createTimelineRecipeProfiles(base, { profiles: selection }, recipes, () => ({
        data: recipeData,
        context: recipeContext.value,
      }), timeline.TimelineAssets, `${timelineId}-recipes`, profileReplacements.value)
    }
    if (localProfiles) {
      options.profiles = {
        ...selection,
        tasks: { ...selection?.tasks, by: localProfiles.select },
        ...(localProfiles.selectBackground ? { backgrounds: { ...selection?.backgrounds, by: localProfiles.selectBackground } } : {}),
      }
    }
    const tooltips = preparedTooltips.value?.prepared
    const overrides = localProfiles?.tooltips
    const hasScopedTooltips = Boolean(overrides?.size)
    const columns = groupAppearance.value?.runtime
    const columnDefinitions = columns?.tooltipDefinitions ?? []
    const definitions = [...(overrides?.values() ?? [])].flatMap(({ recipe, base, variants }) =>
      [recipe, base, ...variants.values()].filter(item => item !== undefined))
    const fills = timelineTooltipFills(tooltips?.settings, [...definitions, ...columnDefinitions])
    const fillKey = JSON.stringify(fills)
    const tooltipFillsChanged = fillKey !== tooltipFillKey
    if (!tooltipAssets || tooltipFillsChanged) {
      tooltipAssets = createRecipeAssets(timeline.TimelineAssets, `${timelineId}-tooltips`)
      for (const fill of fills) {
        tooltipAssets.ref(fill)
      }
      tooltipFillKey = fillKey
    }
    const fallback = Boolean(options.tooltip || base.visuals?.tooltip)
    const columnRuntime = columnDefinitions.length || tooltips ? columns : undefined
    const tooltipChanged = tooltips !== appliedTooltipRuntime?.source || tooltipFillsChanged
      || (hasScopedTooltips ? overrides : undefined) !== appliedTooltipRuntime?.overrides
      || columnRuntime !== appliedTooltipRuntime?.columns
      || Boolean((tooltips || hasScopedTooltips || columnDefinitions.length) && (appliedTooltipRuntime?.context !== recipeContext.value
        || appliedTooltipRuntime?.fallback !== fallback))
    if (tooltipChanged) {
      const [names, locals] = JSON.parse(recipeScopeKey.value) as [string[], string[]]
      const columnExpressions = columnDefinitions.length
        ? prepareTimelineTooltips({ rules: [] }, names, locals, columnDefinitions)
        : undefined
      appliedTooltipRuntime = tooltips || hasScopedTooltips || columnDefinitions.length
        ? {
            source: tooltips,
            overrides: hasScopedTooltips ? overrides : undefined,
            columns: columnRuntime,
            fallback,
            context: recipeContext.value,
            resolve: timelineTooltipResolver(tooltips, () => recipeContext.value, tooltipAssets, overrides, columnRuntime, columnExpressions, fallback),
          }
        : undefined
    }
    if (appliedTooltipRuntime) {
      options.tooltip = { enabled: true, ...options.tooltip, resolveHover: appliedTooltipRuntime.resolve }
    }
    else if (!options.tooltip && !base.visuals?.tooltip) {
      options.tooltip = { enabled: false }
    }
    const theme = runtimeTheme ?? base.theme ?? props.theme ?? 'light'
    const old = chart?.getViewport()
    const authoredRange = readTimelineRange(options.timeRange)
    const rangeChanged = !sameTimelineRange(readTimelineRange(appliedOptions?.timeRange), authoredRange)
    const previewRange = previewTimeScaleLevels.value ? old?.timeRange : undefined
    const desiredRange = previewRange ?? group?.viewport() ?? (rangeChanged ? authoredRange : old?.timeRange)

    const nextMarkers = markers.value
    const markersChanged = !sameValue(appliedMarkers, nextMarkers)
    const previewDragChanged = appliedPreviewDrag !== previewDrag.value
    if (!chart || Boolean(markerLayer) !== Boolean(nextMarkers) || presetChanged || tooltipFillsChanged || recipesChanged || replacementsChanged || (localProfiles && selectionChanged) || removedOptions(appliedOptions, options)) {
      dispose()
      const mountOptions = desiredRange ? { ...options, timeRange: { ...options.timeRange, ...desiredRange } } : options
      const snapshot = chartSnapshot(recipeData)
      if (nextMarkers) {
        markerLayer = createEndgeTimelineMarkers(
          timeline,
          (next) => {
            if (!sameValue(personalMarkers.value, next)) {
              personalMarkers.value = next
              if (canPersistMarkers()) {
                props.recipeContext?.runtimeState?.set(markerStateKey.value, 'personal-markers', next)
              }
            }
          },
          (configured, issues) => {
            if (observePreview) {
              const times = configuredMarkerTimes(configured)
              if (times.size !== liveMarkerTimes.value.size || [...times].some(([id, time]) => liveMarkerTimes.value.get(id) !== time)) {
                liveMarkerTimes.value = times
              }
              if (!sameValue(liveMarkerIssues.value, issues)) {
                liveMarkerIssues.value = issues
              }
            }
          },
          () => props.readonly === true,
        )
        markerLayer.sync(nextMarkers, personalMarkers.value)
      }
      const tooltipBundle = tooltipAssets.bundle()
      const localAssets = [localProfiles?.assets, tooltipBundle].filter(asset => asset !== undefined)
      const handle = timeline.TimelineChart.mount(target.value, {
        ...base,
        ...(markerLayer ? { plugins: [...base.plugins ?? [], markerLayer.plugin] } : {}),
        ...(localProfiles ? { taskProfiles: localProfiles.taskProfiles } : {}),
        ...(localAssets.length ? { assets: [...(base.assets ?? []), ...localAssets] } : {}),
        id: timelineId,
        theme,
        data: snapshot,
        options: mountOptions,
        ...(selectedPreset?.provider.columnHeaders
          ? {
              visuals: {
                ...base.visuals,
                groupColumnHeader(header) {
                  const name = sortRules.value.runtime?.rendererFor(header.column.id)
                  const headers = selectedPreset.provider.columnHeaders
                  const render = name && headers && Object.hasOwn(headers, name) ? headers[name] : undefined
                  return render?.(header) ?? base.visuals?.groupColumnHeader?.(header)
                },
              },
            }
          : {}),
        width: group ? '100%' : base.width ?? '100%',
        height: '100%',
      })
      chart = handle
      if (selectPreviewElement) {
        cleanup.push(
          handle.on(timeline.TimelineEvents.Click, (event) => {
            if (event.area === 'task' || event.area === 'background' || event.area === 'task-group') {
              const kind = event.area === 'background' ? 'background' : timelineIntervalRecipeTarget(event.task) ?? 'summary'
              selectPreviewElement(props.chartKey, { id: event.task.id, kind })
            }
            else if (event.area === 'group' && event.group) {
              selectPreviewElement(props.chartKey, { id: event.group.id, kind: 'group' })
            }
            else if (event.area === 'chart' || event.area === 'ungrouped') {
              selectPreviewElement(props.chartKey)
            }
          }),
          handle.on(timeline.TimelineEvents.PointClick, ({ point }) => selectPreviewElement(props.chartKey, { id: point.id, kind: 'point' })),
          handle.on(timeline.TimelineEvents.LinkClick, ({ link }) => selectPreviewElement(props.chartKey, { id: link.id, kind: 'link' })),
          handle.on(timeline.TimelineEvents.SelectionChanged, ({ next, reason }) => {
            if (reason !== 'click' && !next.taskIds.length && !next.pointIds.length && !next.linkIds.length) {
              selectPreviewElement(props.chartKey)
            }
          }),
        )
      }
      if (observePreview) {
        previewTimeScaleRange.value = handle.getViewport().timeRange
        cleanup.push(handle.on(timeline.TimelineEvents.ViewportChanged, ({ changed, current, previous, origin }) => {
          if (changed.includes('timeRange')) {
            const { start, end } = current.timeRange
            previewTimeScaleRange.value = current.timeRange
            if (end - start !== previous.timeRange.end - previous.timeRange.start) {
              previewTimeScaleManualZoom.value = origin === 'user'
            }
          }
        }))
      }
      if (old && tooltipFillsChanged) {
        handle.setViewport({ mainScrollY: old.mainScrollY, ungroupedScrollY: old.ungroupedScrollY }, { source: 'timeline-sync' })
      }
      if (markerLayer) {
        let formatter: Intl.DateTimeFormat | undefined
        let formatKey = ''
        cleanup.push(markerLayer.attach(handle, () => {
          const timezone = personalMarkerTimezone.value ?? options.timezone
          const key = JSON.stringify([markerLocale.value, timezone])
          if (!formatter || key !== formatKey) {
            formatKey = key
            formatter = new Intl.DateTimeFormat(markerLocale.value, { timeZone: timezone, hour: '2-digit', minute: '2-digit' })
          }
          return formatter
        }))
      }
      if (observePreview) {
        cleanup.push(handle.on(timeline.TimelineEvents.BeforeTaskDragEnd, ({ event }) => {
          if (previewDrag.value && !previewTaskMoves.value) {
            event.preventDefault()
          }
        }))
        cleanup.push(
          handle.on(timeline.TimelineEvents.GroupColumnResizeEnd, () => { previewGroupColumnRevision.value++ }),
          handle.on(timeline.TimelineEvents.TaskDragEnd, ({ task }) => updatePreviewTaskPositions([task.item])),
          handle.on(timeline.TimelineEvents.HistoryUndo, () => updatePreviewTaskPositions(handle.getData().tasks ?? [])),
          handle.on(timeline.TimelineEvents.HistoryRedo, () => updatePreviewTaskPositions(handle.getData().tasks ?? [])),
        )
      }
      indexEntities(snapshot)
      const detach = group?.attach(props.chartKey, handle, timeline.TimelineChart)
      if (detach) {
        cleanup.push(detach)
      }
      actionTarget = createTimelineActionTarget(handle, {
        isMounted: () => chart === handle,
        readonly: () => props.readonly === true,
        markerLayer: () => markerLayer,
        invalidateData: () => {
          dataChangedByAction = true
          sortRules.value.runtime?.invalidate()
        },
        setOptions: async (patch) => {
          const previous = runtimeOptions
          const next = patch ? mergeTimelineOptions(previous, patch) : undefined
          runtimeOptions = next
          await reconcile()
          if (error.value && runtimeOptions === next) {
            const message = error.value
            runtimeOptions = previous
            await reconcile()
            throw new Error(message)
          }
        },
        setTheme: (id) => {
          handle.setTheme(id)
          runtimeTheme = id
          appliedTheme = id
        },
      })
      const unregister = props.registerActions?.(actionTarget)
      if (unregister) {
        cleanup.push(unregister)
      }
      syncEventBridge()
      if (group) {
        cleanup.push(handle.on(timeline.TimelineEvents.GroupColumnResizeEnd, () => {
          group.resizeLabels(handle.options().groups.columns.reduce((sum, column) => sum + column.width, 0))
        }))
      }
      const release = selectedPreset?.provider.mounted?.(handle, context)
      if (release) {
        cleanup.push(release)
      }
    }
    else {
      const live = chart
      if (markersChanged && nextMarkers) {
        markerLayer?.sync(nextMarkers, personalMarkers.value)
      }
      if (theme !== appliedTheme) {
        live.setTheme(theme)
      }
      const range = live.getViewport().timeRange
      if (dataChanged || previewDragChanged) {
        const snapshot = chartSnapshot(recipeData)
        live.data(snapshot, externalDataChange)
        dataChangedByAction = false
        indexEntities(snapshot)
      }
      const previous = (appliedOptions ?? {}) as Record<string, unknown>
      const patch = Object.fromEntries(Object.entries(options).filter(([key, value]) => !sameValue(previous[key], value)))
      if (previewGroupsHidden && patch.groups && appliedOptions?.groups && options.groups) {
        const { visible: previousVisibility, ...previousGroups } = appliedOptions.groups
        const { visible, ...groups } = options.groups
        if (visible !== previousVisibility && sameValue(previousGroups, groups)) {
          patch.groups = { visible }
        }
      }
      // The store merges options, while the renderer reads profiles from the latest patch.
      if (options.profiles && ((localProfiles && recipeContextChanged) || Object.keys(patch).length)) {
        patch.profiles = options.profiles
      }
      if (Object.keys(patch).length) {
        if (patch.groups && options.groups?.sort && sameValue(appliedOptions?.groups?.sort, options.groups.sort)) {
          patch.groups = { ...options.groups, sort: live.options().groups.sort }
        }
        if (patch.timeRange && !rangeChanged) {
          patch.timeRange = { ...options.timeRange, ...range }
        }
        live.options(patch)
      }
      const preserved = desiredRange ?? range
      if (!sameTimelineRange(live.getViewport().timeRange, preserved)) {
        live.setViewport({ timeRange: preserved }, { source: 'timeline-sync' })
      }
    }
    appliedMarkers = nextMarkers
    appliedPreviewDrag = previewDrag.value
    mountedPreset = nextPreset
    mountedProvider = selectedPreset?.provider
    mountedDefinition = selectedPreset?.definition
    presetConfig = base
    presetHeight.value = base.height
    if (observePreview && (!clearRecipePreview || appliedSourceStart !== props.sourceStart || dataChanged
      || presetChanged || tooltipChanged || markersChanged || theme !== appliedTheme || !sameValue(appliedOptions?.grid, options.grid) || appliedSortRules !== sortRules.value || selectionChanged || bindingsChanged || appliedRecipeContext?.context !== recipeContext.value?.context
      || appliedGroupAppearance !== groupAppearance.value || !sameValue(appliedOptions?.groups?.columns, options.groups?.columns)
      || appliedOptions?.groups?.paddingY !== options.groups?.paddingY
      || appliedOptions?.timezone !== options.timezone || appliedOptions?.locale !== options.locale || appliedOptions?.tasks?.height !== options.tasks?.height)) {
      publishRecipePreview(base, { ...options, profiles: selection }, data)
    }
    appliedOptions = options
    personalMarkerTimezone.value = options.timezone
    appliedTheme = theme
    appliedData = data
    appliedRenderVersion = renderVersion.value
    appliedRecipes = recipes
    appliedReplacements = profileReplacements.value
    appliedProfileSelection = selection
    appliedSortRules = sortRules.value
    appliedGrouping = grouping.value
    appliedGroupAppearance = groupAppearance.value
    appliedRecipeContext = recipeContext.value
    appliedSourceStart = props.sourceStart
    appliedRecipeTimezone = recipeTimezone.value
    error.value = ''
  }
  catch (cause) {
    dispose()
    mountedPreset = undefined
    error.value = errorMessage(cause)
  }
  finally {
    if (generation === currentGeneration) {
      loading.value = false
    }
  }
}

function startResize(event: PointerEvent): void {
  if (event.button !== 0 || !group) {
    return
  }
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  handle.focus()
  handle.setPointerCapture(event.pointerId)
  resizeStart = { pointer: event.pointerId, y: event.clientY, height: panelHeight.value }
}

function moveResize(event: PointerEvent): void {
  if (resizeStart?.pointer === event.pointerId) {
    group?.resize(props.chartKey, clampHeight(resizeStart.height + event.clientY - resizeStart.y))
  }
}

function resizeWithKey(event: KeyboardEvent): void {
  const step = event.shiftKey ? 40 : 10
  const value = event.key === 'ArrowUp'
    ? panelHeight.value - step
    : event.key === 'ArrowDown'
      ? panelHeight.value + step
      : event.key === 'Home' ? minimum.value : undefined
  if (value !== undefined) {
    event.preventDefault()
    group?.resize(props.chartKey, clampHeight(value))
  }
}

watch(() => props.observedEvents, (next, previous) => {
  if (next.length !== previous.length || next.some((event, index) => event !== previous[index])) {
    syncEventBridge()
  }
})
watch(() => chartAttribute('collapsed'), (value) => {
  collapsed.value = value === true
}, { immediate: true })
watch(() => props.boundaryId, (id, _previous, onCleanup) => {
  if (boundaries && id) {
    onCleanup(boundaries.register(id, { applyPatch: applyDataPatch }))
  }
}, { immediate: true })
watch([
  () => props.input,
  renderVersion,
  columnNodes,
  taskRecipes,
  profileReplacements,
  preparedTooltips,
  markers,
  sortRules,
  recipeScopeKey,
  previewDrag,
  previewTimeScaleLevels,
  () => previewInteraction?.value,
  columnTimezone,
  columnLocale,
  declaredColumns,
  recipeTimezone,
  () => observePreview || columnNodes.value.length || recipeExpressions.value.length
    || props.input['group-appearance'] || declaredPreset.value?.groupAppearance || props.input.grouping || declaredPreset.value?.grouping
    || props.input['interaction-appearance'] || declaredPreset.value?.interactionAppearance?.dragAppearance || props.input['tooltip-settings'] || declaredPreset.value?.tooltips
    ? recipeContext.value
    : undefined,
  () => props.modulePreset,
  () => props.modulePresetVersion,
  () => props.readonly,
  () => props.theme,
  showCanvas,
  compact,
  () => group?.labelWidth.value,
  () => previewGroupsHidden?.value,
], () => {
  void reconcile()
}, { flush: 'post' })
onMounted(() => {
  active = true
  void reconcile()
})
onBeforeUnmount(() => {
  active = false
  generation++
  clearRecipePreview?.()
  dispose()
})
</script>

<template>
  <section v-show="visibleInPreview" v-bind="$attrs" class="endge-timeline-chart" :aria-label="title || undefined" :class="{ 'endge-timeline-chart--collapsed': collapsed }">
    <header v-if="title" class="endge-timeline-chart__title">
      {{ title }}
    </header>
    <div v-if="showCanvas && (personalMarkers.length || (!observePreview && markers?.variants.length))" class="endge-timeline-chart__marker-tools">
      <template v-if="!observePreview && !readonly">
        <button v-if="personalVariantKinds.line" type="button" :title="markerToolbar.line" @click="beginMarker('line')">
          <Flag :size="14" aria-hidden="true" />{{ markerToolbar.line }}
        </button>
        <button v-if="personalVariantKinds.range" type="button" :title="markerToolbar.range" @click="beginMarker('range')">
          {{ markerToolbar.range }}
        </button>
      </template>
      <button v-if="hasClosablePersonal && !readonly" type="button" :aria-label="markerToolbar.clear" :title="markerToolbar.clear" @click="clearPersonalMarkers">
        <Trash2 :size="14" aria-hidden="true" />
      </button>
      <details v-if="!observePreview" class="endge-timeline-chart__personal-markers">
        <summary>{{ markerToolbar.personal }}</summary>
        <div class="endge-timeline-chart__personal-marker-panel">
          <ul v-if="personalMarkerRows.length">
            <li v-for="marker in personalMarkerRows" :key="marker.id">
              <button type="button" class="endge-timeline-chart__personal-marker-link" @click="focusMarker(marker.time)">
                <span v-if="marker.label">{{ marker.label }}</span>
                <span>{{ marker.displayTime }}</span>
              </button>
              <button
                v-if="marker.closable && !readonly"
                type="button"
                :aria-label="`${markerToolbar.remove} · ${marker.label || marker.displayTime}`"
                :title="markerToolbar.remove"
                @click="markerLayer?.controller.remove(marker.id)"
              >
                <Trash2 :size="14" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else>
            {{ markerToolbar.empty }}
          </p>
        </div>
      </details>
    </div>
    <div v-if="observePreview && markerIssues.length" class="endge-timeline-chart__marker-issues" role="status">
      {{ markerIssues.join(' · ') }}
    </div>
    <div v-if="showCanvas" class="endge-timeline-chart__surface" :style="{ height: `${viewportHeight}px` }">
      <div ref="target" class="endge-timeline-chart__canvas" :tabindex="markers?.variants.length && !readonly ? 0 : undefined" />
      <div v-if="error" class="endge-timeline-chart__status" role="alert">
        {{ error }}
      </div>
      <div v-else-if="loading" class="endge-timeline-chart__status" role="status">
        Загрузка Timeline…
      </div>
    </div>
    <button
      v-if="group || collapsed"
      type="button"
      class="endge-timeline-chart__collapse"
      :aria-expanded="!collapsed"
      :aria-label="collapsed ? 'Развернуть диаграмму Timeline' : 'Свернуть диаграмму Timeline'"
      @click="collapsed = !collapsed"
    >
      <ChevronDown v-if="collapsed" :size="16" aria-hidden="true" />
      <ChevronUp v-else :size="16" aria-hidden="true" />
    </button>
    <div
      v-if="showSplitter"
      class="endge-timeline-chart__splitter"
      role="separator"
      tabindex="0"
      aria-orientation="horizontal"
      aria-label="Высота графика Timeline"
      :aria-valuenow="panelHeight"
      :aria-valuemin="minimum"
      :aria-valuemax="maximum"
      @pointerdown="startResize"
      @pointermove="moveResize"
      @lostpointercapture="resizeStart = undefined"
      @keydown="resizeWithKey"
    />
  </section>
</template>

<style scoped>
.endge-timeline-chart { position: relative; min-width: 0; flex-shrink: 0; }
.endge-timeline-chart__title {
  min-height: 1.875rem;
  padding: .375rem 3rem .375rem .625rem;
  color: inherit;
  font-size: .875rem;
  font-weight: 600;
}
.endge-timeline-chart--collapsed { min-height: 32px; }
.endge-timeline-chart__collapse {
  position: absolute;
  top: 4px;
  inset-inline-end: 20px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--endge-border, GrayText);
  border-radius: 4px;
  background: var(--endge-surface, Canvas);
  color: inherit;
  cursor: pointer;
}
@media (hover: hover) {
  .endge-timeline-chart:not(.endge-timeline-chart--collapsed):not(:hover) > .endge-timeline-chart__collapse:not(:focus-visible) {
    opacity: 0;
    pointer-events: none;
  }
}
.endge-timeline-chart__surface { position: relative; width: 100%; }
.endge-timeline-chart__canvas { width: 100%; height: 100%; overflow: hidden; }
.endge-timeline-chart__status { position: absolute; inset: 0; display: grid; place-content: center; padding: 12px; background: var(--endge-surface, Canvas); }
.endge-timeline-chart__splitter { position: relative; height: 8px; cursor: row-resize; touch-action: none; }
.endge-timeline-chart__splitter::after { content: ''; position: absolute; inset: 3px 0; background: currentColor; opacity: .18; }
.endge-timeline-chart__splitter:hover::after, .endge-timeline-chart__splitter:focus-visible::after { opacity: .6; }
</style>

<style scoped>
.endge-timeline-chart__marker-tools {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
  padding: 4px 8px;
}

.endge-timeline-chart__marker-tools button,
.endge-timeline-chart__personal-markers summary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border: 1px solid currentColor;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
}

.endge-timeline-chart__personal-marker-panel {
  position: absolute;
  z-index: 1;
  inset-block-start: 100%;
  inset-inline-start: 8px;
  width: min(20rem, calc(100% - 16px));
  max-height: 12rem;
  overflow: auto;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid var(--endge-border, GrayText);
  border-radius: 6px;
  background: var(--endge-surface, Canvas);
  font-size: 12px;
}

.endge-timeline-chart__personal-marker-panel p,
.endge-timeline-chart__personal-marker-panel ul {
  margin: 0;
}

.endge-timeline-chart__personal-marker-panel ul {
  display: grid;
  gap: 4px;
  padding: 0;
  list-style: none;
}

.endge-timeline-chart__personal-marker-panel li {
  display: flex;
  align-items: center;
  gap: 4px;
}

.endge-timeline-chart__personal-marker-panel .endge-timeline-chart__personal-marker-link {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
  overflow-wrap: anywhere;
  text-align: start;
}

.endge-timeline-chart__marker-issues {
  padding: 4px 8px;
  font-size: 12px;
}
</style>
