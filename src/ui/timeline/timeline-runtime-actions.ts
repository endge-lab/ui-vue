import type { TimelineRuntimeActionTarget } from '@endge/core'
import type { TimelineChartHandle } from '@nova-lab/timeline'
import type { createEndgeTimelineMarkers, PersonalTimelineMarker } from './timeline-markers'
import { isPersonalTimelineMarker } from './timeline-markers'
import { timelineDataSnapshot, timelineHitSnapshot } from './timeline-runtime-events'

interface TimelineActionControls {
  isMounted: () => boolean
  readonly: () => boolean
  invalidateData: () => void
  setOptions: (patch: Record<string, unknown> | null) => Promise<void>
  setTheme: (id: string) => void
  markerLayer: () => ReturnType<typeof createEndgeTimelineMarkers> | undefined
}

export function createTimelineActionTarget(chart: TimelineChartHandle, controls: TimelineActionControls): TimelineRuntimeActionTarget {
  const selection = (input: unknown) => {
    const fields = object(input, 'input')
    return { ids: strings(fields.ids, 'ids'), options: selectionOptions(fields.clearPrevious) }
  }
  const dataMutation = <Key extends 'data' | 'add' | 'update' | 'remove'>(key: Key, input: unknown) => {
    ensureWritable(controls)
    const fields = object(input, 'input')
    const data = object(fields.data, 'data') as Parameters<TimelineChartHandle[Key]>[0]
    const meta = optionalObject(fields.history, 'history') as Parameters<TimelineChartHandle[Key]>[1]
    // All four methods accept collection-shaped arguments; their item types depend on the method.
    const mutate = chart[key] as (items: typeof data, metadata: typeof meta) => void
    controls.invalidateData()
    mutate.call(chart, data, meta)
  }
  const personal = () => controls.markerLayer()?.controller.all().filter(isPersonalTimelineMarker) ?? []
  const readPersonal = (id: string) => {
    const marker = controls.markerLayer()?.controller.get(id)
    return marker && isPersonalTimelineMarker(marker) ? marker : null
  }
  const actions: TimelineRuntimeActionTarget = {
    focusTask: (input) => {
      const options = optionalObject(field(input, 'options'), 'options')
      if (!options) {
        return chart.focusOnTask(id(input))
      }
      const align = ['start', 'center', 'end', 'none'] as const
      return chart.focusOnTask(id(input), {
        vAlign: optionalChoice(options.vAlign, align, 'options.vAlign') ?? 'start',
        hAlign: optionalChoice(options.hAlign, align, 'options.hAlign') ?? 'center',
        select: optionalBoolean(options.select, 'options.select') ?? true,
      })
    },
    focusGroup: input => chart.focusOnGroup(id(input), optionalChoice(field(input, 'align'), ['start', 'center', 'end'], 'align')),
    getOptions: () => timelineDataSnapshot(chart.options()),
    setOptions: input => controls.setOptions(object(field(input, 'options'), 'options')),
    resetOptions: () => controls.setOptions(null),
    getViewport: () => timelineDataSnapshot(chart.getViewport()),
    setViewport: input => chart.setViewport(object(field(input, 'viewport'), 'viewport')),
    setRange: (input) => {
      const fields = object(input, 'input')
      const start = number(fields.start, 'start')
      const end = number(fields.end, 'end')
      if (end <= start) {
        throw new TypeError('Диапазон Timeline требует end > start.')
      }
      chart.setRange(start, end)
    },
    getData: () => timelineDataSnapshot(chart.getData()),
    setData: input => dataMutation('data', input),
    addData: input => dataMutation('add', input),
    updateData: input => dataMutation('update', input),
    removeData: input => dataMutation('remove', input),
    scheduleUpdate: (input) => {
      ensureWritable(controls)
      const data = object(field(input, 'data'), 'data')
      controls.invalidateData()
      chart.scheduleUpdate(data)
    },
    scheduleRemove: (input) => {
      ensureWritable(controls)
      const data = object(field(input, 'data'), 'data')
      controls.invalidateData()
      chart.scheduleRemove(data)
    },
    getSelectedTaskIds: () => [...chart.getSelectedTaskIds()],
    getSelectedPoints: () => timelineDataSnapshot(chart.getSelectedPoints()),
    getSelectedLinks: () => timelineDataSnapshot(chart.getSelectedLinks()),
    selectTasks: (input) => {
      const { ids, options } = selection(input)
      chart.selectTasks(ids, options)
    },
    selectPoints: (input) => {
      const { ids, options } = selection(input)
      chart.selectPoints(ids, options)
    },
    selectLinks: (input) => {
      const { ids, options } = selection(input)
      chart.selectLinks(ids, options)
    },
    unselectPoints: input => chart.unselectPoints(strings(field(input, 'ids'), 'ids')),
    unselectLinks: input => chart.unselectLinks(strings(field(input, 'ids'), 'ids')),
    selectAnnotations: (input) => {
      const { points, links, clearPrevious } = object(input, 'input')
      chart.selectAnnotations({
        points: points === undefined ? undefined : strings(points, 'points'),
        links: links === undefined ? undefined : strings(links, 'links'),
      }, selectionOptions(clearPrevious))
    },
    clearSelection: () => chart.clearSelection(),
    expandGroup: input => chart.expandGroup(id(input)),
    collapseGroup: input => chart.collapseGroup(id(input)),
    toggleGroup: input => chart.toggleGroup(id(input)),
    setGroupExpanded: input => chart.setGroupExpanded(id(input), boolean(field(input, 'expanded'), 'expanded')),
    expandGroupBranch: input => chart.expandGroupBranch(id(input)),
    collapseGroupBranch: input => chart.collapseGroupBranch(id(input)),
    expandTaskGroup: input => chart.expandTaskGroup(id(input)),
    collapseTaskGroup: input => chart.collapseTaskGroup(id(input)),
    collapseAllTaskGroups: () => chart.collapseAllTaskGroups(),
    toggleCollapse: input => chart.toggleCollapse(id(input)),
    toggleCollapseAll: () => chart.toggleCollapseAll(),
    getExpandedTaskGroupId: () => chart.expandedTaskGroupId,
    getHistory: () => timelineDataSnapshot(chart.history.state()),
    undo: () => {
      ensureWritable(controls)
      controls.invalidateData()
      return chart.history.undo()
    },
    redo: () => {
      ensureWritable(controls)
      controls.invalidateData()
      return chart.history.redo()
    },
    clearHistory: () => {
      ensureWritable(controls)
      chart.history.clear()
    },
    pauseHistory: () => {
      ensureWritable(controls)
      chart.history.pause()
    },
    resumeHistory: () => {
      ensureWritable(controls)
      chart.history.resume()
    },
    refresh: () => chart.refresh(),
    getRenderingState: () => timelineDataSnapshot(chart.getRenderingState()),
    setTheme: input => controls.setTheme(id(input)),
    resize: input => chart.resize(optionalObject(field(input, 'options'), 'options')),
    getPorts: input => timelineDataSnapshot(chart.getPorts(optionalChoice(field(input, 'direction'), ['incoming', 'outgoing'], 'direction'))),
    hitTestBatch: (input) => {
      const points = field(input, 'points')
      if (!Array.isArray(points)) {
        throw new TypeError('Timeline points должны быть массивом.')
      }
      return chart.hitTestBatch(points.map(coordinate)).map(timelineHitSnapshot)
    },
    hitTestCluster: input => timelineDataSnapshot(chart.hitTestCluster(coordinate(field(input, 'point')))),
    getTaskOverlayAnchor: input => timelineDataSnapshot(chart.getTaskOverlayAnchor(id(input))),
    openOverlay: (input) => {
      const overlay = field(input, 'overlay')
      return chart.openOverlay(
        typeof overlay === 'string' ? string(overlay, 'overlay') : object(overlay, 'overlay'),
        optionalObject(field(input, 'payload'), 'payload'),
      )
    },
    updateOverlay: input => chart.updateOverlay(id(input), object(field(input, 'patch'), 'patch')),
    closeOverlay: input => chart.closeOverlay(optionalString(field(input, 'id'), 'id')),
    closeOverlays: () => chart.closeOverlays(),
    getOpenOverlayIds: () => [...chart.getOpenOverlayIds()],
    listPersonalMarkers: () => personal().map(personalMarkerSnapshot),
    getPersonalMarker: (input) => {
      const marker = readPersonal(id(input))
      return marker ? personalMarkerSnapshot(marker) : null
    },
    addPersonalMarker: (input) => {
      ensureWritable(controls)
      const fields = object(input, 'input')
      const variantId = string(fields.variantId, 'variantId')
      const layer = controls.markerLayer()
      const variant = layer?.variant(variantId)
      if (!layer || !variant) {
        throw new TypeError(`Вариант пользовательской метки «${variantId}» недоступен.`)
      }
      const { kind, durationMs: _durationMs, ...appearance } = variant.appearance
      const markerId = fields.id === undefined ? undefined : string(fields.id, 'id')
      if (markerId && (markerId.startsWith('endge:configured:') || layer.controller.get(markerId))) {
        throw new TypeError(`ID метки «${markerId}» уже занят или зарезервирован.`)
      }
      const time = markerTime(fields.time, 'time')
      if (kind === 'range' || (!kind && fields.endTime !== undefined)) {
        const endTime = markerTime(fields.endTime, 'endTime')
        if (endTime <= time) {
          throw new TypeError('Конец метки должен быть позже начала.')
        }
        return layer.controller.addRange({ ...appearance, id: markerId, startTime: time, endTime })
      }
      if (fields.endTime !== undefined) {
        throw new TypeError('У метки-линии есть только одна граница времени.')
      }
      return layer.controller.addLine({ ...appearance, id: markerId, time })
    },
    updatePersonalMarker: (input) => {
      ensureWritable(controls)
      const marker = readPersonal(id(input))
      if (!marker) {
        return false
      }
      const patch = object(field(input, 'patch'), 'patch')
      const allowed = ['time', 'startTime', 'endTime', 'label', 'color', 'lineWidth', 'lineStyle', 'closable']
      if (Object.keys(patch).some(key => !allowed.includes(key))) {
        throw new TypeError('У метки есть неизвестное поле.')
      }
      const next = { ...marker }
      if ('time' in next) {
        if (patch.startTime !== undefined || patch.endTime !== undefined) {
          throw new TypeError('У метки-линии есть только одна граница времени.')
        }
        if (patch.time !== undefined) {
          next.time = markerTime(patch.time, 'time')
        }
      }
      else {
        if (patch.time !== undefined && patch.startTime !== undefined) {
          throw new TypeError('Укажите time или startTime.')
        }
        if (patch.time !== undefined || patch.startTime !== undefined) {
          next.startTime = markerTime(patch.startTime ?? patch.time, 'startTime')
        }
        if (patch.endTime !== undefined) {
          next.endTime = markerTime(patch.endTime, 'endTime')
        }
        if (next.endTime <= next.startTime) {
          throw new TypeError('Конец метки должен быть позже начала.')
        }
      }
      if (patch.label !== undefined) {
        if (typeof patch.label !== 'string') {
          throw new TypeError('Подпись должна быть строкой.')
        }
        next.label = patch.label
      }
      if (patch.color !== undefined) {
        next.color = string(patch.color, 'color')
      }
      if (patch.lineWidth !== undefined) {
        const width = number(patch.lineWidth, 'lineWidth')
        if (width <= 0) {
          throw new TypeError('Толщина метки должна быть больше нуля.')
        }
        next.lineWidth = width
      }
      if (patch.lineStyle !== undefined) {
        next.lineStyle = optionalChoice(patch.lineStyle, ['solid', 'dashed'], 'lineStyle')
      }
      if (patch.closable !== undefined) {
        next.closable = boolean(patch.closable, 'closable')
      }
      return controls.markerLayer()?.controller.update(marker.id, next) ?? false
    },
    removePersonalMarker: (input) => {
      ensureWritable(controls)
      const marker = readPersonal(id(input))
      return marker ? controls.markerLayer()?.controller.remove(marker.id) ?? false : false
    },
    clearPersonalMarkers: () => {
      ensureWritable(controls)
      const controller = controls.markerLayer()?.controller
      if (!controller) {
        return 0
      }
      const all = controller.all()
      const configured = all.filter(marker => !isPersonalTimelineMarker(marker))
      const count = all.length - configured.length
      if (count) {
        controller.replace(configured)
      }
      return count
    },
    addCustomTime: (input) => {
      const { marker: raw, groupId } = object(input, 'input')
      const { time, x, ...style } = object(raw, 'marker')
      const color = string(style.color, 'marker.color')
      const width = number(style.width, 'marker.width')
      const position = time !== undefined ? { time: number(time, 'marker.time') } : { x: number(x, 'marker.x') }
      const marker = { ...style, ...position, color, width }
      if (groupId === undefined) {
        chart.addCustomTime(() => marker)
      }
      else {
        chart.addCustomTime(string(groupId, 'groupId'), () => marker)
      }
    },
    clearCustom: input => chart.clearCustom(optionalString(field(input, 'id'), 'id')),
    clearAllCustom: () => chart.clearAllCustom(),
  }
  for (const name of Object.keys(actions) as Array<keyof TimelineRuntimeActionTarget>) {
    const execute = actions[name]
    actions[name] = (input) => {
      if (!controls.isMounted()) {
        throw new Error('TimelineChart больше не смонтирован.')
      }
      return execute(timelineDataSnapshot(input))
    }
  }
  return actions
}

