import type { ResolvedTimelineRecipeStyle, TimelineRecipeNode, TimelineTooltipLayoutContent } from '@endge/core'
import type { TimelineRecipeDrawing } from './timeline-recipe-drawing'
import { isTimelineRecipeContentVisible, measureTimelineRecipe, readTimelineVisualNumber, timelineRecipeWithFlowContent } from '@endge/core'
import { createTimelineRecipeDrawing, drawTimelineRecipe, timelineRecipeInset as timelineTooltipInset } from './timeline-recipe-drawing'
import { measureTimelineRecipeText } from './timeline-recipe-text'

export { timelineTooltipInset }

export function measureTimelineTooltipRecipe(
  content: TimelineTooltipLayoutContent,
  width: number,
  evaluate: (source: string) => unknown,
  task: object,
  maxHeight = 4096,
  previewStyles?: Readonly<Record<string, ResolvedTimelineRecipeStyle>>,
) {
  const { frames } = content
  const recipe = timelineRecipeWithFlowContent(content.recipe, frames)
  const prepared = createTimelineRecipeDrawing(recipe)(task, evaluate, undefined, previewStyles)
  const { styles, styled, elements, text, textValue, baseline } = prepared
  const insets = frames && Object.fromEntries(Object.entries(frames).map(([id, frame]) => [id, frame.padding ?? 0]))
  const input = {
    insets,
    task,
    timeToPx: () => Number.NaN,
    measureBaseline: (element: NonNullable<typeof recipe.elements>[number], width: number, height: number) => baseline(element.id, width, height),
    evaluate,
    styles,
  }
  const fittedText = [...elements.values()].filter(item =>
    item.position.flowFill && item.position.mode === 'flow' && styles[item.id]?.layerHeight === undefined && text(item.id))
  if (fittedText.length) {
    const sizing = measureTimelineRecipe(recipe, { ...input, bounds: { x: 0, y: 0, width, height: maxHeight } })
    for (const element of fittedText) {
      const bounds = sizing.rectangles[element.id]
      const content = text(element.id)
      if (bounds && content) {
        const height = measureTimelineRecipeText(content, textValue(content), bounds.width).height
        styles[element.id] = { ...styles[element.id], layerHeight: Math.max(element.position.height, height) }
      }
    }
  }
  const children = new Map<string, NonNullable<typeof recipe.elements>>()
  for (const element of elements.values()) {
    const parent = element.position.blockId
    if (parent && element.position.mode === 'flow') {
      const siblings = children.get(parent) ?? []
      siblings.push(element)
      children.set(parent, siblings)
    }
  }
  function natural(node: TimelineRecipeNode, width: number): { node: TimelineRecipeNode, height: number } {
    const padding = frames?.[node.id]?.padding ?? 0
    const innerWidth = Math.max(1, width - 2 * timelineTooltipInset(padding, width))
    if (node.type === 'split') {
      const at = node.at
      if (node.axis === 'x') {
        const offset = at.offsetExpression ? evaluate(at.offsetExpression) : at.offset
        const position = typeof offset !== 'number' || !Number.isFinite(offset) || at.mode === 'time'
          ? innerWidth / 2
          : at.mode === 'ratio' ? innerWidth * (at.offsetExpression ? offset / 100 : offset) : at.edge === 'end' ? innerWidth - offset : offset
        const leftWidth = Math.min(innerWidth, Math.max(0, position))
        const first = natural(node.first, leftWidth)
        const second = natural(node.second, innerWidth - leftWidth)
        return { node: { ...node, first: first.node, second: second.node }, height: 2 * padding + Math.max(first.height, second.height) }
      }
      const first = natural(node.first, innerWidth)
      const second = natural(node.second, innerWidth)
      return {
        node: { ...node, at: { mode: 'px', edge: 'start', offset: first.height }, first: first.node, second: second.node },
        height: 2 * padding + first.height + second.height,
      }
    }
    if (styles[node.id]?.visible === false || width <= 0) {
      return { node, height: 0 }
    }
    const value = text(node.id)
    const textHeight = value ? measureTimelineRecipeText(value, textValue(value), innerWidth).height : 0
    const icon = styled.get(node.id)?.content
    const iconHeight = icon?.type === 'icon' && isTimelineRecipeContentVisible(icon, evaluate) ? 14 : 0
    let occupied = 0
    let count = 0
    let maxBaseline = 0
    let belowBaseline = 0
    if (node.flow) {
      const { direction, crossAlignment } = node.flow
      const gap = styles[node.id]?.flowGap ?? node.flow.gap ?? 0
      for (const child of children.get(node.id) ?? []) {
        const style = styles[child.id]
        if (style?.visible === false) {
          continue
        }
        const childWidth = style?.layerWidth ?? child.position.width
        const childHeight = child.shape === 'circle' ? childWidth : style?.layerHeight ?? child.position.height
        if (direction === 'column') {
          occupied += childHeight + (count ? gap : 0)
          count++
        }
        else if (crossAlignment === 'baseline') {
          const offset = baseline(child.id, childWidth, childHeight) ?? childHeight
          maxBaseline = Math.max(maxBaseline, offset)
          belowBaseline = Math.max(belowBaseline, childHeight - offset)
          occupied = maxBaseline + belowBaseline
        }
        else {
          occupied = Math.max(occupied, childHeight)
        }
      }
    }
    const flowHeight = occupied + 2 * (styles[node.id]?.flowPadding ?? node.flow?.padding ?? 0)
    return { node, height: Math.max(textHeight, iconHeight, flowHeight) + 2 * padding }
  }

  let fixedHeight = readTimelineVisualNumber(content.heightExpression, evaluate, 1, 4096) ?? content.height
  if (fixedHeight === undefined && content.freePlacementHeight !== undefined && recipe.elements?.some(item => item.position.mode !== 'flow')) {
    fixedHeight = content.freePlacementHeight
  }
  const automatic = fixedHeight === undefined ? natural(recipe.layout, width) : undefined
  const overlayHeight = Math.max(0, ...(recipe.overlays ?? []).map(item => (styles[item.id]?.layerTop ?? item.top) + (styles[item.id]?.layerHeight ?? item.height)))
  const backdropHeight = automatic && recipe.backdrop?.flow ? natural(recipe.backdrop, width).height : 0
  const height = Math.max(1, Math.min(maxHeight, fixedHeight ?? Math.max(automatic?.height ?? 0, overlayHeight, backdropHeight)))
  const geometry = measureTimelineRecipe(automatic ? { ...recipe, layout: automatic.node } : recipe, {
    ...input,
    bounds: { x: 0, y: 0, width, height },
  })
  return { height, geometry, styled, styles, elements, text, textValue, prepared, insets }
}

export function drawTimelineTooltipRecipe(
  content: TimelineTooltipLayoutContent,
  width: number,
  evaluate: (source: string) => unknown,
  task: object,
  maxHeight: number,
): { height: number, drawing: TimelineRecipeDrawing[] } {
  const measured = measureTimelineTooltipRecipe(content, width, evaluate, task, maxHeight)
  const { height, geometry } = measured
  const drawing: TimelineRecipeDrawing[] = []
  for (const [id, box] of Object.entries(geometry.frames ?? {})) {
    const frame = content.frames?.[id]
    if (frame?.fill !== undefined && box.width > 0 && box.height > 0) {
      drawing.push({ ...box, type: 'rect', fill: frame.fill, radius: frame.radius ?? 0, opacity: frame.opacity })
    }
  }
  drawing.push(...drawTimelineRecipe(measured.prepared, geometry, { insets: measured.insets }))
  return { height, drawing }
}
