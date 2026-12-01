import type { TimelineChart } from '@nova-lab/timeline'
import type { InjectionKey, Ref } from 'vue'
import type { TimelineViewportRange } from './timeline-input'

type TimelineHandle = ReturnType<typeof TimelineChart.mount>

export interface TimelineGroupContext {
  labelWidth: Readonly<Ref<number | undefined>>
  resizeLabels: (width: number) => void
  height: (key: string) => number | undefined
  resize: (key: string, height: number) => void
  attach: (key: string, handle: TimelineHandle, api: typeof TimelineChart) => () => void
  viewport: () => TimelineViewportRange | undefined
}

export const timelineGroupKey: InjectionKey<TimelineGroupContext> = Symbol('TimelineGroup')
export const timelinePreviewInteractionKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('TimelinePreviewInteraction')
export const timelinePreviewGroupsHiddenKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('TimelinePreviewGroupsHidden')
export const timelinePreviewFocusKey: InjectionKey<Readonly<Ref<{ sourceStart: number, chartKey?: string } | undefined>>> = Symbol('TimelinePreviewFocus')

export interface TimelinePreviewSelection {
  id: string
  kind: 'task' | 'summary' | 'background' | 'group' | 'point' | 'link'
}

export const timelinePreviewSelectionKey: InjectionKey<(chartKey: string, selection?: TimelinePreviewSelection) => void>
  = Symbol('TimelinePreviewSelection')
