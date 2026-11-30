import type { TimelineTooltipBlock, TimelineTooltipDefinition, TimelineTooltipText } from '@endge/core'
import type { TimelineRecipeDrawing } from './timeline-recipe-drawing'
import type { TimelineTextPaint } from './timeline-recipe-text'
import { resolveTimelineTooltipAppearance } from '@endge/core'
import { timelineTextParagraphs, wrapTimelineText } from './timeline-recipe-text'
import { drawTimelineTooltipRecipe, timelineTooltipInset } from './timeline-tooltip-recipe'

export function layoutTimelineTooltip(
  authored: TimelineTooltipDefinition,
  evaluate: (source: string) => unknown,
  maxWidth = Infinity,
  maxHeight = Infinity,
  task: object = {},
): { width: number, height: number, drawing: TimelineRecipeDrawing[] } | null {
  const definition = resolveTimelineTooltipAppearance(authored, evaluate)
  const drawing: TimelineRecipeDrawing[] = []
  const width = Math.max(1, Math.min(definition.width, maxWidth))
  const padding = timelineTooltipInset(definition.padding, width)
  const contentWidth = Math.max(1, width - 2 * padding)
  const content = definition.content
  if (content.format === 'layout') {
    const inner = drawTimelineTooltipRecipe(content, contentWidth, evaluate, task, Math.max(1, maxHeight - 2 * padding))
    if (!inner.drawing.length) {
      return null
    }
    const height = Math.min(maxHeight, inner.height + 2 * padding)
    return {
      width,
      height,
      drawing: [
        { type: 'rect', x: 0, y: 0, width, height, fill: definition.background, radius: definition.radius, opacity: definition.opacity },
        ...inner.drawing.map(item => ({ ...item, x: item.x + padding, y: item.y + padding })),
      ],
    }
  }

  function placeText(content: TimelineTooltipText, x: number, y: number, width: number): number {
    let top = y
    const result = content.expression ? evaluate(content.value) : content.value
    const value = typeof result === 'number' || typeof result === 'string' || typeof result === 'boolean' ? String(result) : ''
    const paint: TimelineTextPaint = { color: '#fff', size: 13, family: 'Arial', ...content.style }
    for (const paragraph of timelineTextParagraphs(value, content.format, paint)) {
      for (const line of wrapTimelineText(paragraph, width)) {
        const height = Math.ceil(Math.max(content.style?.size ?? 13, ...line.map(run => run.size)) * 1.35)
        if (top + height > maxHeight) {
          return top - y
        }
        let left = x
        for (const run of line) {
          if (run.value.trim()) {
            const { value, width, ...style } = run
            drawing.push({ type: 'text', x: left, y: top, width: Math.min(width + 2, x + Math.max(0, maxWidth) - left), height, value, style })
          }
          left += run.width
        }
        top += height
      }
      top += paragraph.gap
    }
    return top - y
  }

  function placeBlock(block: TimelineTooltipBlock, x: number, y: number, width: number): number {
    const padding = timelineTooltipInset(block.padding ?? 0, width)
    const left = x + padding
    const top = y + padding
    const bodyWidth = Math.max(1, width - 2 * padding)
    const index = drawing.length
    const layout = block.layout
    let height: number
    if (layout.type === 'content') {
      height = placeText(layout.content, left, top, bodyWidth)
    }
    else if (layout.direction === 'horizontal') {
      const firstWidth = Math.max(1, Math.floor(bodyWidth * (layout.ratio ?? 0.5)))
      height = Math.max(
        placeBlock(layout.first, left, top, firstWidth),
        placeBlock(layout.second, left + firstWidth, top, Math.max(1, bodyWidth - firstWidth)),
      )
    }
    else {
      const firstHeight = placeBlock(layout.first, left, top, bodyWidth)
      height = firstHeight + placeBlock(layout.second, left, top + firstHeight, bodyWidth)
    }
    const outerHeight = Math.min(maxHeight - y, 2 * padding + height)
    if (block.fill && outerHeight > 0) {
      drawing.splice(index, 0, { type: 'rect', x, y, width, height: outerHeight, fill: block.fill, radius: block.radius ?? 0, opacity: block.opacity })
    }
    return Math.max(0, outerHeight)
  }

  const bodyHeight = content.format === 'blocks'
    ? placeBlock(content.block, padding, padding, contentWidth)
    : placeText(content, padding, padding, contentWidth)
  if (!drawing.length) {
    return null
  }
  const height = Math.min(maxHeight, 2 * padding + bodyHeight)
  drawing.unshift({ type: 'rect', x: 0, y: 0, width, height, fill: definition.background, radius: definition.radius, opacity: definition.opacity })
  return { width, height, drawing }
}
