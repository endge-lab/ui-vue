import type { ResolvedTimelineRecipeStyle, TimelineRecipeBounds, TimelineRecipeFill, TimelineRecipeGeometry, TimelineRecipeLayout, TimelineRecipeRect, TimelineRecipeStyleValues } from '@endge/core'
import type { TimelineVisualPrimitive } from '@nova-lab/timeline'
import type { TimelineTextPaint } from './timeline-recipe-text'
import { applyTimelineRecipeStyle, isTimelineRecipeContentVisible, readTimelineRecipeText, resolveTimelineRecipeStyle, timelineRecipeRects } from '@endge/core'
import { timelineRecipeElementAsset } from './timeline-recipe-element'
import { timelineRecipeIconAsset } from './timeline-recipe-icon'
import { measureTimelineRecipeText, timelineRecipeTextAsset, timelineRecipeTextBaseline, timelineRecipeTextPaint } from './timeline-recipe-text'

export type TimelineRecipeDrawing<Fill extends TimelineRecipeFill = TimelineRecipeFill>
  = (TimelineRecipeBounds & { type: 'rect', fill: Fill, radius: number, opacity?: number })
    | (TimelineRecipeBounds & { type: 'text', value: string, style: TimelineTextPaint, align?: Extract<TimelineVisualPrimitive, { type: 'text' }>['align'], ellipsis?: boolean, lineHeight?: number })
    | Extract<TimelineVisualPrimitive, { type: 'image' | 'border' }>

export function timelineRecipeInset(padding: number, width: number): number {
  return Math.min(padding, Math.max(0, (width - 12) / 2))
}

export function hitTestTimelineRecipeBlocks(
  blocks: readonly TimelineRecipeRect[],
  geometry: TimelineRecipeGeometry,
  x: number,
  y: number,
  hidden: (block: TimelineRecipeRect) => boolean,
): string | null {
  for (const block of blocks) {
    const bounds = geometry.rectangles[block.id]
    const clip = geometry.elementClips?.[block.id] ?? bounds
    if (!bounds || !clip || clip.width <= 0 || clip.height <= 0 || hidden(block)
      || x < clip.x || y < clip.y || x >= clip.x + clip.width || y >= clip.y + clip.height) {
      continue
    }
    const dx = 2 * (x - bounds.x) / bounds.width - 1
    const dy = 2 * (y - bounds.y) / bounds.height - 1
    const shape = 'shape' in block ? block.shape : 'rect'
    if ((shape === 'circle' && dx * dx + dy * dy > 1)
      || (shape === 'diamond' && Math.abs(dx) + Math.abs(dy) > 1)
      || (shape === 'triangle' && Math.abs(dx) > (dy + 1) / 2)) {
      continue
    }
    return block.blockId ?? null
  }
  return null
}

export function createTimelineRecipeDrawing(recipe: TimelineRecipeLayout) {
  const rectangles = timelineRecipeRects(recipe)
  const elements = new Map(recipe.elements?.map(item => [item.id, item]))

  return (datum: object, evaluate: (source: string) => unknown, textColor?: string, previewStyles?: Readonly<Record<string, ResolvedTimelineRecipeStyle>>) => {
    const styles: Record<string, Partial<TimelineRecipeStyleValues>> = Object.create(null)
    const results = new Map<string, unknown>()
    const read = (source: string) => {
      if (!results.has(source)) {
        results.set(source, evaluate(source))
      }
      return results.get(source)
    }
    const styled = new Map(rectangles.map((rect) => {
      if (textColor && rect.content?.type === 'text' && !rect.content.textStyle?.color) {
        rect = { ...rect, content: { ...rect.content, textStyle: { ...rect.content.textStyle, color: textColor } } }
      }
      const previewStyle = previewStyles?.[rect.id]
      if (!rect.appearance && !previewStyle) {
        if (rect.visible === false) {
          styles[rect.id] = { visible: false }
        }
        return [rect.id, rect] as const
      }
      const style = previewStyle ?? resolveTimelineRecipeStyle(rect.appearance!, read)
      styles[rect.id] = { ...style, visible: style.visible ?? rect.visible }
      return [rect.id, applyTimelineRecipeStyle(rect, style)] as const
    }))
    const text = (id: string) => {
      const value = styled.get(id)?.content
      return styles[id]?.visible !== false && value?.type === 'text' && isTimelineRecipeContentVisible(value, read) ? value : undefined
    }
    const textValue = (value: NonNullable<ReturnType<typeof text>>) => readTimelineRecipeText(value, datum, read)
    const baseline = (id: string, width: number, height: number) => {
      const content = text(id)
      return content && timelineRecipeTextBaseline(content, width, height, textValue(content))
    }
    return { styled, styles, elements, text, textValue, baseline, evaluate: read }
  }
}

type PreparedRecipeDrawing = ReturnType<ReturnType<typeof createTimelineRecipeDrawing>>

