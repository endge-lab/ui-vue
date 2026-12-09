import type { ComponentSFCEventRuntimeSource, TimelineRuntimeActionTarget } from '@endge/core'
import type { VNode } from 'vue'
import type { SFCVueRenderContext, SFCVueRenderElementInput, SFCVueRenderFunction } from '@/services/render/sfc/sfc-vue-render.type'
import { Endge, TIMELINE_NATIVE_EVENT_DEFINITIONS } from '@endge/core'
import { cloneVNode, isVNode } from 'vue'
import { MODULE_VISUAL_ATTRIBUTE } from '@/services/modules/vue-module'
import { resolveSFCModuleScope } from '@/ui/render/sfc/SFCRender_Adapter'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'
import SFCTimelineChart from '@/ui/timeline/SFCTimelineChart.vue'
import SFCTimelineGroup from '@/ui/timeline/SFCTimelineGroup.vue'
import { resolveTimelinePresetContribution } from '@/ui/timeline/timeline-presets'

const timelineEventNames = [...TIMELINE_NATIVE_EVENT_DEFINITIONS.map(item => item.name), 'taskSelected']

export const SFCRender_TimelineChart: SFCVueRenderFunction = (input) => {
  const member = input.context.timelineGroupMember
  const declaredKey = member?.key ?? (input.node.directives.key
    ? evaluateSFCValue(input.node.directives.key, input.context)
    : input.props.id)
  const key = String(declaredKey ?? input.context.iteration?.key ?? input.node.id)
  const presetName = input.props.preset ?? (Endge.configuration.isResolved && Endge.mode !== 'debugger'
    ? Endge.configuration.current.defaultTimelinePreset
    : undefined)
  const entry = typeof presetName === 'string'
    ? resolveTimelinePresetContribution(resolveSFCModuleScope(input.context), presetName, input.props.preset == null)
    : undefined
  if ((entry?.value.definition?.attributes?.hidden ?? input.props.hidden) === true && Endge.mode !== 'debugger') {
    return null
  }
  const hasBoundary = input.context.componentStack.length <= 1
    && input.context.host?.getArtifact()?.payload.runtimeDependencies?.boundaries.some(boundary => (
      boundary.kind === 'timeline' && boundary.id === input.node.id
    ))
  const source = timelineEventSource(input)
  const boundary = input.context.eventBoundary
  // The root renderer UID identifies a live consumer, never a persisted chart.
  const markerScope = (member?.scope ?? input.context.consumerScope).replace(/^renderer:\d+(?=\/|$)/, 'root')
  const markerKey = String(declaredKey ?? source.ref ?? input.node.id)
  const observedEvents = timelineEventNames.filter(name =>
    input.node.events?.some(binding => binding.name === name) || boundary?.observesChild(source, name))
  return input.h(SFCTimelineChart, {
    ...input.attrs,
    [MODULE_VISUAL_ATTRIBUTE]: entry?.visualToken,
    modulePreset: entry?.value,
    modulePresetIdentity: entry?.reference?.identity,
    modulePresetVersion: entry?.reference?.version,
    sourceStart: input.node.sourceRange?.start,
    sourceChildren: input.node.children,
    recipeContext: input.context,
    key,
    chartKey: key,
    personalMarkerScope: JSON.stringify([markerScope, markerKey]),
    legacyPersonalMarkerScope: JSON.stringify([input.context.consumerScope, key]),
    boundaryId: hasBoundary ? input.node.id : undefined,
    input: presetName === input.props.preset ? input.props : { ...input.props, preset: presetName },
    readonly: input.context.host?.readonly ?? false,
    theme: input.context.context.theme === 'dark' ? 'dark' : 'light',
    observedEvents,
    registerActions: (actions) => {
      const ref = source.ref
      return ref && !input.context.iteration && input.context.componentStack.length <= 1
        && input.context.host?.registerNodeActionTarget
        ? input.context.host.registerNodeActionTarget(ref, timelineActionTarget(input, actions))
        : undefined
    },
    dispatch: (name, payload, actions, context) => routeTimelineEvent(input, name, payload, actions, context),
  })
}

export const SFCRender_TimelineGroup: SFCVueRenderFunction = (input) => {
  const charts = input.children.flatMap(collectCharts)
  const order = charts.map(node => String(node.props?.chartKey))
  return input.h(SFCTimelineGroup, {
    ...input.attrs,
    input: input.props,
    order,
    changed: payload => routeTimelineEvent(input, 'rangeChanged', payload),
  }, {
    default: () => charts.map((node, index) => cloneVNode(node, {
      key: order[index],
      splitAfter: input.props.splitter === true && index < charts.length - 1,
    })),
  })
}

function collectCharts(node: string | VNode): VNode[] {
  if (typeof node === 'string') {
    return []
  }
  if (node.type === SFCTimelineChart) {
    return [node]
  }
  return Array.isArray(node.children) ? node.children.filter(isVNode).flatMap(collectCharts) : []
}

function timelineActionTarget(input: SFCVueRenderElementInput, value: TimelineRuntimeActionTarget) {
  return {
    type: 'component.timeline',
    identity: String(input.props.ref ?? input.props.id ?? input.node.id),
    value,
  }
}

function timelineEventSource(input: SFCVueRenderElementInput, target?: TimelineRuntimeActionTarget): ComponentSFCEventRuntimeSource {
  return {
    nodeId: input.node.id,
    componentTag: input.node.tag,
    ref: typeof input.props.ref === 'string' ? input.props.ref : undefined,
    target: target ? timelineActionTarget(input, target) : undefined,
  }
}

function routeTimelineEvent(
  input: SFCVueRenderElementInput,
  name: string,
  payload: unknown,
  target?: TimelineRuntimeActionTarget,
  context: SFCVueRenderContext = input.context,
): void {
  void input.context.eventBoundary?.routeChild(timelineEventSource(input, target), name, payload, input.node.events ?? [], [], 0, {
    ...context.props,
    ...context.locals,
  })
}
