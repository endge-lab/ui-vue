import type { RComponentSFC_IR_ElementNode, TimelineMarkerSettings } from '@endge/core'
import { compileComponentSFC, createTimelineTooltipDefinition, listTimelinePersonalMarkerVariants, readTimelineMarkerSettings } from '@endge/core'
import { describe, expect, it } from 'vitest'
import { h, isVNode } from 'vue'
import { createSFCVueRenderContext } from '@/ui/render/sfc/SFCRender_Context'
import { SFCRender_TimelineChart } from '@/ui/render/sfc/SFCRender_Timeline'
import { createTimelineTime, withTimelineExpressionContext } from '@/ui/timeline/timeline-expression-context'
import { compileTimelineMarkerExpressions, resolveTimelineMarkerSettings } from '@/ui/timeline/timeline-markers'
import { prepareTimelineTooltips } from '@/ui/timeline/timeline-tooltips'

describe('timeline marker expressions and shared time', () => {
  it('keeps the marker state key across remounts and separates repeated charts', () => {
    const source = '<template><TimelineChart ref="chart" /></template>'
    const node = compileComponentSFC(source).ir!.template.roots[0] as RComponentSFC_IR_ElementNode
    const scope = (consumerScope: string) => {
      const rendered = SFCRender_TimelineChart({
        h,
        node,
        context: createSFCVueRenderContext({}, 0, null, null, [], consumerScope),
        props: { ref: 'chart' },
        attrs: {},
        children: [],
        renderChildren: () => [],
        renderNodes: () => [],
      })
      if (!isVNode(rendered)) {
        throw new TypeError('Timeline chart was not rendered')
      }
      return rendered.props?.personalMarkerScope
    }
    expect(scope('renderer:42')).toEqual(scope('renderer:108'))
    expect(scope('renderer:42/component:child/for:n1:item-a')).toEqual(scope('renderer:108/component:child/for:n1:item-a'))
    expect(scope('renderer:42/component:child/for:n1:item-a')).not.toEqual(scope('renderer:42/component:child/for:n1:item-b'))
  })

  it('uses calendar boundaries across 23- and 25-hour days', () => {
    const now = Date.parse('2025-03-30T12:00:00Z')
    const time = createTimelineTime('Europe/Berlin', () => now)
    expect(time.now).toBe(now)
    expect(time.tomorrow.start - time.today.start).toBe(23 * 3_600_000)
    expect(time.today.start - time.yesterday.start).toBe(24 * 3_600_000)
    const fall = createTimelineTime('Europe/Berlin', () => Date.parse('2025-10-26T12:00:00Z'))
    expect(fall.tomorrow.start - fall.today.start).toBe(25 * 3_600_000)
  })

  it('uses midnight on the next day when the current day starts inside a DST gap', () => {
    const time = createTimelineTime('America/Sao_Paulo', () => Date.parse('2018-11-04T12:00:00Z'))
    expect(time.today.start).toBe(Date.parse('2018-11-04T03:00:00Z'))
    expect(time.tomorrow.start).toBe(Date.parse('2018-11-05T02:00:00Z'))
  })

  it('preserves shared time inside a tooltip pointer context', () => {
    const now = 1_764_000_000_000
    const time = createTimelineTime('Europe/Moscow', () => now)
    const context = withTimelineExpressionContext(createSFCVueRenderContext({}), { time })
    const when = '$timeline.time.now > 0 && $timeline.pointer.area == \'task\''
    const prepared = prepareTimelineTooltips({ rules: [{ ...createTimelineTooltipDefinition('Test'), id: 'test', area: 'task', when }] }, [], ['$timeline'])
    expect(prepared.evaluate(when, context, null, null, { pointer: { area: 'task' } })).toBe(true)
    expect(prepared.evaluate(when, context, null, null, { pointer: { area: 'background' } })).toBe(false)
  })

  it('resolves a live open boundary and preserves the legacy click/drag profile', () => {
    const settings: TimelineMarkerSettings = readTimelineMarkerSettings({
      user: { enabled: true, modifier: 'alt' },
      configured: [{ id: 'past', kind: 'range', openStart: true, time: 0, endTime: { expression: '$timeline.time.now' } }],
    })
    expect(listTimelinePersonalMarkerVariants(settings)[0]).toMatchObject({ id: 'legacy', kind: 'auto' })
    expect(listTimelinePersonalMarkerVariants({ ...settings, personalVariants: [] })).toEqual([])
    const context = createSFCVueRenderContext({})
    const compiled = compileTimelineMarkerExpressions(settings, [], [])
    const resolved = resolveTimelineMarkerSettings(settings, compiled, context, 'UTC')
    expect(resolved.readsTime).toBe(true)
    expect(resolved.variants).toHaveLength(1)
    expect(resolved.interactive[0]?.({ now: 120_000, selection: { task: null, taskIds: [] }, drag: null }).marker)
      .toMatchObject({ kind: 'range', startTime: -Infinity, endTime: 120_000 })
  })
})
