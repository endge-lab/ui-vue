import type { EndgeWorkspaceDefinition, RComponentSFC_IR_ElementNode } from '@endge/core'
import type { SFCVueRenderAdapter } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFC, Endge } from '@endge/core'
import { Raph } from '@raphy-js/raph'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { h, isVNode } from 'vue'
import { EndgeVue_Module } from '@/modules/EndgeVue_Module'
import { NativeVueSFCAdapter } from '@/services/render/sfc/native-vue-sfc-adapter'
import { createSFCVueRenderContext } from '@/ui/render/sfc/SFCRender_Context'
import { renderSFCNode } from '@/ui/render/sfc/SFCRender_Node'

const TEST_WORKSPACE: EndgeWorkspaceDefinition = {
  identity: 'workspace-test',
  displayName: 'Test Workspace',
  startupCompositionIdentity: null,
  dataMode: 'live',
  managedBy: 'user',
  managedById: null,
  installedIntegrations: [],
  configuration: {
    vars: [],
    values: {},
    locales: [{ code: 'en', displayName: 'English', shortLabel: 'EN', direction: 'ltr' }],
    defaultLocale: 'en',
    fallbackLocale: 'en',
    themes: [
      { identity: 'light', displayName: 'Light' },
      { identity: 'dark', displayName: 'Dark' },
    ],
    defaultTheme: 'light',
    timezones: [
      { identity: 'local', displayName: 'Local time' },
      { identity: 'UTC', displayName: 'UTC' },
    ],
    defaultTimezone: 'local',
    defaultAuthProfileIdentity: null,
    sfcAdapterIds: ['vue-native'],
    defaultSfcAdapterId: 'vue-native',
    sfcEditing: {
      cancelOn: [{ event: 'keydown', key: ['Escape'] }, { event: 'focusout' }],
      commitOn: [{ event: 'keydown', key: ['Enter'] }],
    },
    tooltips: { side: 'right', align: 'start', openDelay: 250, closeDelay: 100 },
    diagnostics: {
      telemetry: {
        collection: {
          enabled: false,
          signals: ['log'],
          minSeverity: 9,
          maxRecords: 2_000,
        },
        outputs: [],
        routes: [],
      },
      snapshots: {
        content: { telemetry: true, problems: true, configuration: false },
        shortcut: {
          triggerSet: [],
          content: { telemetry: true, problems: true, configuration: false },
        },
        automatic: {
          enabled: false,
          errorCount: 10,
          windowSeconds: 60,
          cooldownSeconds: 300,
          outputIds: [],
        },
      },
    },
  },
}

