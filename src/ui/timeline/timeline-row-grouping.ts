import type { RComponentSFC_IR_Value, TimelineGroupAppearance, TimelineGroupingSettings, TimelineGroupingValue } from '@endge/core'
import type { TimelineGroupInput, TimelineGroupRowContext, TimelineGroupRowPresentation } from '@nova-lab/timeline'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFCExpression, TIMELINE_GROUPING_ID_PREFIX, timelineGroupingGroupId } from '@endge/core'
import { evaluateSFCValue, readSFCObjectPath } from '@/ui/render/sfc/SFCRender_Evaluator'
import { compileTimelineGroupAppearance } from './timeline-group-appearance'

type GeneratedGroup = TimelineGroupInput & { title: string, groupingLevel: number, groupingKey: TimelineGroupingValue }

export function isGeneratedTimelineGroup(id: string): boolean {
  return id.startsWith(TIMELINE_GROUPING_ID_PREFIX)
}

export function compileTimelineRowGrouping(
  settings: TimelineGroupingSettings,
  current: () => SFCVueRenderContext | undefined,
) {
  const scope = current()
  const levels = settings.mode === 'levels'
    ? (settings.levels ?? []).filter(level => ('field' in level ? level.field : level.expression).trim())
    : []
  const read = levels.map((level) => {
    if ('field' in level) {
      const field = level.field.trim()
      return (group: TimelineGroupInput) => {
        const source = group as unknown as Record<string, unknown>
        return Object.hasOwn(source, field) ? source[field] : readSFCObjectPath(field, source)
      }
    }
    const { value, diagnostics } = compileComponentSFCExpression(level.expression, {
      props: Object.keys(scope?.props ?? {}),
      locals: [...Object.keys(scope?.locals ?? {}), '$group'],
    })
    const error = diagnostics.find(item => item.severity === 'error')
    if (error) {
      throw new TypeError(error.message)
    }
    return (group: TimelineGroupInput, context: SFCVueRenderContext | undefined) => evaluateGroupingKey(value, group, context)
  })
  const layouts: TimelineGroupAppearance = Object.fromEntries(levels.flatMap(({ row }, index) =>
    row?.mode === 'full-width' && row.layout ? [[String(index + 1), { cellRecipe: { enabled: true, layout: row.layout } }]] : []))
  const appearance = Object.keys(layouts).length ? compileTimelineGroupAppearance(layouts, current) : undefined
  function rowPresentation({ group, hasChildren }: TimelineGroupRowContext<TimelineGroupInput>): TimelineGroupRowPresentation<TimelineGroupInput> | undefined {
    if (!hasChildren || !isGeneratedTimelineGroup(group.id)) {
      return
    }
    const { groupingLevel, title } = group as GeneratedGroup
    const row = levels[groupingLevel - 1]?.row
    if (row?.mode !== 'full-width') {
      return
    }
    const resolve = appearance?.resolver(String(groupingLevel))
    return {
      mode: 'full-width',
      label: title,
      background: row.background,
      content: resolve ? cell => resolve(group, { value: title, width: cell.width })?.content?.(cell) : undefined,
    }
  }

  return {
    active: read.length > 0,
    rowPresentation: levels.some(level => level.row?.mode === 'full-width') ? rowPresentation : undefined,
    project(groups: readonly TimelineGroupInput[], context: SFCVueRenderContext | undefined, expanded: ReadonlyMap<string, boolean>) {
      const parents = new Map<string, GeneratedGroup>()
      const sourceIds = new Set(groups.flatMap(group => group ? [group.id] : []))
      if ([...sourceIds].some(isGeneratedTimelineGroup)) {
        throw new TypeError('Группировка Timeline резервирует префикс ID endge:group:.')
      }
      const missing = context?.context.locale?.startsWith('ru') ? 'Без значения' : 'No value'
      const leaves = groups.map((group) => {
        if (!group || (group.parentId != null && sourceIds.has(group.parentId))) {
          return group
        }
        const path: TimelineGroupingValue[] = []
        let parentId: string | null = null
        read.forEach((accessor, index) => {
          const key = normalizeGroupingKey(accessor(group, context))
          path.push(key)
          const id = timelineGroupingGroupId(path)
          if (!parents.has(id)) {
            parents.set(id, {
              id,
              parentId,
              title: key === null ? missing : String(key),
              groupingLevel: index + 1,
              groupingKey: key,
              expanded: expanded.get(id) ?? settings.defaultExpanded,
            })
          }
          parentId = id
        })
        return { ...group, parentId }
      })
      return [...parents.values(), ...leaves]
    },
  }
}

function evaluateGroupingKey(value: RComponentSFC_IR_Value, group: TimelineGroupInput, context: SFCVueRenderContext | undefined): unknown {
  if (!context) {
    return undefined
  }
  try {
    return evaluateSFCValue(value, { ...context, locals: { ...context.locals, $group: group } })
  }
  catch {
    return undefined
  }
}

function normalizeGroupingKey(value: unknown): TimelineGroupingValue {
  if (typeof value === 'string') {
    return value.trim() || null
  }
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ? value : null
}
