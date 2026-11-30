import type { TimelineRecipeLayout } from '@endge/core'
import type { TimelineGroupInput, TimelineTaskInput, TimelineTaskRecipePrepareContext } from '@nova-lab/timeline'
import { describe, expect, it } from 'vitest'
import { compileTimelineGroupAppearance } from '@/ui/timeline/timeline-group-appearance'
import { createTimelineTaskRenderRecipe } from '@/ui/timeline/timeline-task-recipes'
import { drawTimelineTooltipRecipe, measureTimelineTooltipRecipe } from '@/ui/timeline/timeline-tooltip-recipe'

const center = { mode: 'ratio', offset: 0.5 } as const

function recipe(value: string): TimelineRecipeLayout {
  return {
    backdrop: { id: 'backdrop', type: 'rect', fill: 'transparent', flow: { direction: 'row', alignY: 'center', gap: 3, padding: 3 } },
    layout: { id: 'body', type: 'rect', fill: 'transparent', content: { type: 'text', align: 'left', value } },
    elements: [{
      id: 'dot',
      type: 'rect',
      shape: 'circle',
      fill: '#facc15',
      position: { blockId: 'backdrop', mode: 'flow', x: center, y: center, width: 14, height: 14 },
    }],
  }
}

describe('timeline flow at the renderer entry points', () => {
  it.each([90, 155, 240])('draws the column label after the indicator at width %i', (width) => {
    const layout = recipe('')
    if (layout.layout.type === 'rect' && layout.layout.content) {
      Object.assign(layout.layout.content, { value: '$value', template: true })
    }
    const group = { id: 'group' }
    const appearance = compileTimelineGroupAppearance({ name: { cellRecipe: { enabled: true, layout } } }, () => undefined)
    const content = appearance.resolver('name')?.(group)?.content
    expect(content?.({ x: 100, y: 30, width, height: 36, group, data: 'Алексей Орлов', color: '#262626', selected: false, hovered: false }))
      .toContainEqual(expect.objectContaining({ type: 'text', x: 123, width: width - 29, text: 'Алексей Орлов' }))
  })

  it('prepares the same layout for a beam', () => {
    const taskRecipe = createTimelineTaskRenderRecipe(recipe('Рейс'))
    const context = {
      x: 50,
      y: 10,
      width: 155,
      height: 36,
      group: null,
      item: { id: 'flight', startTime: 0, endTime: 1000 },
      api: { timeToPx: (time: number) => time, pxPerMs: 1 },
    } as TimelineTaskRecipePrepareContext<TimelineGroupInput, TimelineTaskInput>
    expect(taskRecipe.prepare?.(context)).toMatchObject({
      rectangles: { dot: { x: 53, width: 14 }, body: { x: 70, width: 132 } },
    })
    expect(taskRecipe.labels).toContainEqual(expect.objectContaining({ id: 'body', text: 'Рейс' }))
  })

  it.each(['row', 'column'] as const)('keeps wrapped text visible in an automatically sized tooltip %s', (direction) => {
    const layout = recipe('Первый ряд\nВторой ряд')
    if (layout.backdrop?.flow) {
      layout.backdrop.flow.direction = direction
    }
    const content = { format: 'layout' as const, recipe: layout }
    const measure = measureTimelineTooltipRecipe(content, 135, () => undefined, {})
    const { dot, body } = measure.geometry.rectangles
    expect(body.height).toBeGreaterThan(dot.height)
    const axis = direction === 'row' ? 'x' : 'y'
    const extent = direction === 'row' ? dot.width : dot.height
    expect(body[axis]).toBe(dot[axis] + extent + 3)
    expect(body.y + body.height).toBeLessThanOrEqual(measure.height - 3)
    const drawn = drawTimelineTooltipRecipe(content, 135, () => undefined, {}, 4096)
    expect(drawn.drawing.filter(primitive => primitive.type === 'text').map(primitive => primitive.value).join(' '))
      .toMatch(/Первый.*Второй/)
  })
})
