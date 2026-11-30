import type { TimelineChartHandle, TimelineEvents } from '@nova-lab/timeline'
import { TIMELINE_NATIVE_EVENT_NAMES } from '@endge/core'

const nativeEvents: Record<keyof typeof TimelineEvents, string> = TIMELINE_NATIVE_EVENT_NAMES

export function subscribeTimelineEvents(
  chart: TimelineChartHandle,
  constants: typeof TimelineEvents,
  observed: ReadonlySet<string>,
  dispatch: (name: string, payload: unknown) => void,
): () => void {
  const release: Array<() => void> = []
  for (const key of Object.keys(nativeEvents) as Array<keyof typeof TimelineEvents>) {
    const event = constants[key]
    const name = nativeEvents[key]
    if (event && observed.has(name)) {
      release.push(chart.on(event, payload => dispatch(name, timelineEventSnapshot(payload))))
    }
  }
  if (observed.has('taskSelected')) {
    release.push(chart.on(constants.SelectionChanged, ({ previous, next }) => {
      if (previous.taskIds.length === next.taskIds.length && previous.taskIds.every((id, index) => id === next.taskIds[index])) {
        return
      }
      dispatch('taskSelected', { taskId: next.taskIds[0] ?? null, taskIds: [...next.taskIds] })
    }))
  }
  return () => release.forEach(unsubscribe => unsubscribe())
}

function timelineEventSnapshot(payload: object): unknown {
  const { event, task, shadow, ...data } = payload as Record<string, unknown>
  const drag = shadow && typeof shadow === 'object' ? shadow as Record<string, unknown> : undefined
  return timelineDataSnapshot({
    ...data,
    ...(event instanceof Event ? { event: inputEventSnapshot(event) } : {}),
    ...(Object.hasOwn(payload, 'task') ? { task: taskSnapshot(task) } : {}),
    ...(Object.hasOwn(payload, 'shadow')
      ? { shadow: drag
          ? {
              task: taskSnapshot(drag.task),
              groupId: recordId(drag.group),
              startTime: drag.startTime,
              endTime: drag.endTime,
              mode: drag.mode,
              x: drag.x,
              y: drag.y,
              width: drag.width,
              height: drag.height,
              dragOffsetX: drag.dragOffsetX,
              dragOffsetY: drag.dragOffsetY,
              isMeta: drag.isMeta,
            }
          : null }
      : {}),
  })
}

function taskSnapshot(task: unknown): unknown {
  if (!task || typeof task !== 'object' || !('item' in task && 'api' in task && 'chart' in task)) {
    return task
  }
  return task.item
}

function recordId(value: unknown): unknown {
  return value && typeof value === 'object' && 'id' in value ? value.id : null
}

function inputEventSnapshot(event: Event): Record<string, unknown> {
  return {
    type: event.type,
    timeStamp: event.timeStamp,
    defaultPrevented: event.defaultPrevented,
    ...(event instanceof MouseEvent
      ? {
          x: event.clientX,
          y: event.clientY,
          button: event.button,
          buttons: event.buttons,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        }
      : {}),
    ...(event instanceof KeyboardEvent
      ? {
          key: event.key,
          code: event.code,
          repeat: event.repeat,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        }
      : {}),
  }
}

// Events and Action results cross the SFC boundary as detached data.
export function timelineDataSnapshot(value: unknown): unknown {
  return snapshotValue(value, new WeakSet<object>())
}

function snapshotValue(value: unknown, parents: WeakSet<object>): unknown {
  if (value == null || typeof value === 'boolean' || typeof value === 'string') {
    return value
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null
  }
  if (typeof value !== 'object' || parents.has(value)) {
    return undefined
  }
  const prototype = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return undefined
  }
  parents.add(value)
  try {
    if (Array.isArray(value)) {
      return value.map(entry => snapshotValue(entry, parents) ?? null)
    }
    const snapshot: Array<[string, unknown]> = []
    for (const [key, field] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
        continue
      }
      const copy = snapshotValue(field, parents)
      if (copy !== undefined) {
        snapshot.push([key, copy])
      }
    }
    return Object.fromEntries(snapshot)
  }
  finally {
    parents.delete(value)
  }
}

export function timelineHitSnapshot(task: unknown): unknown {
  return timelineDataSnapshot(taskSnapshot(task))
}
