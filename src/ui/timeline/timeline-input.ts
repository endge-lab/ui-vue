import type { RComponentSFC_IR_ElementNode } from '@endge/core'
import type { TimelineChartMountConfig, TimelineGroupColumnInput, TimelineGroupInput } from '@nova-lab/timeline'

import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFCExpression } from '@endge/core'
import { evaluateSFCValue, readSFCObjectPath } from '@/ui/render/sfc/SFCRender_Evaluator'

export interface TimelineViewportRange { start: number, end: number }
type TimelineTimeRange = NonNullable<NonNullable<TimelineChartMountConfig['options']>['timeRange']>
let generatedId = 0
export function nextTimelineId(): string {
  return `endge-sfc-timeline-${++generatedId}`
}
export const EMPTY_TIMELINE_DATA = Object.freeze({})

// A bare chart should show its first nonempty data even when it is outside today's window.
export function inferTimelineRange(data: NonNullable<TimelineChartMountConfig['data']>) {
  let start = Number.POSITIVE_INFINITY
  let end = Number.NEGATIVE_INFINITY
  function include(timestamp: number): void {
    if (Number.isFinite(timestamp)) {
      start = Math.min(start, timestamp)
      end = Math.max(end, timestamp)
    }
  }
  for (const rows of [data.tasks, data.backgrounds]) {
    for (const row of rows ?? []) {
      if (row) {
        include(row.startTime)
        include(row.endTime)
      }
    }
  }
  for (const point of data.points ?? []) {
    if (point) {
      include(point.time)
    }
  }
  if (!Number.isFinite(start)) {
    return undefined
  }
  const padding = Math.max(60_000, (end - start) * 0.05)
  return { start: start - padding, end: end + padding, min: start - padding * 10, max: end + padding * 10 }
}

export function expandTimelinePreviewRange(range: TimelineTimeRange, duration: number, fallbackTime: number): TimelineTimeRange {
  const min = range.min ?? range.start ?? range.max ?? range.end ?? fallbackTime
  const max = range.max ?? range.end ?? min
  const dateLimit = 8.64e15
  if (!Number.isFinite(duration) || duration > 2 * dateLimit || min < -dateLimit || max > dateLimit
    || !Number.isFinite(min) || !Number.isFinite(max) || max < min || duration <= max - min) {
    return range
  }

  // Pad around the existing bounds and keep the initial visible window.
  const extra = duration - (max - min)
  const nextMin = Math.max(-dateLimit, Math.min(min - Math.floor(extra / 2), dateLimit - duration))
  return { ...range, min: nextMin, max: nextMin + duration }
}

export function readTimelineRange(value: unknown): TimelineViewportRange | undefined {
  const range = value as Partial<TimelineViewportRange> | null
  if (typeof range?.start === 'number' && typeof range.end === 'number'
    && Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start) {
    return { start: range.start, end: range.end }
  }
  return undefined
}

export function sameTimelineRange(a: TimelineViewportRange | undefined, b: TimelineViewportRange | undefined): boolean {
  return a?.start === b?.start && a?.end === b?.end
}

export function timelinePixels(value: unknown, fallback: number, minimum = 1): number {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return fallback
  }
  const result = Number(typeof value === 'string' ? value.trim().replace(/px$/i, '') : value)
  return Number.isFinite(result) && result >= minimum ? result : fallback
}

export function mergeTimelineOptions(
  base: TimelineChartMountConfig['options'],
  override: unknown,
): NonNullable<TimelineChartMountConfig['options']> {
  if (override != null && !isTimelineRecord(override)) {
    throw new TypeError('Timeline options должны быть объектом.')
  }
  return mergeRecords(base ?? {}, override ?? {}) as NonNullable<TimelineChartMountConfig['options']>
}

function mergeRecords(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(override)])].map((key) => {
    const previous = base[key]
    const next = override[key]
    return [key, !Object.hasOwn(override, key)
      ? previous
      : isTimelineRecord(previous) && isTimelineRecord(next) ? mergeRecords(previous, next) : next]
  }))
}

export function isTimelineRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

