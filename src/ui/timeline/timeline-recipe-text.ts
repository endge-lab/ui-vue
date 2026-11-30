import type { EndgeTooltipMarkdownInline, TimelineRecipeContent, TimelineRecipeTextStyle } from '@endge/core'
import { parseEndgeTooltipMarkdown } from '@endge/core'

export interface TimelineTextPaint {
  color: string
  family: string
  size: number
  bold?: boolean
  italic?: boolean
}

export function timelineRecipeTextPaint(style?: TimelineRecipeTextStyle): TimelineTextPaint {
  return {
    color: style?.color ?? '#fff',
    size: style?.size ?? 11,
    family: style?.family ?? 'Roboto, sans-serif',
    bold: style?.bold,
    italic: style?.italic,
  }
}

type Run = TimelineTextPaint & { value: string }
interface Paragraph { runs: Run[], gap: number }

let measure: CanvasRenderingContext2D | null | undefined
function textWidth(value: string, font: TimelineTextPaint): number {
  if (measure === undefined && typeof document !== 'undefined') {
    measure = document.createElement('canvas').getContext('2d')
  }
  if (!measure) {
    return value.length * font.size * 0.55
  }
  measure.font = `${font.italic ? 'italic' : 'normal'} ${font.bold ? 'bold' : 'normal'} ${font.size}px ${font.family}`
  return measure.measureText(value).width
}

function styledRuns(nodes: EndgeTooltipMarkdownInline[], style: TimelineTextPaint): Run[] {
  return nodes.flatMap((node): Run[] => {
    switch (node.kind) {
      case 'text': return [{ ...style, value: node.value }]
      case 'code': return [{ ...style, family: 'monospace', value: node.value }]
      case 'strong': return styledRuns(node.children, { ...style, bold: true })
      case 'emphasis': return styledRuns(node.children, { ...style, italic: true })
      case 'link': return styledRuns(node.children, style)
      default: return []
    }
  })
}

export function timelineTextParagraphs(value: string, format: 'text' | 'markdown', style: TimelineTextPaint): Paragraph[] {
  if (!value.trim()) {
    return []
  }
  if (format === 'text') {
    return value.split(/\r?\n/).map(value => ({ runs: [{ ...style, value }], gap: 0 }))
  }

  return parseEndgeTooltipMarkdown(value).flatMap((block): Paragraph[] => {
    switch (block.kind) {
      case 'paragraph':
        return [{ runs: styledRuns(block.children, style), gap: 4 }]
      case 'heading':
        return [{ runs: styledRuns(block.children, { ...style, bold: true, size: style.size + 4 - block.level }), gap: 4 }]
      case 'list':
        return block.items.map((nodes, index) => ({
          runs: [{ ...style, value: block.ordered ? `${index + 1}. ` : '• ' }, ...styledRuns(nodes, style)],
          gap: 2,
        }))
      case 'code-block':
        return block.value.split('\n').map(value => ({ runs: [{ ...style, family: 'monospace', value }], gap: 0 }))
      default:
        return []
    }
  })
}

export function wrapTimelineText(paragraph: Paragraph, width: number): Array<Array<Run & { width: number }>> {
  const lines: Array<Array<Run & { width: number }>> = [[]]
  let x = 0
  const append = (value: string, run: Run, measured: number) => {
    if (x && x + measured > width) {
      lines.push([])
      x = 0
    }
    if (x || value.trim()) {
      lines.at(-1)!.push({ ...run, value, width: measured })
      x += measured
    }
  }
  for (const run of paragraph.runs) {
    for (const value of run.value.match(/\s+|\S+/g) ?? []) {
      const measured = textWidth(value, run)
      if (measured <= width || !value.trim()) {
        append(value, run, measured)
      }
      else {
        for (const character of value) {
          append(character, run, textWidth(character, run))
        }
      }
    }
  }
  return lines
}

export function measureTimelineRecipeText(
  content: TimelineRecipeContent,
  value: string,
  width: number,
): { height: number, runs: { x: number, y: number, width: number, height: number, value: string, style: TimelineTextPaint }[] } {
  const options = content.textStyle
  const padding = Math.min(options?.paddingX ?? 3, width / 2)
  const available = Math.max(1, width - 2 * padding)
  const style = timelineRecipeTextPaint(options)
  const runs: ReturnType<typeof measureTimelineRecipeText>['runs'] = []
  let top = 0
  const paragraphs = timelineTextParagraphs(value, content.format ?? 'text', style)
  for (const [index, paragraph] of paragraphs.entries()) {
    for (const line of wrapTimelineText(paragraph, available)) {
      const height = Math.max(options?.lineHeight ?? 0, Math.ceil(Math.max(style.size, ...line.map(run => run.size)) * 1.35))
      const used = line.reduce((total, run) => total + run.width, 0)
      let left = padding + Math.max(0, available - used) * (content.align === 'center' ? 0.5 : content.align === 'right' ? 1 : 0)
      for (const run of line) {
        if (run.value.trim()) {
          const { width, value, ...style } = run
          runs.push({ x: left, y: top, width, height, value, style })
        }
        left += run.width
      }
      top += height
    }
    if (index < paragraphs.length - 1 || options?.vertical === 'top') {
      top += paragraph.gap
    }
  }
  return { height: top, runs }
}

