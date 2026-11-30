import type { SFCExpressionEvaluationContext, TimelineRecipeFill, TimelineTooltipArea, TimelineTooltipBlock, TimelineTooltipDefinition, TimelineTooltipLayoutContent, TimelineTooltipRule, TimelineTooltipSettings, TimelineTooltipTiming } from '@endge/core'
import type { TimelineGroupInput, TimelineTaskInput, TimelineTooltipOptions, TimelineTooltipSpec } from '@nova-lab/timeline'
import type { compileTimelineGroupAppearance } from './timeline-group-appearance'
import type { createRecipeAssets, TimelineRecipeTooltipOverrides } from './timeline-task-recipes'
import { compileComponentSFCExpression, evaluateComponentSFCExpression, resolveTimelineTooltipTiming, timelineTooltipExpressions } from '@endge/core'
import { timelineExpressionLocals } from './timeline-expression-context'
import { timelineRecipeDrawingPrimitives } from './timeline-recipe-drawing'
import { layoutTimelineTooltip } from './timeline-tooltip-layout'

export function prepareTimelineTooltips(
  settings: TimelineTooltipSettings,
  props: string[],
  locals: string[],
  definitions: readonly (TimelineTooltipDefinition & { when?: string })[] = [],
) {
  const sources = timelineTooltipExpressions({
    rules: [...settings.rules, ...definitions.map((definition, index) => ({ ...definition, id: String(index), when: definition.when ?? 'true' }))],
  })
  const expressions = new Map(sources.map((source) => {
    const expression = compileComponentSFCExpression(source, { props, locals: [...locals, '$task', '$group', '$timeline', '$value'] })
    const error = expression.diagnostics.find(item => item.severity === 'error')
    if (error) {
      throw new TypeError(error.message)
    }
    return [source, expression.value] as const
  }))
  function evaluate(
    source: string,
    context: SFCExpressionEvaluationContext | undefined,
    task: object | null,
    group: unknown,
    timeline?: object,
    cellValue?: unknown,
  ): unknown {
    try {
      const value = expressions.get(source)
      if (value?.kind !== 'expression' || !value.expression) {
        return value?.kind === 'literal' ? value.value : undefined
      }
      return evaluateComponentSFCExpression(value.expression, {
        ...context,
        context: context?.context ?? {},
        host: context?.host ?? null,
        dataScope: context?.dataScope ?? null,
        props: context?.props ?? {},
        locals: { ...timelineExpressionLocals(context?.locals, timeline ?? { pointer: null }), $task: task, $group: group ?? null, $value: cellValue ?? null },
      })
    }
    catch {
      return undefined
    }
  }
  return { settings, evaluate }
}

export function timelineTooltipFills(settings: TimelineTooltipSettings | undefined, overrides: readonly TimelineTooltipDefinition[] = []): TimelineRecipeFill[] {
  const fills = new Map<string, TimelineRecipeFill>()
  function collect(fill: TimelineRecipeFill | undefined): void {
    if (fill && typeof fill !== 'string') {
      fills.set(JSON.stringify(fill), fill)
    }
  }
  function collectBlock(block: TimelineTooltipBlock): void {
    collect(block.fill)
    if (block.layout.type === 'split') {
      collectBlock(block.layout.first)
      collectBlock(block.layout.second)
    }
  }
  function collectFrames(content: TimelineTooltipLayoutContent): void {
    for (const frame of Object.values(content.frames ?? {})) {
      collect(frame.fill)
    }
  }
  for (const definition of [...(settings?.rules ?? []), ...overrides]) {
    collect(definition.background)
    if (definition.content.format === 'blocks') {
      collectBlock(definition.content.block)
    }
    else if (definition.content.format === 'layout') {
      collectFrames(definition.content)
    }
    for (const variant of definition.variants ?? []) {
      collectFrames(variant.content)
    }
  }
  return [...fills.values()]
}

