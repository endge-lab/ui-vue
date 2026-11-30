import type { RComponentSFC_IR_Value, TimelineAppearanceValue, TimelineGroupAppearance, TimelineGroupCellAppearance, TimelineGroupCellBlock, TimelineGroupCellFormat, TimelineRecipeLayout } from '@endge/core'
import type { TimelineGroupColumnPresentation, TimelineGroupInput, TimelineVisualPrimitive, TimelineVisualRect } from '@nova-lab/timeline'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFCExpression, evaluateComponentSFCExpression, measureTimelineRecipe, timelineGroupAppearanceExpressions, timelineGroupCellRecipeExpressions, timelineRecipeRects, timelineRecipeTooltips, timelineRecipeWithFlowContent } from '@endge/core'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'
import { createTimelineRecipeDrawing, drawTimelineRecipe, hitTestTimelineRecipeBlocks, timelineRecipeDrawingPrimitives } from './timeline-recipe-drawing'
import { timelineRecipeIconAsset } from './timeline-recipe-icon'

type Presentation = TimelineGroupColumnPresentation<TimelineGroupInput>
const weights = ['100', '200', '300', '400', '500', '600', '700', '800', '900'] as const

function fontWeight(value: number) {
  return weights[Math.max(0, Math.min(8, Math.round(value / 100) - 1))]
}

