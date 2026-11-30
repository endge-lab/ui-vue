import type { ModuleArtifact, ScopedModuleContext } from '@endge/core'
import type { VueModuleHost } from '@/services/modules/vue-module'
import type { TimelinePresetEntry } from '@/ui/timeline/timeline-presets'
import { createDefaultEndgeConfiguration, createLocalModuleLoader, createTimelineRecipeLayout, Endge, EndgeModule, RuntimeScope } from '@endge/core'
import { NovaAssets } from '@nova-lab/core'
import { expect, it, vi } from 'vitest'
import { createVueModuleArtifact, registerScopedTimelinePreset, registerScopedVueRenderer, VUE_MODULE_RENDERERS, VUE_MODULE_TIMELINE_PRESETS } from '@/services/modules/vue-module'
import { listTimelinePresets, registerTimelinePreset, resolveTimelinePreset, resolveTimelinePresetContribution } from '@/ui/timeline/timeline-presets'
import { compileTimelinePresetRecipe, createTimelineRecipeProfiles, createTimelineTaskRenderRecipe } from '@/ui/timeline/timeline-task-recipes'

it('resolves a module renderer and Timeline provider in the owning scope', async () => {
  const first = { identity: 'module-fixture', version: '1.0.0' }
  const second = { ...first, version: '1.0.1' }
  const createArtifact = (value: string): ModuleArtifact => ({
    create: () => new class extends EndgeModule<ScopedModuleContext> {
      override setup(ctx: ScopedModuleContext) {
        registerScopedVueRenderer(ctx, 'Table', () => value)
        registerScopedTimelinePreset(ctx, { name: 'lane', fields: { height: { type: 'number', label: 'Height', default: 20 } }, label: value }, {
          configure: () => ({ height: value === 'first' ? 100 : 200 }),
        })
      }
    }(),
  })
  const modules = Endge.runtime.modules
  modules.setup(createLocalModuleLoader([{ reference: first, artifact: createArtifact('first') }, { reference: second, artifact: createArtifact('second') }]))
  const builtIn = registerTimelinePreset({ name: 'built-in-fixture', fields: {} }, {})
  const scopeA: RuntimeScope = new RuntimeScope({ id: 'a', path: 'a', hooks: { activate: () => modules.attach(scopeA, 'visual', first) } })
  const scopeB: RuntimeScope = new RuntimeScope({ id: 'b', path: 'b', parent: scopeA, hooks: { activate: () => modules.attach(scopeB, 'visual', second) } })
  try {
    await scopeB.activate()
    expect(listTimelinePresets(scopeA).map(item => item.label ?? item.name)).toEqual(['built-in-fixture', 'first'])
    expect(listTimelinePresets(scopeB).map(item => item.label ?? item.name)).toEqual(['built-in-fixture', 'second'])
    expect(modules.resolve(scopeA, VUE_MODULE_RENDERERS, 'Table')?.value).not.toBe(modules.resolve(scopeB, VUE_MODULE_RENDERERS, 'Table')?.value)
    const resolve = () => resolveTimelinePreset('lane', {}, modules.resolve<TimelinePresetEntry>(scopeB, VUE_MODULE_TIMELINE_PRESETS, 'lane')?.value)!
    const previous = resolve()
    expect(previous.provider.configure?.({ settings: previous.settings, collapsed: false })).toEqual({ height: 200 })
    await modules.replace(scopeB, 'visual', first)
    expect(resolve().provider).not.toBe(previous.provider)
    expect(resolve().settings).toEqual({ height: 20 })
  }
  finally {
    await scopeA.dispose()
    modules.setup(undefined)
    builtIn()
  }
  expect(listTimelinePresets()).toEqual([])
})

it('uses the same factory and host dependencies for a local module artifact', () => {
  const host = {} as VueModuleHost
  const instance = new class extends EndgeModule<ScopedModuleContext> {}()
  const artifact = createVueModuleArtifact({
    default: (dependencies) => {
      expect(dependencies).toBe(host)
      return instance
    },
  }, host, ':scope { color: blue }')
  expect(artifact.create()).toBe(instance)
})