export function createTimelineTooltipSpec(
  definition: TimelineTooltipDefinition,
  evaluate: (source: string) => unknown,
  assets: ReturnType<typeof createRecipeAssets>,
  task: object = {},
  timing?: TimelineTooltipTiming,
): TimelineTooltipSpec {
  let dimensions: string | undefined
  let layout: ReturnType<typeof layoutTimelineTooltip>
  return {
    ...timing,
    render: ({ x, y, width, height, placement, canvasWidth, canvasHeight }) => {
      const key = `${canvasWidth}:${canvasHeight}`
      if (key !== dimensions) {
        dimensions = key
        layout = layoutTimelineTooltip(definition, evaluate, Math.max(1, canvasWidth - 12), Math.max(1, canvasHeight - 12), task)
      }
      if (!layout) {
        return []
      }
      const left = placement === 'left'
        ? x - layout.width - 8
        : placement === 'right'
          ? x + width + 8
          : placement === 'cursor' ? x + 12 : x + (width - layout.width) / 2
      const top = placement === 'top'
        ? y - layout.height - 8
        : placement === 'bottom'
          ? y + height + 8
          : placement === 'cursor' ? y + 12 : y + (height - layout.height) / 2
      return timelineRecipeDrawingPrimitives(layout.drawing, left, top, assets.ref)
    },
  }
}