export function drawTimelineRecipe(
  prepared: PreparedRecipeDrawing,
  geometry: TimelineRecipeGeometry,
  options?: { insets?: Readonly<Record<string, number>>, nativeText?: boolean },
): TimelineRecipeDrawing<string>[] {
  const { styled, styles, elements, text, textValue, evaluate } = prepared
  const drawing: TimelineRecipeDrawing<string>[] = []
  for (const [id, rect] of styled) {
    const bounds = geometry.rectangles[id]
    const box = elements.has(id) ? geometry.elementClips?.[id] : bounds
    if (!bounds || !box || !box.width || !box.height || styles[id]?.visible === false) {
      continue
    }
    if (elements.has(id) || typeof rect.fill !== 'string') {
      const image = timelineRecipeElementAsset(elements.get(id)?.shape ?? 'rect', rect, bounds, box)
      if (image) {
        drawing.push({ ...box, type: 'image', source: image })
      }
    }
    else {
      if (rect.fill !== 'transparent') {
        drawing.push({ ...box, type: 'rect', fill: rect.fill, radius: rect.radius ?? 0, opacity: rect.opacity })
      }
      if (rect.border) {
        drawing.push({
          ...box,
          type: 'border',
          color: rect.border.color,
          lineWidth: rect.border.width,
          radius: rect.radius,
          dash: rect.border.style === 'dashed' ? [rect.border.width * 3, rect.border.width * 2] : undefined,
        })
      }
    }
    const pad = options?.insets?.[id] ?? 0
    const mx = timelineRecipeInset(pad, box.width)
    const my = Math.min(pad, box.height / 2)
    const body: TimelineRecipeBounds = { x: box.x + mx, y: box.y + my, width: box.width - 2 * mx, height: box.height - 2 * my }
    const icon = rect.content
    if (icon?.type === 'icon' && isTimelineRecipeContentVisible(icon, evaluate)) {
      const source = timelineRecipeIconAsset(icon)
      const size = Math.min(elements.has(id) ? Infinity : 12, body.width - 2, body.height - 2)
      if (source && size > 0) {
        const dx = icon.align === 'left' ? 1 : icon.align === 'right' ? body.width - size - 1 : (body.width - size) / 2
        drawing.push({ type: 'image', x: body.x + dx, y: body.y + (body.height - size) / 2, width: size, height: size, source })
      }
    }
    const value = text(id)
    if (!value || body.width < (value.textStyle?.minWidth ?? 12) || body.height < (value.textStyle?.minHeight ?? 0)) {
      continue
    }
    const source = textValue(value)
    if (value.format === 'markdown') {
      const image = timelineRecipeTextAsset(value, source, body.width, body.height)
      if (image) {
        drawing.push({ ...body, type: 'image', source: image })
      }
      continue
    }
    if (options?.nativeText) {
      const style = value.textStyle
      const padding = style?.clip === false ? 0 : Math.min(style?.paddingX ?? 3, body.width / 2)
      drawing.push({
        ...body,
        x: body.x + padding,
        width: body.width - 2 * padding,
        type: 'text',
        value: source,
        style: timelineRecipeTextPaint(style),
        align: { horizontal: value.align, vertical: style?.vertical ?? 'middle' },
        ellipsis: style?.ellipsis ?? true,
        lineHeight: style?.lineHeight,
      })
      continue
    }
    const layout = measureTimelineRecipeText(value, source, body.width)
    const space = Math.max(0, body.height - layout.height)
    const top = value.textStyle?.vertical === 'top' ? 0 : value.textStyle?.vertical === 'bottom' ? space : space / 2
    for (const run of layout.runs) {
      if (top + run.y + run.height > body.height) {
        break
      }
      drawing.push({
        type: 'text',
        x: body.x + run.x,
        y: body.y + top + run.y,
        width: Math.min(run.width + 2, body.width - run.x),
        height: run.height,
        value: run.value,
        style: run.style,
      })
    }
  }
  return drawing
}

type ResolveRecipeFill = (fill: Exclude<TimelineRecipeFill, string>) => Extract<TimelineVisualPrimitive, { type: 'rect' }>['color'] | undefined

export function timelineRecipeDrawingPrimitives(drawing: readonly TimelineRecipeDrawing<string>[], x: number, y: number): TimelineVisualPrimitive[]
export function timelineRecipeDrawingPrimitives(drawing: readonly TimelineRecipeDrawing[], x: number, y: number, resolveFill: ResolveRecipeFill): TimelineVisualPrimitive[]
export function timelineRecipeDrawingPrimitives(
  drawing: readonly TimelineRecipeDrawing[],
  x: number,
  y: number,
  resolveFill?: ResolveRecipeFill,
): TimelineVisualPrimitive[] {
  return drawing.map((item): TimelineVisualPrimitive => {
    const box = { x: x + item.x, y: y + item.y, width: item.width, height: item.height }
    if (item.type === 'rect') {
      const color = typeof item.fill === 'string' ? item.fill : resolveFill?.(item.fill)
      if (color !== undefined) {
        return { ...box, type: 'rect', color, radius: item.radius, opacity: item.opacity }
      }
      const source = timelineRecipeElementAsset('rect', { id: '', type: 'rect', fill: item.fill, radius: item.radius, opacity: item.opacity }, item, item)
      return source ? { ...box, type: 'image', source } : { ...box, type: 'rect', color: 'transparent' }
    }
    if (item.type === 'border' || item.type === 'image') {
      return { ...item, ...box }
    }
    const { family, size, bold, italic, color } = item.style
    return {
      ...box,
      type: 'text',
      text: item.value,
      color,
      font: { family, size, weight: bold ? 'bold' : 'normal', style: italic ? 'italic' : 'normal' },
      ...(item.align && { align: item.align, ellipsis: item.ellipsis, lineHeight: item.lineHeight }),
    }
  })
}