export function readTimelineColumnNodes(
  nodes: readonly RComponentSFC_IR_ElementNode[],
  context: SFCVueRenderContext,
): TimelineGroupColumnInput[] {
  return readTimelineColumns(nodes.map((node) => {
    const { value, paused, ...header } = node.props
    if (evaluateSFCValue(paused, context) === true) {
      return { id: evaluateSFCValue(header.id, context), paused: true }
    }
    const descriptor = Object.fromEntries(Object.entries(header).map(([key, binding]) => [key, evaluateSFCValue(binding, context)]))
    return value
      ? {
          ...descriptor,
          value: ($group: TimelineGroupInput) => evaluateSFCValue(value, { ...context, locals: { ...context.locals, $group } }),
        }
      : descriptor
  }))
}

export function readDeclaredTimelineColumns(
  columns: readonly Record<string, unknown>[],
  context: () => SFCVueRenderContext | undefined,
): TimelineGroupColumnInput[] {
  const scope = context()
  const compile = (source: string) => compileComponentSFCExpression(source, {
    props: Object.keys(scope?.props ?? {}),
    locals: [...Object.keys(scope?.locals ?? {}), '$group'],
  }).value
  return readTimelineColumns(columns.map((column) => {
    if (column.paused === true) {
      return column
    }
    const title = typeof column.titleExpression === 'string' ? compile(column.titleExpression) : undefined
    const value = typeof column.valueExpression === 'string' ? compile(column.valueExpression) : undefined
    return {
      ...column,
      ...(title && scope ? { title: evaluateSFCValue(title, scope) } : {}),
      ...(value
        ? {
            value: ($group: TimelineGroupInput) => {
              const current = context()
              return current ? evaluateSFCValue(value, { ...current, locals: { ...current.locals, $group } }) : undefined
            },
          }
        : {}),
    }
  }))
}

export function readTimelineColumns(input: unknown, context?: Pick<SFCVueRenderContext, 'host' | 'translate'>): TimelineGroupColumnInput[] {
  if (!Array.isArray(input)) {
    throw new TypeError('Timeline columns должны быть массивом.')
  }
  const ids = new Set<string>()
  return input.flatMap<TimelineGroupColumnInput>((column: unknown) => {
    if (!isTimelineRecord(column) || typeof column.id !== 'string' || !column.id.trim()
      || ids.has(column.id)) {
      throw new Error('Колонке Timeline нужен уникальный key или id.')
    }
    ids.add(column.id)
    if (column.paused === true) {
      return []
    }
    const field = typeof column.field === 'string' ? column.field.trim() : ''
    const expression = typeof column.value === 'function' ? column.value as (group: TimelineGroupInput) => unknown : undefined
    if (!field && !expression) {
      throw new Error('Колонке Timeline нужен путь field или выражение :value.')
    }
    const value = expression ?? ((group: TimelineGroupInput) => {
      const record = group as unknown as Record<string, unknown>
      if (Object.hasOwn(record, field)) {
        return record[field]
      }
      const nested = readSFCObjectPath(field, record)
      return nested === record ? undefined : nested
    })
    const fallback = typeof column.title === 'string' ? column.title : field || column.id
    const key = typeof column.titleKey === 'string' ? column.titleKey.trim() : ''
    const title = key ? context?.host?.translate(key, fallback) ?? context?.translate?.(key, fallback) ?? fallback : fallback
    return [{
      id: column.id,
      title,
      width: timelinePixels(column.width, 160),
      sortable: column.sortable === true,
      ...(isTimelineRecord(column.presentation) ? { presentation: column.presentation } : {}),
      data: group => String(value(group) ?? ''),
      value: (group) => {
        const raw = value(group)
        return typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'string' ? raw : null
      },
    }]
  })
}

export const timelineCollections = ['groups', 'tasks', 'points', 'links', 'backgrounds'] as const

// Indexed deletes can leave holes in a Raph array. Nova receives dense arrays.
export function compactTimelineData(data: NonNullable<TimelineChartMountConfig['data']>): NonNullable<TimelineChartMountConfig['data']> {
  let snapshot = data
  for (const name of timelineCollections) {
    const rows: readonly unknown[] | undefined = data[name]
    if (rows?.includes(undefined)) {
      snapshot = { ...snapshot, [name]: rows.filter(row => row !== undefined) }
    }
  }
  return snapshot
}

export function readTimelineData(input: unknown): NonNullable<TimelineChartMountConfig['data']> {
  if (!isTimelineRecord(input)) {
    throw new TypeError('Timeline data должны быть объектом.')
  }
  for (const name of timelineCollections) {
    if (input[name] != null && !Array.isArray(input[name])) {
      throw new TypeError(`Timeline data.${name} должны быть массивом.`)
    }
  }
  return input
}