function markerTime(value: unknown, name: string): number {
  const ms = number(value, name)
  if (!Number.isFinite(new Date(ms).getTime())) {
    throw new TypeError(`${name}: укажите время в миллисекундах Unix.`)
  }
  return ms
}

function personalMarkerSnapshot(marker: PersonalTimelineMarker) {
  const { data, ...rest } = marker
  return timelineDataSnapshot({ ...rest, variantId: data?.variantId })
}

function ensureWritable(controls: TimelineActionControls): void {
  if (controls.readonly()) {
    throw new Error('TimelineChart открыт в режиме чтения.')
  }
}

function field(input: unknown, name: string): unknown {
  return input == null ? undefined : object(input, 'input')[name]
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Timeline ${name} требует объект.`)
  }
  return value as Record<string, unknown>
}

function optionalObject(value: unknown, name: string): Record<string, unknown> | undefined {
  return value === undefined ? undefined : object(value, name)
}

function id(input: unknown): string {
  return string(field(input, 'id'), 'id')
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Timeline ${name} требует непустую строку.`)
  }
  return value
}

function optionalString(value: unknown, name: string): string | undefined {
  return value === undefined ? undefined : string(value, name)
}

function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`Timeline ${name} требует массив строк.`)
  }
  return value.map(entry => string(entry, name))
}

function number(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Timeline ${name} требует конечное число.`)
  }
  return value
}

function boolean(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`Timeline ${name} требует логическое значение.`)
  }
  return value
}

function optionalBoolean(value: unknown, name: string): boolean | undefined {
  return value === undefined ? undefined : boolean(value, name)
}

function selectionOptions(clearPrevious: unknown): { clearPrevious: boolean } | undefined {
  return clearPrevious === undefined ? undefined : { clearPrevious: boolean(clearPrevious, 'clearPrevious') }
}

function optionalChoice<T extends string>(value: unknown, choices: readonly T[], name: string): T | undefined {
  if (value === undefined || choices.includes(value as T)) {
    return value as T | undefined
  }
  throw new TypeError(`Timeline ${name} допускает значения ${choices.join(', ')}.`)
}

function coordinate(value: unknown): { x: number, y: number } {
  const point = object(value, 'point')
  return { x: number(point.x, 'point.x'), y: number(point.y, 'point.y') }
}
