import type { ModuleContribution, RuntimeScope } from '@endge/core'

import type {
  SFCVueRenderAdapterKey,
  SFCVueRenderContext,
  SFCVueRenderElementInput,
  SFCVueRenderFunction,
  SFCVueRenderResult,
} from '@/services/render/sfc/sfc-vue-render.type'
import {
  ADAPTER_RENDERER_SELECTION,
  Endge,
  ENDGE_SFC_RENDER_ADAPTER_PROTOCOL,
  ENDGE_SFC_RENDER_ADAPTER_PROTOCOL_VERSION,
  isSharedResourceSelection,
  moduleReferenceKey,
  moduleResourceAttachment,
  parseModuleRendererSelection,
  parseModuleResourceSelection,
  WORKSPACE_MODULE_ATTACHMENT_PREFIX,
  workspaceModuleAttachment,
} from '@endge/core'
import { cloneVNode, isVNode } from 'vue'
import { MODULE_VISUAL_ATTRIBUTE, VUE_MODULE_RENDERERS } from '@/services/modules/vue-module'
import { SFC_VUE_RENDER_ADAPTER_REQUIRED_KEYS } from '@/services/render/sfc/sfc-vue-render.type'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'

// Получает один renderer из активного Vue-адаптера без привязки к нему структурных renderers.
export function requireSFCAdapterRenderer(tag: SFCVueRenderAdapterKey): SFCVueRenderFunction {
  const adapter = Endge.uiRegistry.adapters.requireActive<SFCVueRenderFunction>({
    protocol: ENDGE_SFC_RENDER_ADAPTER_PROTOCOL,
    protocolVersion: ENDGE_SFC_RENDER_ADAPTER_PROTOCOL_VERSION,
    renderer: 'vue',
    requiredRendererKeys: SFC_VUE_RENDER_ADAPTER_REQUIRED_KEYS,
  })
  const renderFn = adapter.renderers[tag]
  if (!renderFn) {
    throw new Error(`[SFCRender_Adapter] adapter "${adapter.id}" has no renderer for "${tag}"`)
  }
  return renderFn
}

export function resolveSFCModuleScope(context: SFCVueRenderContext) {
  if (context.host) {
    const scope = Endge.runtime.getRuntimeScopeByHost(context.host.id)
    if (scope) {
      return scope
    }
  }
  for (const id of [...context.runtimeScopeIds].reverse()) {
    const scope = Endge.runtime.scopes.get(id)
    if (scope) {
      return scope
    }
  }
  return null
}

function renderModuleRenderer(entry: ModuleContribution<SFCVueRenderFunction>, input: SFCVueRenderElementInput): SFCVueRenderResult {
  const node = entry.value(input)
  return isVNode(node) ? cloneVNode(node, { [MODULE_VISUAL_ATTRIBUTE]: entry.visualToken }) : node
}

export function readWorkspaceRendererReferences() {
  return Endge.configuration.isResolved && Endge.mode !== 'debugger'
    ? Endge.configuration.current.defaultRenderers
    : undefined
}

export function renderWithSFCAdapter(tag: SFCVueRenderAdapterKey, input: SFCVueRenderElementInput): SFCVueRenderResult {
  const scope = resolveSFCModuleScope(input.context)
  const selection = input.context.host?.rendererSelections?.[tag]
    ?? evaluateSFCValue(input.node.props.renderer, input.context)
  if (selection === ADAPTER_RENDERER_SELECTION) {
    return requireSFCAdapterRenderer(tag)(input)
  }
  if (selection != null && selection !== '') {
    // resource('module:export') assigned in withRenderers: the implementation was
    // attached to the scope of this component and is released with it.
    const shared = parseModuleResourceSelection(selection)
    if (shared) {
      const entry = resolveSharedRenderer(scope, moduleResourceAttachment(shared), shared, tag)
      if (!entry) {
        throw new Error(`Рендерер ${tag} «${shared}» недоступен в текущей композиции.`)
      }
      return renderModuleRenderer(entry, input)
    }
    const named = parseModuleRendererSelection(selection)
    const entry = named && Endge.runtime.modules.resolveAttachment<SFCVueRenderFunction>(
      scope,
      named.attachment,
      VUE_MODULE_RENDERERS,
      `${tag}/${named.rendererId}`,
    )
    if (!entry) {
      throw new Error(`Рендерер ${tag} «${String(selection)}» недоступен в текущей композиции.`)
    }
    return renderModuleRenderer(entry, input)
  }
  const reference = readWorkspaceRendererReferences()?.[tag]
  if (reference && isSharedResourceSelection(reference)) {
    const entry = resolveSharedRenderer(Endge.runtime.workspaceModuleScope, `${WORKSPACE_MODULE_ATTACHMENT_PREFIX}${moduleResourceAttachment(reference.resource)}`, reference.resource, tag)
    if (!entry) {
      throw new Error(`Рендерер ${tag} «${reference.resource}» недоступен в рабочем пространстве.`)
    }
    return renderModuleRenderer(entry, input)
  }
  if (reference) {
    const entry = Endge.runtime.modules.resolveAttachment<SFCVueRenderFunction>(
      Endge.runtime.workspaceModuleScope,
      workspaceModuleAttachment(reference),
      VUE_MODULE_RENDERERS,
      `${tag}/${reference.rendererId}`,
    )
    if (!entry) {
      throw new Error(`Рендерер ${tag} «${moduleReferenceKey(reference)}:${reference.rendererId}» недоступен в рабочем пространстве.`)
    }
    return renderModuleRenderer(entry, input)
  }
  const entry = Endge.runtime.modules.resolve<SFCVueRenderFunction>(scope, VUE_MODULE_RENDERERS, tag, Endge.runtime.workspaceModuleScope)
  if (!entry) {
    return requireSFCAdapterRenderer(tag)(input)
  }
  return renderModuleRenderer(entry, input)
}

// Resolves a renderer exported by a shared module resource: the resource names the
// entrypoint registered by its artifact through registerNamedScopedVueRenderer.
function resolveSharedRenderer(scope: RuntimeScope | null, attachment: string, reference: string, tag: string): ModuleContribution<SFCVueRenderFunction> | undefined {
  const entrypoint = Endge.domain.sharedModules.resource(reference)?.resource.entrypoint
  return entrypoint
    ? Endge.runtime.modules.resolveAttachment<SFCVueRenderFunction>(scope, attachment, VUE_MODULE_RENDERERS, `${tag}/${entrypoint}`)
    : undefined
}
