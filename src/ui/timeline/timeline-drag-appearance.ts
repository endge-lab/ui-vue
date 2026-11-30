import type { TimelineDragAppearanceSet, TimelineDragAppearanceSettings, TimelineDragHandle } from '@endge/core'
import type { TimelineGroupInput, TimelineTaskDragAppearance, TimelineTaskDragAppearanceOptions, TimelineTaskDragHandleAppearance, TimelineTaskInput } from '@nova-lab/timeline'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFCExpression } from '@endge/core'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'
import { timelineRecipeIconAsset } from './timeline-recipe-icon'

function prepareHandle(handle: TimelineDragHandle): TimelineTaskDragHandleAppearance {
  if (handle.type === 'lines') {
    return handle
  }
  const source = handle.type === 'asset'
    ? handle.value.trim()
    : timelineRecipeIconAsset({
        type: 'icon',
        align: 'center',
        value: handle.name,
        iconSource: 'lucide',
        iconShapes: handle.shapes,
        iconColor: handle.color,
      })
  return source ? { type: 'image', source } : { type: 'lines' }
}

function prepareSet(set: TimelineDragAppearanceSet): TimelineTaskDragAppearance {
  return {
    cursors: set.cursors,
    handles: {
      resizeStart: prepareHandle(set.handles.resizeStart),
      resizeEnd: prepareHandle(set.handles.resizeEnd),
    },
  }
}

export function prepareTimelineDragAppearance(settings: TimelineDragAppearanceSettings, props: string[], locals: string[]) {
  const expressions = new Map<string, ReturnType<typeof compileComponentSFCExpression>['value']>()
  const scope = { props, locals: [...locals, '$task', '$group'] }
  const rules = (settings.rules ?? []).flatMap(({ when, appearance }) => {
    const source = when.trim()
    if (!source) {
      return []
    }
    let expression = expressions.get(source)
    if (!expression) {
      const result = compileComponentSFCExpression(source, scope)
      const error = result.diagnostics.find(item => item.severity === 'error')
      if (error) {
        throw new TypeError(error.message)
      }
      expressions.set(source, result.value)
      expression = result.value
    }
    return [{ expression, appearance: prepareSet(appearance) }]
  })
  const readsExternalContext = rules.some(({ expression }) => expression.kind === 'expression'
    && (expression.dataMetaReads?.length || expression.vocabReads?.length || expression.reads.some(read =>
      read.source !== 'local' || (read.path[0] !== '$task' && read.path[0] !== '$group'))))
  return { base: prepareSet(settings.base), rules, readsExternalContext }
}

export function timelineDragAppearanceOptions(
  prepared: ReturnType<typeof prepareTimelineDragAppearance>,
  context: SFCVueRenderContext | undefined,
): TimelineTaskDragAppearanceOptions<TimelineGroupInput, TimelineTaskInput> {
  if (!context || !prepared.rules.length) {
    return { default: prepared.base }
  }
  return {
    default: prepared.base,
    resolve: ({ task, group }) => {
      const scope = { ...context, locals: { ...context.locals, $task: task, $group: group } }
      for (const { expression, appearance } of prepared.rules) {
        try {
          if (evaluateSFCValue(expression, scope)) {
            return appearance
          }
        }
        catch {
          // A rule whose input is unavailable can be skipped in favor of the next rule.
        }
      }
      return undefined
    },
  }
}