export function compileTimelineGroupAppearance(
  appearance: TimelineGroupAppearance,
  current: () => SFCVueRenderContext | undefined,
) {
  const scope = current()
  const props = Object.keys(scope?.props ?? {})
  const locals = [...Object.keys(scope?.locals ?? {}), '$group']
  function compile(sources: readonly string[], locals: string[]) {
    const compiled = new Map<string, RComponentSFC_IR_Value>()
    for (const source of sources) {
      const result = compileComponentSFCExpression(source, { props, locals })
      const error = result.diagnostics.find(item => item.severity === 'error')
      if (error) {
        throw new TypeError(error.message)
      }
      compiled.set(source, result.value)
    }
    return compiled
  }
  const compiled = compile(timelineGroupAppearanceExpressions(appearance), locals)
  const recipeExpressions = compile(timelineGroupCellRecipeExpressions(appearance), [...locals, '$value'])
  const formatters = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>()
  function format(value: unknown, kind?: TimelineGroupCellFormat): string {
    const text = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
    if (!text.trim() || !kind || kind === 'text') {
      return text
    }
    const context = current()?.context
    const locale = context?.locale ?? 'en'
    const zone = context?.timezone ?? 'UTC'
    try {
      const key = JSON.stringify([kind, locale, zone])
      let formatter = formatters.get(key)
      if (!formatter) {
        formatter = kind === 'date'
          ? new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone: zone })
          : new Intl.NumberFormat(locale, { style: kind === 'percent' ? 'percent' : 'decimal' })
        if (formatters.size >= 12) {
          formatters.clear()
        }
        formatters.set(key, formatter)
      }
      const number = Number(text)
      const parsed = kind === 'date' && !Number.isFinite(number) ? Date.parse(text) : number
      return Number.isFinite(parsed) ? formatter.format(parsed) : text
    }
    catch {
      return text
    }
  }
  function evaluate(source: string, group: TimelineGroupInput): unknown {
    const context = current()
    if (!context) {
      return undefined
    }
    try {
      return evaluateSFCValue(compiled.get(source), { ...context, locals: { ...context.locals, $group: group } })
    }
    catch {
      return undefined
    }
  }
  function value<T extends string | number>(
    input: TimelineAppearanceValue<T> | undefined,
    group: TimelineGroupInput,
    type: 'string' | 'number',
  ): T | undefined {
    const result = input && typeof input === 'object' ? evaluate(input.expression, group) : input
    const valid = type === 'string' ? typeof result === 'string' : typeof result === 'number' && Number.isFinite(result)
    return valid ? result as T : undefined
  }
  function rule(columnId: string, group: TimelineGroupInput) {
    const column = Object.hasOwn(appearance, columnId) && appearance[columnId]
    return column ? column.rules?.find(item => item.when.trim() && evaluate(item.when, group)) : undefined
  }
  function recipeContent(recipe: TimelineRecipeLayout) {
    const layout = timelineRecipeWithFlowContent(recipe)
    const prepare = createTimelineRecipeDrawing(layout)
    const targets = timelineRecipeRects(layout).filter(block => block.blockId).reverse()
    const hits = new Map<string, (group: TimelineGroupInput, x: number, y: number) => string | null>()
    const content: NonNullable<Presentation['content']> = (cell) => {
      if (cell.width <= 0 || cell.height <= 0) {
        return []
      }
      const context = current()
      const evaluationContext = {
        ...context,
        props: context?.props ?? {},
        context: context?.context ?? {},
        host: context?.host ?? null,
        dataScope: context?.dataScope ?? null,
        locals: { ...context?.locals, $group: cell.group, $value: cell.data },
      }
      const prepared = prepare(cell.group, (source) => {
        const value = recipeExpressions.get(source)
        if (value?.kind === 'literal') {
          return value.value
        }
        try {
          return value?.expression && evaluateComponentSFCExpression(value.expression, evaluationContext)
        }
        catch {
          return undefined
        }
      }, cell.color)
      const geometry = measureTimelineRecipe(layout, {
        bounds: { x: 0, y: 0, width: cell.width, height: cell.height },
        task: cell.group,
        timeToPx: () => Number.NaN,
        evaluate: prepared.evaluate,
        styles: prepared.styles,
        measureBaseline: (element, width, height) => prepared.baseline(element.id, width, height),
      })
      if (targets.length) {
        if (hits.size >= 512 && !hits.has(cell.group.id)) {
          hits.delete(hits.keys().next().value!)
        }
        hits.set(cell.group.id, (group, x, y) => group === cell.group
          ? hitTestTimelineRecipeBlocks(targets, geometry, x - cell.x, y - cell.y, block =>
              (prepared.styles[block.id]?.visible ?? block.visible) === false
              || (prepared.styles[block.id]?.opacity ?? block.opacity) === 0)
          : null)
      }
      return timelineRecipeDrawingPrimitives(drawTimelineRecipe(prepared, geometry, { nativeText: true }), cell.x, cell.y)
    }
    return { content, hit: (group: TimelineGroupInput, x: number, y: number) => hits.get(group.id)?.(group, x, y) ?? null }
  }
  const cells = new Map(Object.entries(appearance).flatMap(([id, column]) => {
    if (!column || !column.cellRecipe) {
      return []
    }
    const { enabled, layout } = column.cellRecipe
    const variants = layout.variants?.filter(variant => !variant.paused).map(variant =>
      ({ ...variant, rendering: recipeContent(variant.recipe) })) ?? []
    const base = enabled && !layout.basePaused ? recipeContent(layout) : undefined
    return [[id, { layout, base, variants }]] as const
  }))
  const tooltipDefinitions = [...cells.values()].flatMap(({ layout }) => timelineRecipeTooltips(layout))
  function resolveCell(columnId: string, group: TimelineGroupInput, value: unknown, width: number) {
    const cell = cells.get(columnId)
    if (!cell) {
      return
    }
    const context = current()
    const variant = cell.variants.find((variant) => {
      if ((variant.minWidthPx !== undefined && width < variant.minWidthPx)
        || (variant.maxWidthPx !== undefined && width > variant.maxWidthPx)) {
        return false
      }
      if (!variant.when) {
        return variant.minWidthPx !== undefined || variant.maxWidthPx !== undefined
      }
      if (!context) {
        return false
      }
      try {
        return evaluateSFCValue(recipeExpressions.get(variant.when), {
          ...context,
          locals: { ...context.locals, $group: group, $value: value },
        }) === true
      }
      catch {
        return false
      }
    })
    return {
      variantId: variant?.id ?? null,
      rendering: variant?.rendering ?? cell.base,
      tooltip: cell.layout.tooltip,
      variantTooltip: variant ? variant.tooltip : cell.layout.basePaused ? undefined : cell.layout.baseTooltip,
    }
  }
  const resolvers = new Map<string, { inherited?: Presentation['resolve'], resolve: NonNullable<Presentation['resolve']> }>()
  function resolver(columnId: string, inherited?: Presentation['resolve']): Presentation['resolve'] {
    const column = Object.hasOwn(appearance, columnId) && appearance[columnId]
    if (!column) {
      return inherited
    }
    const cached = resolvers.get(columnId)
    if (cached && cached.inherited === inherited) {
      return cached.resolve
    }

    const resolve: NonNullable<Presentation['resolve']> = (group, bounds) => {
      const renderRecipe = resolveCell(columnId, group, bounds?.value, bounds?.width ?? 0)?.rendering?.content
      const base = column.base
      const matching = rule(columnId, group)?.appearance
      const cell = matching ? { ...base, ...matching } : base
      const preset = inherited?.(group)
      if (!cell) {
        return renderRecipe ? { ...preset, leading: undefined, trailing: undefined, meter: undefined, content: renderRecipe } : preset
      }

      const color = value(cell.color, group, 'string')
      const background = value(cell.background, group, 'string')
      const fontFamily = value(cell.fontFamily, group, 'string')
      const fontSize = value(cell.fontSize, group, 'number')
      const weight = value(cell.fontWeight, group, 'number')
      const padding = value(cell.padding, group, 'number')
      const content = renderRecipe ?? cellContent(cell, group)
      return {
        ...preset,
        ...(color === undefined ? {} : { color }),
        ...(background === undefined ? {} : { background }),
        ...(fontFamily === undefined ? {} : { fontFamily }),
        ...(fontSize === undefined ? {} : { fontSize: Math.max(1, fontSize) }),
        ...(weight === undefined ? {} : { fontWeight: fontWeight(weight) }),
        ...(padding === undefined ? {} : { paddingStart: padding, paddingEnd: padding }),
        ...(cell.align === undefined ? {} : { align: cell.align }),
        ...(cell.overflow === undefined ? {} : { overflow: cell.overflow }),
        ...(renderRecipe || cell.mode === 'layout' || cell.mode === 'indicator' ? { leading: undefined, trailing: undefined, meter: undefined } : {}),
        ...(content ? { content } : {}),
      }
    }
    resolvers.set(columnId, { inherited, resolve })
    return resolve
  }
  function cellContent(appearance: TimelineGroupCellAppearance, group: TimelineGroupInput): Presentation['content'] {
    const mode = appearance.mode ?? 'text'
    const label: TimelineGroupCellBlock = { id: '', type: 'text', format: appearance.format }
    const layout = mode === 'layout'
      ? appearance.layout
      : mode === 'indicator' && appearance.indicator
        ? {
            id: '',
            type: 'row' as const,
            children: appearance.indicatorPlacement === 'after' ? [label, appearance.indicator] : [appearance.indicator, label],
          }
        : appearance.format && appearance.format !== 'text' ? label : undefined
    if (!layout) {
      return undefined
    }
    return (cell) => {
      const primitives: TimelineVisualPrimitive[] = []
      const fontFamily = value(appearance.fontFamily, group, 'string')
      const fontSize = value(appearance.fontSize, group, 'number') ?? 12
      const defaultWeight = value(appearance.fontWeight, group, 'number') ?? 400
      function isVisible(block: TimelineGroupCellBlock): boolean {
        return !block.when?.trim() || Boolean(evaluate(block.when, group))
      }
      function draw(block: TimelineGroupCellBlock, bounds: TimelineVisualRect, visible = false): void {
        if (bounds.width <= 0 || bounds.height <= 0 || (!visible && !isVisible(block))) {
          return
        }
        const size = value(block.size, group, 'number')
        if (block.type === 'row' || block.type === 'column') {
          const children = block.children?.filter(isVisible) ?? []
          const horizontal = block.type === 'row'
          const axis = horizontal ? 'width' : 'height'
          const offset = horizontal ? 'x' : 'y'
          const gap = Math.min(5, bounds[axis] / Math.max(1, children.length * 3))
          const spans = children.map(child => horizontal && (child.type === 'icon' || child.type === 'dot')
            ? Math.max(0, value(child.size, group, 'number') ?? (child.type === 'icon' ? 16 : 8))
            : 0)
          const available = Math.max(0, bounds[axis] - gap * Math.max(0, children.length - 1))
          const fixed = spans.reduce((sum, span) => sum + span, 0)
          const flexible = spans.filter(span => span === 0).length
          const flex = Math.max(0, available - fixed) / Math.max(1, flexible)
          const shrink = fixed > available ? available / fixed : 1
          let cursor = bounds[offset]
          children.forEach((child, index) => {
            const span = spans[index] ? spans[index]! * shrink : flex
            draw(child, { ...bounds, [offset]: cursor, [axis]: span }, true)
            cursor += span + gap
          })
          return
        }
        const color = value(block.color, group, 'string') ?? cell.color
        const align = block.align ?? appearance.align ?? 'left'
        const raw = typeof block.value === 'object'
          ? evaluate(block.value.expression, group)
          : block.value ?? cell.data
        if (block.type === 'text') {
          const weight = value(block.weight, group, 'number') ?? defaultWeight
          primitives.push({
            type: 'text',
            ...bounds,
            text: format(raw, block.format),
            color,
            font: { family: fontFamily ?? 'Roboto, sans-serif', size: Math.max(1, size ?? fontSize), weight: fontWeight(weight) },
            align: { horizontal: align, vertical: 'middle' },
            ellipsis: appearance.overflow !== 'clip',
          })
          return
        }
        if (block.type === 'meter') {
          const ratio = Math.max(0, Math.min(1, Number(raw) || 0))
          const height = Math.min(bounds.height, Math.max(1, size ?? 6))
          const rect = { type: 'rect' as const, x: bounds.x, y: bounds.y + (bounds.height - height) / 2, width: bounds.width, height, color, radius: height / 2 }
          primitives.push({ ...rect, opacity: 0.18 })
          if (ratio) {
            primitives.push({ ...rect, width: rect.width * ratio })
          }
          return
        }
        const extent = Math.min(bounds.width, bounds.height, Math.max(0, size ?? (block.type === 'dot' ? 8 : 16)))
        const x = align === 'right' ? bounds.x + bounds.width - extent : align === 'center' ? bounds.x + (bounds.width - extent) / 2 : bounds.x
        const y = bounds.y + (bounds.height - extent) / 2
        if (block.type === 'dot') {
          primitives.push({ type: 'circle', x: x + extent / 2, y: y + extent / 2, radius: extent / 2, color })
        }
        else if (block.icon) {
          const source = timelineRecipeIconAsset({ type: 'icon', align: 'center', value: block.icon.name, iconSource: 'lucide', iconShapes: block.icon.shapes, iconColor: color })
          if (source) {
            primitives.push({ type: 'image', x, y, width: extent, height: extent, source })
          }
        }
      }
      draw(layout, cell)
      return primitives
    }
  }
  return { resolver, rule, resolveCell, tooltipDefinitions }
}