it('exposes only checked workspace presets and removes their module when deselected', async () => {
  const reference = { identity: 'rms-ui', version: '1.0.0' }
  const configuration = createDefaultEndgeConfiguration()
  configuration.timelinePresets = [{ ...reference, name: 'rms-load' }]
  const current = vi.spyOn(Endge.configuration, 'current', 'get').mockReturnValue(configuration)
  const resolved = vi.spyOn(Endge.configuration, 'isResolved', 'get').mockReturnValue(true)
  const reset = vi.fn()
  const loader = vi.fn(createLocalModuleLoader([{
    reference,
    artifact: {
      create: () => new class extends EndgeModule<ScopedModuleContext> {
        override setup(ctx: ScopedModuleContext) {
          registerScopedTimelinePreset(ctx, { name: 'rms-load', fields: {} }, { configure: () => ({ height: 100 }) })
          registerScopedTimelinePreset(ctx, { name: 'rms-shifts', fields: {} }, {})
        }

        override reset() { reset() }
      }(),
    },
  }]))
  Endge.runtime.modules.setup(loader)
  let scope: RuntimeScope | undefined
  try {
    expect(listTimelinePresets().map(preset => preset.name)).toEqual(['rms-load'])
    await Endge.runtime.prepareWorkspaceModules()
    scope = new RuntimeScope({ id: 'preset-consumer', path: 'preset-consumer', parent: Endge.runtime.workspaceModuleScope })
    expect(resolveTimelinePresetContribution(scope, 'rms-load')?.value.provider).toBeDefined()
    expect(resolveTimelinePresetContribution(scope, 'rms-shifts')).toBeUndefined()
    expect(listTimelinePresets(scope).map(preset => preset.name)).toEqual(['rms-load'])

    configuration.timelinePresets.push({ ...reference, name: 'rms-shifts' })
    await Endge.runtime.prepareWorkspaceModules()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(listTimelinePresets(scope).map(preset => preset.name)).toEqual(['rms-load', 'rms-shifts'])

    configuration.timelinePresets = []
    await Endge.runtime.prepareWorkspaceModules()
    expect(reset).toHaveBeenCalledTimes(1)
    expect(listTimelinePresets(scope)).toEqual([])
  }
  finally {
    configuration.timelinePresets = []
    await Endge.runtime.prepareWorkspaceModules()
    await scope?.dispose()
    Endge.runtime.modules.setup(undefined)
    current.mockRestore()
    resolved.mockRestore()
  }
})

it('combines a versioned JSON addition with a JavaScript preset and registers standalone JSON', async () => {
  const reference = { identity: 'hybrid-timeline', version: '2.0.0' }
  const manifest = {
    ...reference,
    formatVersion: 2 as const,
    hostApi: 1 as const,
    moduleCode: true,
    contributes: { timelinePresets: [{ name: 'original' }, { name: 'standalone' }] },
  }
  const configure = vi.fn(() => ({ height: 160 }))
  const reset = vi.fn()
  const artifact = createVueModuleArtifact({
    default: () => new class extends EndgeModule<ScopedModuleContext> {
      override setup(ctx: ScopedModuleContext) {
        registerScopedTimelinePreset(ctx, { name: 'original', fields: {} }, { configure })
      }

      override reset() { reset() }
    }(),
  }, {} as VueModuleHost, undefined, manifest, [
    { name: 'original', options: { timezone: 'UTC' } },
    { name: 'standalone', options: { timezone: 'Europe/Moscow' } },
  ])
  const modules = Endge.runtime.modules
  modules.setup(createLocalModuleLoader([{ reference, artifact }]))
  const scope: RuntimeScope = new RuntimeScope({ id: 'hybrid', path: 'hybrid', hooks: { activate: () => modules.attach(scope, 'visual', reference) } })
  try {
    await scope.activate()
    const original = resolveTimelinePresetContribution(scope, 'original')?.value
    expect(original?.provider?.configure).toBe(configure)
    expect(original?.definition?.options?.timezone).toBe('UTC')
    expect(resolveTimelinePresetContribution(scope, 'standalone')?.value.definition?.options?.timezone).toBe('Europe/Moscow')
  }
  finally {
    await scope.dispose()
    modules.setup(undefined)
  }
  expect(reset).toHaveBeenCalledTimes(1)
})

it('replaces rendering by profile ID while preserving the selector and skipping paused recipes', () => {
  const recipe = createTimelineRecipeLayout()
  const original = { recipe: createTimelineTaskRenderRecipe(recipe) }
  const other = { recipe: createTimelineTaskRenderRecipe(recipe) }
  const base = {
    taskProfiles: {
      defaultProfileId: 'other',
      profiles: { break: original, other },
      resolveProfile: () => 'break',
    },
  }
  const paused = compileTimelinePresetRecipe({ id: 'paused', kind: 'task', paused: true, recipe }, [], [])
  const replace = compileTimelinePresetRecipe({ id: 'break', recipe }, [], [])
  const result = createTimelineRecipeProfiles(base, {}, [paused], () => ({ data: {} }), NovaAssets, 'fixture', [replace])!
  expect(Object.keys(result.taskProfiles.profiles)).toEqual(['break', 'other'])
  expect(result.taskProfiles.profiles.break).toMatchObject({ recipe: expect.any(Object) })
  expect(result.taskProfiles.profiles.break.recipe).not.toBe(original.recipe)
  expect(result.taskProfiles.profiles.other).toBe(other)
  expect(typeof result.select === 'function' && result.select({ id: 'sample', groupId: 'group', kind: 'task', startTime: 0, endTime: 1 })).toBe('break')
})
