import type { ComponentSFCInteractionTriggerSet, RComponentSFC_IR_Value, TimelineConfiguredMarker, TimelineMarkerAppearance, TimelineMarkerArea, TimelineMarkerLabelAppearance, TimelineMarkerSettings, TimelineMarkerValue } from '@endge/core'
import type { TimelineChartHandle, TimelineMarker, TimelineMarkerCreateOptions, TimelineTaskInput } from '@nova-lab/timeline'
import type { ComputedRef } from 'vue'
import type { VueModuleHost } from '@/services/modules/vue-module'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFCExpression, isTimelineMarkerExpression, isTimelineMarkerModifier, listTimelineConfiguredMarkers, listTimelinePersonalMarkerVariants, matchesComponentSFCInteractionTrigger, readTimelinePersonalMarkerTrigger, resolveTimelineMarkerVisual } from '@endge/core'
import { computed, shallowRef } from 'vue'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'
import { createSFCInteractionTriggerEvent, ensureSFCInteractionKeyState, resolveSFCInteractionPlatform } from '@/ui/render/sfc/SFCRender_Interaction'
import { createTimelineTime, withTimelineExpressionContext } from './timeline-expression-context'

export type ConfiguredMarkerPosition
  = | { kind: 'line', time: number }
    | { kind: 'range', time: number, endTime: number }

const configuredPrefix = 'endge:configured:'
type ReadValue = (value: TimelineMarkerValue<unknown>) => unknown

interface MarkerInteraction {
  selection: { taskIds: readonly string[], task: TimelineTaskInput | null }
  now: number
  drag: {
    task: TimelineTaskInput
    targetGroupId: string | null
    startTime: number
    endTime: number
    startLabel: string
    endLabel: string
    mode: 'full' | 'start-time' | 'end-time'
  } | null
}

interface PersonalVariant {
  id: string
  name: string
  area?: TimelineMarkerArea
  trigger: ComponentSFCInteractionTriggerSet
  shortcut?: string
  kind?: 'line' | 'range'
  resolveAppearance: (interaction?: MarkerInteraction) => TimelineMarkerCreateOptions
}

export type PersonalTimelineMarker = Extract<TimelineMarker, { time: number } | { startTime: number }>

function markerAppearanceExpressions(marker: TimelineMarkerAppearance) {
  return [
    marker.label,
    marker.visual?.startLabel?.text,
    marker.visual?.endLabel?.text,
    ...Object.values(marker.visual?.expressions ?? {}).map(expression => ({ expression })),
  ]
}

interface MarkerResolution {
  marker?: TimelineMarker
  issue?: string
}

function markerTime(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(new Date(value).getTime()) ? value : undefined
  }
  if (typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    const time = Date.parse(value)
    return Number.isFinite(time) ? time : undefined
  }
}

export function compileTimelineMarkerExpressions(
  settings: TimelineMarkerSettings,
  props: readonly string[],
  locals: readonly string[],
) {
  const sources = new Map<string, RComponentSFC_IR_Value | Error>()
  for (const value of [
    ...listTimelineConfiguredMarkers(settings).flatMap(marker => marker.paused ? [] : [marker.when, marker.time, marker.endTime, ...markerAppearanceExpressions(marker)]),
    ...listTimelinePersonalMarkerVariants(settings).flatMap(variant => variant.paused
      ? []
      : [
          variant.modifier,
          variant.shortcut,
          variant.trigger,
          ...markerAppearanceExpressions(variant),
        ]),
  ]) {
    if (!isTimelineMarkerExpression(value) || sources.has(value.expression)) {
      continue
    }
    const result = compileComponentSFCExpression(value.expression, { props, locals: [...locals, '$timeline'] })
    const error = result.diagnostics.find(diagnostic => diagnostic.severity === 'error')
    sources.set(value.expression, error ? new Error(error.message) : result.value)
  }
  return sources
}

function markerAppearance(value: TimelineMarkerAppearance, read: ReadValue) {
  const labelText = (value: TimelineMarkerValue<string> | undefined) => {
    const text = read(value)
    if (text != null && typeof text !== 'string') {
      throw new TypeError('Подпись метки должна быть строкой.')
    }
    return text ?? undefined
  }
  const readLabel = (label: TimelineMarkerLabelAppearance | undefined) =>
    label && { ...label, text: labelText(label.text) }
  const paint = resolveTimelineMarkerVisual(value, expression => read({ expression }))
  const visual = paint && { ...paint, startLabel: readLabel(paint.startLabel), endLabel: readLabel(paint.endLabel) }
  return { area: value.area, label: labelText(value.label), color: value.color, lineWidth: value.lineWidth, lineStyle: value.lineStyle, visual }
}