describe('проверка SFC-адаптер модуля Endge Vue', () => {
  beforeEach(() => {
    Endge.uiRegistry.adapters.reset()
    Endge.workspace.apply(TEST_WORKSPACE)
  })

  afterEach(() => {
    Endge.uiRegistry.adapters.reset()
    Endge.workspace.apply(TEST_WORKSPACE)
  })

  it('использует ключ вызова компонента для диаграммы и её меток после изменения порядка', () => {
    const module = new EndgeVue_Module()
    module.setup()
    module.build()
    const chart = compileComponentSFC('<template><TimelineChart id="chart" /></template>')
    const group = compileComponentSFC(`<script setup lang="ts">
defineProps<{ resources: Array<{ id: string }> }>()
</script>
<template>
  <TimelineGroup>
    <Component is="resource-chart" for="resource in props.resources" :key="resource.id" />
  </TimelineGroup>
</template>`, { isTimelineChartComponent: () => true })
    expect(group.diagnostics).toEqual([])
    const root = group.ir?.template.roots[0]
    if (!root) {
      throw new Error('TimelineGroup did not compile')
    }
    const reader = vi.spyOn(Endge.program, 'getArtifact').mockReturnValue({
      ref: { entityType: 'component-sfc', identity: 'resource-chart', id: 'resource-chart' },
      sourceHash: '',
      compilerVersion: '',
      status: 'valid',
      diagnostics: [],
      dependencies: [],
      capabilities: ['renderable'],
      metadata: { self: {}, nodes: [] },
      payload: { ir: chart.ir },
    })
    try {
      function renderCharts(ids: string[]) {
        const context = createSFCVueRenderContext({ resources: ids.map(id => ({ id })) })
        const rendered = renderSFCNode(h, root!, context)
        if (!isVNode(rendered)) {
          throw new Error('TimelineGroup did not render')
        }
        const slot = rendered.children as { default: () => unknown[] }
        return slot.default().filter(isVNode)
      }

      const first = renderCharts(['runway', 'stands'])
      const next = renderCharts(['stands', 'runway'])
      expect(first.map(chart => chart.key)).toEqual(['runway', 'stands'])
      expect(next.map(chart => chart.props?.chartKey)).toEqual(['stands', 'runway'])
      expect(next.map(chart => chart.props?.personalMarkerScope))
        .toEqual(first.map(chart => chart.props?.personalMarkerScope).reverse())
    }
    finally {
      reader.mockRestore()
    }
  })

  it('регистрирует и активирует vue-native для выбранного Workspace', () => {
    const module = new EndgeVue_Module()

    module.setup()
    module.build()

    expect(Endge.uiRegistry.adapters.active?.id).toBe(NativeVueSFCAdapter.id)
  })

  it('повторный start после reset не объявляет фазу watch заново (смена фасета)', () => {
    const module = new EndgeVue_Module()
    module.setup()
    module.build()
    module.start()
    const watchPhases = () => Raph.phases.filter(phase => phase.name === 'watch').length
    expect(watchPhases()).toBe(1)
    // switchContext: reset + start; после первого кадра Raph запрещает definePhases.
    Raph.flush()
    module.reset()
    expect(() => module.start()).not.toThrow()
    expect(watchPhases()).toBe(1)
    module.reset()
  })

  it('завершается ошибкой до запуска runtime, если выбранный адаптер не зарегистрирован', () => {
    const module = new EndgeVue_Module()
    module.setup()
    Endge.workspace.apply({
      ...TEST_WORKSPACE,
      configuration: {
        ...TEST_WORKSPACE.configuration,
        sfcAdapterIds: ['customer-aodb'],
        defaultSfcAdapterId: 'customer-aodb',
      },
    })

    expect(() => module.build()).toThrow(
      'adapter "customer-aodb" is not registered. Registered adapters: vue-native',
    )
  })

  it('направляет визуальные примитивы через выбранный адаптер', () => {
    const module = new EndgeVue_Module()
    const customerAdapter: SFCVueRenderAdapter = {
      ...NativeVueSFCAdapter,
      id: 'customer-aodb',
      renderers: {
        ...NativeVueSFCAdapter.renderers,
        Input: input => input.h('customer-input', {
          ...input.attrs,
          value: input.props.value,
        }),
      },
    }
    module.setup()
    Endge.uiRegistry.adapters.register(customerAdapter)
    Endge.workspace.apply({
      ...TEST_WORKSPACE,
      configuration: {
        ...TEST_WORKSPACE.configuration,
        sfcAdapterIds: ['vue-native', 'customer-aodb'],
        defaultSfcAdapterId: 'customer-aodb',
      },
    })
    module.build()

    const node: RComponentSFC_IR_ElementNode = {
      id: 'custom-input',
      kind: 'element',
      tag: 'Input',
      props: {
        value: { kind: 'literal', value: 'SU 1402' },
      },
      directives: {},
      children: [],
    }
    const rendered = renderSFCNode(h, node, createSFCVueRenderContext({}))

    expect(isVNode(rendered)).toBe(true)
    if (!isVNode(rendered)) {
      return
    }
    expect(rendered.type).toBe('customer-input')
    expect(rendered.props?.value).toBe('SU 1402')
  })
})
