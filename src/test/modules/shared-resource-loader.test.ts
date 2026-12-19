import type { TimelinePresetEntry } from '@/ui/timeline/timeline-presets'
import { Endge, RuntimeScope, sharedResourceReference } from '@endge/core'
import { afterEach, expect, it } from 'vitest'
import { VUE_MODULE_TIMELINE_PRESETS } from '@/services/modules/vue-module'
import { createVueSharedResourceLoader } from '@/services/modules/vue-shared-resource-loader'

afterEach(() => Endge.domain.sharedModules.clear())

it('loads a declarative TimelineChart preset resource into one scope without code and releases it', async () => {
  const resource = { id: 'resource-load', reference: 'slot-ui:resource-load', kind: 'timeline-preset' as const, contract: 'timeline-preset', label: 'Load', definition: { name: 'resource-load', options: { tasks: { height: 24 } } } }
  Endge.domain.sharedModules.replace([{ identity: 'slot-ui', name: 'Slot UI', archived: false, commit: null, folders: [], documents: {}, resources: [resource] }])
  const modules = Endge.runtime.modules
  const host = () => Promise.reject(new Error('declarative preset must not load host code'))
  modules.setup(createVueSharedResourceLoader({ host }))
  const reference = await sharedResourceReference('slot-ui', resource)
  expect(reference.version).toMatch(/^preset:[0-9a-f]{64}$/)
  const scope: RuntimeScope = new RuntimeScope({ id: 'preset', path: 'preset', hooks: { activate: () => modules.attach(scope, '@slot-ui:resource-load', reference) } })
  const sibling = new RuntimeScope({ id: 'sibling', path: 'sibling' })
  await scope.activate()
  await sibling.activate()
  try {
    const entry = modules.resolve<TimelinePresetEntry>(scope, VUE_MODULE_TIMELINE_PRESETS, 'resource-load')
    expect(entry?.value.definition?.options).toEqual({ tasks: { height: 24 } })
    expect(modules.resolve(sibling, VUE_MODULE_TIMELINE_PRESETS, 'resource-load')).toBeUndefined()
  }
  finally {
    await scope.deactivate?.()
    await scope.resources.remove(`${scope.id}:module:@slot-ui:resource-load`)
  }
  expect(modules.resolve(scope, VUE_MODULE_TIMELINE_PRESETS, 'resource-load')).toBeUndefined()
})

it('rejects resources of modules that are not connected', async () => {
  const loader = createVueSharedResourceLoader({ host: () => Promise.reject(new Error('unused')) })
  await expect(loader({ identity: 'other', version: `artifact:${'a'.repeat(64)}`, resource: 'x' }, new AbortController().signal)).rejects.toThrow('unavailable')
})