const baselineOffsets = new Map<string, number>()

function baselineOffset(style: TimelineTextPaint, vertical: 'top' | 'middle' | 'bottom'): number {
  const font = `${style.italic ? 'italic' : 'normal'} ${style.bold ? 'bold' : 'normal'} ${style.size}px ${style.family}`
  const key = `${vertical}|${font}`
  const cached = baselineOffsets.get(key)
  if (cached !== undefined) {
    return cached
  }
  if (measure === undefined && typeof document !== 'undefined') {
    measure = document.createElement('canvas').getContext('2d')
  }
  if (!measure) {
    return style.size * (vertical === 'top' ? 0.8 : vertical === 'bottom' ? -0.2 : 0.3)
  }
  measure.font = font
  measure.textBaseline = 'alphabetic'
  const alphabetic = measure.measureText('Mg').actualBoundingBoxAscent
  measure.textBaseline = vertical
  const offset = alphabetic - measure.measureText('Mg').actualBoundingBoxAscent
  measure.textBaseline = 'alphabetic'
  if (baselineOffsets.size >= 128) {
    baselineOffsets.delete(baselineOffsets.keys().next().value!)
  }
  baselineOffsets.set(key, offset)
  return offset
}

/** Offset to the first text baseline, matching the label or wrapped-text renderer. */
export function timelineRecipeTextBaseline(
  content: TimelineRecipeContent | undefined,
  width: number,
  height: number,
  wrappedValue?: string,
  editorScale?: number,
): number | undefined {
  if (content?.type !== 'text' || width < (content.textStyle?.minWidth ?? 12) || height < (content.textStyle?.minHeight ?? 0)) {
    return
  }
  const vertical = content.textStyle?.vertical ?? 'middle'
  if (wrappedValue === undefined) {
    const style = timelineRecipeTextPaint(content.textStyle)
    if (editorScale) {
      // The editor scales the box but keeps the CSS label font size in screen pixels.
      const lineHeight = (content.textStyle?.lineHeight ?? style.size * 1.5) / editorScale
      const slack = height - lineHeight
      const top = vertical === 'top' ? 0 : vertical === 'bottom' ? slack : slack / 2
      return top + lineHeight / 2 + baselineOffset(style, 'middle') / editorScale
    }
    const anchor = vertical === 'top' ? 0 : vertical === 'bottom' ? height : height / 2
    return anchor + baselineOffset(style, vertical)
  }
  const layout = measureTimelineRecipeText(content, wrappedValue, width)
  const first = layout.runs[0]
  if (first) {
    const slack = Math.max(0, height - layout.height)
    const top = vertical === 'top' ? 0 : vertical === 'bottom' ? slack : slack / 2
    return top + first.y + first.height / 2 + baselineOffset(first.style, 'middle')
  }
}

const markdownAssets = new Map<string, HTMLCanvasElement>()

export function timelineRecipeTextAsset(
  content: TimelineRecipeContent,
  value: string,
  width: number,
  height: number,
): HTMLCanvasElement | undefined {
  if (typeof document === 'undefined' || !value.trim() || width < (content.textStyle?.minWidth ?? 12) || height < (content.textStyle?.minHeight ?? 0) || width <= 0 || height <= 0) {
    return
  }
  const key = JSON.stringify([value, width, height, content.format, content.align, content.textStyle])
  const cached = markdownAssets.get(key)
  if (cached) {
    return cached
  }
  const layout = measureTimelineRecipeText(content, value, width)
  if (!layout.runs.length) {
    return
  }
  const canvas = document.createElement('canvas')
  const scale = Math.min(2, 2048 / Math.max(width, height), Math.sqrt(262_144 / (width * height)))
  canvas.width = Math.max(1, Math.ceil(width * scale))
  canvas.height = Math.max(1, Math.ceil(height * scale))
  const context = canvas.getContext('2d')
  if (!context) {
    return
  }
  context.scale(canvas.width / width, canvas.height / height)
  context.textBaseline = 'middle'
  const slack = Math.max(0, height - layout.height)
  const vertical = content.textStyle?.vertical
  const top = vertical === 'top' ? 0 : vertical === 'bottom' ? slack : slack / 2
  const padding = Math.min(content.textStyle?.paddingX ?? 3, width / 2)
  context.beginPath()
  context.rect(padding, 0, Math.max(0, width - 2 * padding), height)
  context.clip()
  for (const run of layout.runs) {
    if (top + run.y >= height) {
      break
    }
    const { color, family, size, bold, italic } = run.style
    context.font = `${italic ? 'italic' : 'normal'} ${bold ? 'bold' : 'normal'} ${size}px ${family}`
    context.fillStyle = color
    context.fillText(run.value, run.x, top + run.y + run.height / 2)
  }
  if (markdownAssets.size >= 96) {
    markdownAssets.delete(markdownAssets.keys().next().value!)
  }
  markdownAssets.set(key, canvas)
  return canvas
}