export function resolveTimelineMarkerSettings(
  settings: TimelineMarkerSettings,
  sources: ReadonlyMap<string, RComponentSFC_IR_Value | Error>,
  context: SFCVueRenderContext | undefined,
  timezone = 'UTC',
) {
  const readValue = (value: TimelineMarkerValue<unknown>, evaluation = context) => {
    if (!isTimelineMarkerExpression(value)) {
      return value
    }
    const compiled = sources.get(value.expression)
    if (compiled instanceof Error) {
      throw compiled
    }
    return evaluation ? evaluateSFCValue(compiled, evaluation) : undefined
  }
  const read: ReadValue = value => readValue(value)
  const issues: string[] = []
  const configured: TimelineMarker[] = []
  const interactive: Array<(interaction: MarkerInteraction) => MarkerResolution> = []
  let readsDrag = false
  let readsSelection = false
  let readsTime = false
  let now = Date.now()
  const time = createTimelineTime(timezone, () => now)
  for (const marker of listTimelineConfiguredMarkers(settings)) {
    if (marker.paused) {
      continue
    }
    const expressionReads = [marker.when, marker.time, marker.endTime, ...markerAppearanceExpressions(marker)].map((value) => {
      const compiled = isTimelineMarkerExpression(value) && sources.get(value.expression)
      return compiled && !(compiled instanceof Error) && compiled.kind === 'expression'
        ? compiled.reads.filter(read => read.source === 'local' && read.path[0] === '$timeline')
        : []
    })
    if (expressionReads.some(reads => reads.length > 0)) {
      const readsWholeTimeline = expressionReads.some(reads => reads.length > 0 && reads.every(read => read.path.length === 1))
      readsDrag ||= readsWholeTimeline || expressionReads.some(reads => reads.some(read => read.path[1] === 'drag'))
      readsSelection ||= readsWholeTimeline || expressionReads.some(reads => reads.some(read => read.path[1] === 'selection'))
      const readsClock = readsWholeTimeline || expressionReads.some(reads => reads.some(read => read.path[1] === 'time'))
      readsTime ||= readsClock
      interactive.push((interaction) => {
        if (readsClock) {
          now = interaction.now
        }
        const evaluation = context && withTimelineExpressionContext(context, {
          get selection() { return interaction.selection },
          get drag() { return interaction.drag },
          time,
        })
        return resolveConfiguredMarker(marker, value => readValue(value, evaluation))
      })
      continue
    }
    const result = resolveConfiguredMarker(marker, read)
    if (result.marker) {
      configured.push(result.marker)
    }
    if (result.issue) {
      issues.push(result.issue)
    }
  }
  const variants: PersonalVariant[] = []
  for (const variant of listTimelinePersonalMarkerVariants(settings)) {
    if (variant.paused) {
      continue
    }
    try {
      for (const value of markerAppearanceExpressions(variant)) {
        const compiled = isTimelineMarkerExpression(value) && sources.get(value.expression)
        if (compiled instanceof Error) {
          issues.push(`${variant.name || variant.id} · ${compiled.message}`)
        }
      }
      let trigger = readTimelinePersonalMarkerTrigger(read(variant.trigger))
      if (variant.modifier !== undefined) {
        const value = read(variant.modifier)
        const keys = Array.isArray(value) ? value : [value]
        if (!keys.length || !keys.every(isTimelineMarkerModifier)) {
          throw new TypeError('Модификатор метки должен быть ctrl, meta, shift, alt или option.')
        }
        trigger = [{ event: 'pointerdown', button: 0, modifiers: Object.fromEntries(keys.map(key => [key === 'option' ? 'alt' : key, true])) }]
      }
      const shortcut = read(variant.shortcut)
      if (shortcut !== undefined && (typeof shortcut !== 'string' || !/^[a-z0-9]$/i.test(shortcut))) {
        throw new TypeError('Для режима добавления укажите одну латинскую букву или цифру.')
      }
      if (!trigger.length && !shortcut) {
        continue
      }
      const kind = variant.kind === 'auto' ? undefined : variant.kind
      variants.push({
        id: variant.id,
        name: variant.name,
        area: variant.area,
        trigger,
        shortcut,
        kind,
        resolveAppearance(interaction) {
          try {
            const evaluation = context && interaction && withTimelineExpressionContext(context, {
              selection: interaction.selection,
              drag: interaction.drag,
              time: createTimelineTime(timezone, () => interaction.now),
            })
            return { ...markerAppearance(variant, evaluation ? value => readValue(value, evaluation) : read), kind, closable: variant.closable ?? true, data: { variantId: variant.id } }
          }
          catch {
            return { kind, area: variant.area, closable: variant.closable ?? true, data: { variantId: variant.id } }
          }
        },
      })
    }
    catch (cause) {
      issues.push(`${variant.name || variant.id} · ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  return { configured, interactive, readsDrag, readsSelection, readsTime, variants, issues }
}

export type ResolvedTimelineMarkerSettings = ReturnType<typeof resolveTimelineMarkerSettings>

function resolveConfiguredMarker(marker: TimelineConfiguredMarker, read: ReadValue): MarkerResolution {
  try {
    if (marker.when !== undefined) {
      const visible = read(marker.when)
      if (typeof visible !== 'boolean') {
        throw new TypeError('Условие метки должно возвращать true или false.')
      }
      if (!visible) {
        return {}
      }
    }
    const time = marker.openStart ? -Infinity : markerTime(read(marker.time))
    const endTime = marker.kind === 'range'
      ? marker.openEnd ? Infinity : markerTime(read(marker.endTime))
      : undefined
    if (time === undefined || (marker.kind === 'range' && (endTime === undefined || endTime <= time))) {
      throw new TypeError('Укажите корректное время или возрастающий интервал.')
    }
    const base = { id: configuredPrefix + marker.id, closable: false, ...markerAppearance(marker, read) }
    return { marker: endTime === undefined ? { ...base, kind: 'line', time } : { ...base, kind: 'range', startTime: time, endTime } }
  }
  catch (cause) {
    return { issue: `${marker.id} · ${cause instanceof Error ? cause.message : String(cause)}` }
  }
}

export function configuredMarkerTimes(markers: readonly TimelineMarker[]): ReadonlyMap<string, number> {
  const byId = new Map<string, number>()
  for (const marker of markers) {
    const time = 'time' in marker ? marker.time : 'startTime' in marker ? (Number.isFinite(marker.startTime) ? marker.startTime : marker.endTime) : undefined
    if (typeof time === 'number' && Number.isFinite(time)) {
      byId.set(marker.id.slice(configuredPrefix.length), time)
    }
  }
  return byId
}

export function isPersonalTimelineMarker(marker: TimelineMarker): marker is PersonalTimelineMarker {
  const validTime = (value: number) => typeof value === 'number' && Number.isFinite(new Date(value).getTime())
  return typeof marker?.id === 'string' && !marker.id.startsWith(configuredPrefix)
    && (marker.kind === 'line' || marker.kind === 'fixed-line'
      ? validTime(marker.time)
      : (marker.kind === 'range' || marker.kind === 'fixed-interval')
        && validTime(marker.startTime) && validTime(marker.endTime) && marker.endTime > marker.startTime)
}

export function createEndgeTimelineMarkers(
  timeline: VueModuleHost['timeline'],
  remember: (markers: TimelineMarker[]) => void,
  publish: (markers: TimelineMarker[], issues: string[]) => void,
  readonly: () => boolean,
) {
  const controller = timeline.TimelineChart.plugins.createMarkersController()
  let current: ResolvedTimelineMarkerSettings | undefined
  let chart: TimelineChartHandle | undefined
  let completeConfiguredPlacement: ((position?: ConfiguredMarkerPosition) => void) | undefined

  function finishConfiguredPlacement(position?: ConfiguredMarkerPosition) {
    const complete = completeConfiguredPlacement
    completeConfiguredPlacement = undefined
    window.removeEventListener('keyup', cancelPlacementOnEscape)
    complete?.(position)
  }

  function cancelConfiguredPlacement() {
    if (completeConfiguredPlacement) {
      controller.cancelCreate()
      finishConfiguredPlacement()
    }
  }

  function cancelPlacementOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      cancelConfiguredPlacement()
    }
  }

  const selection = shallowRef<MarkerInteraction['selection']>({ taskIds: [], task: null })
  const drag = shallowRef<MarkerInteraction['drag']>(null)
  const now = shallowRef(Date.now())
  let clock: ReturnType<typeof setInterval> | undefined
  function syncClock() {
    if (chart && current?.readsTime) {
      if (clock === undefined) {
        clock = setInterval(() => {
          if (document.visibilityState === 'hidden') {
            return
          }
          now.value = Date.now()
          render()
        }, 1000)
      }
      now.value = Date.now()
    }
    else if (clock !== undefined) {
      clearInterval(clock)
      clock = undefined
    }
  }
  const interaction: MarkerInteraction = {
    get now() { return now.value },
    get selection() { return selection.value },
    get drag() { return drag.value },
  }
  let reactiveMarkers: ComputedRef<MarkerResolution>[] = []
  let lastResults: MarkerResolution[] = []
  let renderedSignature = ''

  function readSelection(force = false) {
    if (!chart || (!force && !current?.readsSelection)) {
      return
    }
    const taskIds = chart.getSelectedTaskIds()
    const task = taskIds.length === 1
      ? chart.getData().tasks?.find(task => task?.id === taskIds[0]) ?? null
      : null
    const previous = selection.value
    if (task !== previous.task || taskIds.length !== previous.taskIds.length
      || taskIds.some((id, index) => id !== previous.taskIds[index])) {
      selection.value = { taskIds, task }
    }
  }

  function personalAppearance(variant: PersonalVariant): TimelineMarkerCreateOptions {
    readSelection(true)
    return variant.resolveAppearance({ now: Date.now(), selection: selection.value, drag: drag.value })
  }

  function render(personal?: TimelineMarker[]) {
    if (!current) {
      return
    }
    const results = reactiveMarkers.map(marker => marker.value)
    if (!personal && results.every((result, index) => result === lastResults[index])) {
      return
    }
    lastResults = results
    const configured = [...current.configured]
    const issues = [...current.issues]
    for (const { marker, issue } of results) {
      if (marker) {
        configured.push(marker)
      }
      if (issue) {
        issues.push(issue)
      }
    }
    const signature = JSON.stringify(configured)
    if (personal || signature !== renderedSignature) {
      renderedSignature = signature
      controller.replace([...configured, ...(personal ?? controller.all().filter(isPersonalTimelineMarker))])
    }
    publish(configured, issues)
  }
  const onChange = (markers: TimelineMarker[]) => remember(markers.filter(isPersonalTimelineMarker))
  const plugin = timeline.TimelineChart.plugins.markers({ id: 'endge-timeline-markers', controller, onChange })
  return {
    plugin,
    controller,
    sync(settings: ResolvedTimelineMarkerSettings, personal: TimelineMarker[]) {
      current = settings
      reactiveMarkers = settings.interactive.map(resolve => computed(() => resolve(interaction)))
      readSelection()
      syncClock()
      if (settings.variants.some(variant => variant.trigger.some(binding => binding.held))) {
        ensureSFCInteractionKeyState()
      }
      const platform = resolveSFCInteractionPlatform()
      const pointerVariants = settings.variants.flatMap((variant) => {
        const triggers = variant.trigger.filter(binding => binding.event === 'pointerdown')
        return triggers.length ? [{ variant, triggers }] : []
      })
      const match = (event: MouseEvent) => {
        if (readonly() || !pointerVariants.length) {
          return undefined
        }
        const snapshot = createSFCInteractionTriggerEvent(event)
        if (event.type === 'mousemove' || event.type === 'pointermove') {
          snapshot.button = 0
        }
        return pointerVariants.find(({ triggers }) => triggers.some(binding => (binding.button ?? 0) === snapshot.button
          && matchesComponentSFCInteractionTrigger(binding, snapshot, platform)))?.variant
      }
      plugin.updateOptions({
        id: 'endge-timeline-markers',
        controller,
        onChange,
        canRemove: () => !readonly(),
        beforeCreate(marker) {
          if (!completeConfiguredPlacement) {
            return !readonly()
          }
          // The preview gesture provides times. The settings editor owns the configured marker.
          const position = 'time' in marker
            ? { kind: 'line' as const, time: marker.time }
            : 'startTime' in marker ? { kind: 'range' as const, time: marker.startTime, endTime: marker.endTime } : undefined
          finishConfiguredPlacement(position)
          return false
        },
        create: {
          enabled: pointerVariants.length > 0,
          matchesPointer: event => Boolean(match(event)),
          resolvePointerArea: event => match(event)?.area,
          resolvePointer: (event) => {
            const variant = match(event)
            return variant && personalAppearance(variant)
          },
          minDragPx: 4,
        },
        bodyLayer: { anchor: 'chart.afterTasks' },
        closable: true,
      })
      if (!settings.variants.length && !completeConfiguredPlacement) {
        controller.cancelCreate()
      }
      render(personal)
    },
    begin(kind: 'line' | 'range', variantId?: string) {
      const variant = current?.variants.find(item => (variantId === undefined || item.id === variantId)
        && (!item.kind || item.kind === kind))
      if (variant && !readonly()) {
        cancelConfiguredPlacement()
        controller.startCreate({ ...personalAppearance(variant), kind })
      }
    },
    matchKey(event: KeyboardEvent) {
      const snapshot = createSFCInteractionTriggerEvent(event)
      const platform = resolveSFCInteractionPlatform()
      const key = event.code.match(/^(?:Key|Digit)([A-Z0-9])$/)?.[1] ?? event.key
      return current?.variants.find(variant => variant.trigger.some(binding => binding.event === 'keydown'
        && matchesComponentSFCInteractionTrigger(binding, snapshot, platform))
      || (!event.ctrlKey && !event.metaKey && !event.altKey && variant.shortcut?.toLowerCase() === key.toLowerCase()))
    },
    variant(id: string) {
      const variant = current?.variants.find(variant => variant.id === id)
      return variant && { ...variant, appearance: personalAppearance(variant) }
    },
    beginConfigured(kind: TimelineConfiguredMarker['kind'], complete: (position?: ConfiguredMarkerPosition) => void, area?: TimelineMarkerArea) {
      if (!chart) {
        return
      }
      cancelConfiguredPlacement()
      completeConfiguredPlacement = complete
      controller.startCreate({
        kind,
        area,
        closable: false,
        label: undefined,
        color: undefined,
        lineWidth: undefined,
        lineStyle: undefined,
      })
      window.addEventListener('keyup', cancelPlacementOnEscape)
      return () => {
        if (completeConfiguredPlacement === complete) {
          cancelConfiguredPlacement()
        }
      }
    },
    attach(handle: TimelineChartHandle, timeFormat: () => Intl.DateTimeFormat) {
      chart = handle
      syncClock()
      readSelection()
      render()
      let frame: number | undefined
      let proposed: MarkerInteraction['drag'] = null
      const refreshSelection = () => {
        readSelection()
        render()
      }
      const clearDrag = () => {
        if (frame !== undefined) {
          cancelAnimationFrame(frame)
        }
        frame = undefined
        proposed = null
        if (drag.value) {
          drag.value = null
          render()
        }
      }
      const events = timeline.TimelineEvents
      const propose = (task: TimelineTaskInput, shadow: { group?: { id: string } | null, startTime: number, endTime: number, mode: NonNullable<MarkerInteraction['drag']>['mode'] } | null) => {
        if (!current?.readsDrag || !shadow) {
          return
        }
        const { startTime, endTime, mode } = shadow
        proposed = {
          task,
          targetGroupId: shadow.group?.id ?? null,
          startTime,
          endTime,
          mode,
          get startLabel() { return timeFormat().format(startTime) },
          get endLabel() { return timeFormat().format(endTime) },
        }
        frame ??= requestAnimationFrame(() => {
          frame = undefined
          drag.value = proposed
          render()
        })
      }
      const detach = [
        handle.on(events.MouseUp, () => {
          if (completeConfiguredPlacement && !controller.createIntent) {
            finishConfiguredPlacement()
          }
        }),
        handle.on(events.SelectionChanged, refreshSelection),
        handle.on(events.DataChanged, refreshSelection),
        handle.on(events.TaskDragStart, ({ task, shadow }) => propose(task.item, shadow)),
        handle.on(events.TaskDragMove, ({ task, shadow }) => propose(task.item, shadow)),
        handle.on(events.BeforeTaskDragEnd, clearDrag),
        handle.on(events.TaskDragCancelled, clearDrag),
      ]
      return () => {
        cancelConfiguredPlacement()
        if (frame !== undefined) {
          cancelAnimationFrame(frame)
        }
        chart = undefined
        syncClock()
        for (const release of detach) {
          release()
        }
      }
    },
  }
}