export function timelineTooltipResolver(
  prepared: ReturnType<typeof prepareTimelineTooltips> | undefined,
  getContext: () => SFCExpressionEvaluationContext | undefined,
  assets: ReturnType<typeof createRecipeAssets>,
  overrides?: ReadonlyMap<string, TimelineRecipeTooltipOverrides>,
  columns?: ReturnType<typeof compileTimelineGroupAppearance>,
  columnExpressions?: ReturnType<typeof prepareTimelineTooltips>,
  nativeFallback = false,
): NonNullable<TimelineTooltipOptions<TimelineGroupInput, TimelineTaskInput>['resolveHover']> {
  const timing = prepared && resolveTimelineTooltipTiming(prepared.settings)
  const byArea = new Map<TimelineTooltipArea, TimelineTooltipRule[]>()
  for (const rule of prepared?.settings.rules ?? []) {
    if (rule.paused) {
      continue
    }
    // Existing rules covered both native task hover targets before area selection existed.
    for (const area of rule.area ? [rule.area] : ['task', 'task-group'] as const) {
      const rules = byArea.get(area)
      if (rules) {
        rules.push(rule)
      }
      else {
        byArea.set(area, [rule])
      }
    }
  }
  let previous: {
    key: readonly unknown[]
    fields: Map<string, unknown>
    spec: TimelineTooltipSpec | null | undefined
  } | undefined
  return (hover) => {
    const { task, group, pointer: hit } = hover
    const isTask = hit.area === 'task' || hit.area === 'task-group'
    const rules = byArea.get(hit.area)
    if (!rules?.length && !(isTask && overrides?.size) && !(hit.area === 'group' && columns?.tooltipDefinitions.length)) {
      previous = undefined
      return !prepared && nativeFallback ? undefined : null
    }
    const context = getContext()
    const key = [hit.area, hit.taskId, hit.groupId, hit.columnId, hit.pointId, hit.linkId, task, group, context, hover.revision]
    let profile: ReturnType<NonNullable<typeof hover.getTaskProfile>> | undefined
    const readProfile = () => profile ??= hover.getTaskProfile?.()
    let cell: ReturnType<NonNullable<typeof hover.getCell>> | undefined
    const readCell = () => cell ??= hover.getCell?.()
    let column: ReturnType<NonNullable<typeof columns>['resolveCell']> | undefined
    const readColumn = () => {
      const bounds = readCell()
      if (hit.area === 'group' && columns && hit.columnId && group && bounds) {
        column ??= columns.resolveCell(hit.columnId, group, bounds.value, bounds.width)
      }
      return column
    }
    let selection: ReturnType<typeof hover.getSelection> | undefined
    const readSelection = () => selection ??= hover.getSelection()
    const values = new Map<string, unknown>()
    const readField = (field: string): unknown => {
      if (values.has(field)) {
        return values.get(field)
      }
      let value: unknown
      switch (field) {
        case 'selection':
          value = JSON.stringify(readSelection().taskIds)
          break
        case 'selectedTask':
          value = readSelection().task
          break
        case 'cellValue':
          value = readCell()?.value
          break
        case 'cellWidth':
          value = readCell()?.width
          break
        case 'profileId':
          value = readProfile()?.id
          break
        case 'recipeId':
          value = readProfile()?.recipeId ?? null
          break
        case 'variantId':
          value = readProfile()?.variantId ?? readColumn()?.variantId ?? null
          break
        case 'blockId':
          value = hover.getTaskBlockId?.() ?? (group && readColumn()?.rendering?.hit(group, hit.x, hit.y)) ?? null
          break
        default:
          value = hit[field as keyof typeof hit]
      }
      values.set(field, value)
      return value
    }
    if (previous && key.every((value, index) => Object.is(value, previous!.key[index]))
      && [...previous.fields].every(([field, value]) => Object.is(readField(field), value))) {
      return previous.spec
    }
    const fields = new Map<string, unknown>()
    const record = (field: string) => {
      const value = readField(field)
      fields.set(field, value)
      return value
    }
    const cellValue = () => hover.getCell ? record('cellValue') : undefined
    const pointer = Object.fromEntries([...Object.keys(hit), 'recipeId', 'variantId', 'blockId'].map(field => [field, undefined]))
    for (const field of Object.keys(pointer)) {
      Object.defineProperty(pointer, field, {
        enumerable: true,
        get: () => record(field),
      })
    }
    const timeline = {
      pointer,
      get selection() {
        record('selection')
        record('selectedTask')
        return readSelection()
      },
    }
    const datum = task ?? group ?? {}
    function scopedTooltip(
      variant: (TimelineTooltipDefinition & { when?: string }) | undefined,
      base: (TimelineTooltipDefinition & { when?: string }) | undefined,
      evaluate: (source: string) => unknown,
    ) {
      if (variant && (!variant.when || evaluate(variant.when))) {
        return createTimelineTooltipSpec(variant, evaluate, assets, datum, timing)
      }
      if (base && (!base.when || evaluate(base.when))) {
        return createTimelineTooltipSpec(base, evaluate, assets, datum, timing)
      }
    }
    function resolve(): TimelineTooltipSpec | null | undefined {
      const taskProfile = isTask && overrides?.size ? readProfile() : undefined
      if (isTask && overrides?.size) {
        record('profileId')
        record('variantId')
      }
      const scoped = taskProfile && overrides?.get(taskProfile.id)
      if (task && scoped && taskProfile) {
        const variant = taskProfile.variantId === undefined ? scoped.base : scoped.variants.get(taskProfile.variantId)
        const spec = scopedTooltip(variant, scoped.recipe, source => scoped.evaluate(source, task, timeline))
        if (spec) {
          return spec
        }
      }
      if (hit.area === 'group' && columnExpressions && hover.getCell) {
        record('cellWidth')
        const value = cellValue()
        const cell = readColumn()
        if (cell) {
          const spec = scopedTooltip(cell.variantTooltip, cell.tooltip, source => columnExpressions.evaluate(source, context, null, group, timeline, value))
          if (spec) {
            return spec
          }
        }
      }
      if (prepared && rules) {
        const evaluate = (source: string) => prepared.evaluate(source, context, task, group, timeline, cellValue())
        for (const rule of rules) {
          if (!evaluate(rule.when)) {
            continue
          }
          const variant = rule.variants?.find(item => !item.paused && item.when && evaluate(item.when) === true)
          const definition = variant ? { ...rule, content: variant.content } : rule.basePaused ? undefined : rule
          if (definition) {
            return createTimelineTooltipSpec(definition, evaluate, assets, datum, timing)
          }
        }
      }
      return !prepared && nativeFallback ? undefined : null
    }
    const spec = resolve()
    previous = { key, fields, spec }
    return spec
  }
}
