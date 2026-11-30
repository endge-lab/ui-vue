import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { addZonedTime, floorZonedTime } from '@nova-lab/timeline/time'

export function resolveTimelineTimezone(value: unknown, fallback = 'UTC'): string {
  const timezone = typeof value === 'string' && value ? value : fallback
  if (timezone === 'local') {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone
  }
  try {
    return new Intl.DateTimeFormat('en', { timeZone: timezone }).resolvedOptions().timeZone
  }
  catch {
    return 'UTC'
  }
}

export function createTimelineTime(timezone: string, readNow = Date.now) {
  let today = Number.NaN
  let tomorrow = Number.NaN
  let calendar: {
    today: { start: number }
    yesterday: { start: number }
    tomorrow: { start: number }
  }
  function readCalendar() {
    const now = readNow()
    if (!(now >= today && now < tomorrow)) {
      today = floorZonedTime(now, 'day', timezone)
      tomorrow = floorZonedTime(addZonedTime(today, 'day', 1, timezone), 'day', timezone)
      calendar = {
        today: { start: today },
        yesterday: { start: floorZonedTime(today - 1, 'day', timezone) },
        tomorrow: { start: tomorrow },
      }
    }
    return calendar
  }
  return {
    timezone,
    get now() { return readNow() },
    get today() { return readCalendar().today },
    get yesterday() { return readCalendar().yesterday },
    get tomorrow() { return readCalendar().tomorrow },
  }
}

export function timelineExpressionLocals(locals: Record<string, unknown> | undefined, values: object) {
  const timeline = locals?.$timeline
  return {
    ...locals,
    $timeline: Object.defineProperties(
      {},
      { ...Object.getOwnPropertyDescriptors(timeline ?? {}), ...Object.getOwnPropertyDescriptors(values) },
    ),
  }
}

export function withTimelineExpressionContext(context: SFCVueRenderContext, values: object): SFCVueRenderContext {
  return { ...context, locals: timelineExpressionLocals(context.locals, values) }
}
