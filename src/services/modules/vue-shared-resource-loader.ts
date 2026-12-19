import type { ModuleArtifactLoader, ModuleManifest, TimelinePresetDefinition } from '@endge/core'
import type { VueModuleExports, VueModuleHost } from './vue-module'
import { Endge, readTimelinePresetDefinitions } from '@endge/core'
import { createVueModuleArtifact } from './vue-module'

export interface VueSharedResourceLoaderOptions {
  // Backend base URL for live workspaces; asset addresses from /domain are relative to it.
  backendURL?: string
  // Workspace whose subscription authorizes subscriber asset reads.
  workspace?: () => string | null
  host: () => Promise<VueModuleHost>
  resolveAccessToken?: () => Promise<string | null>
  // Loader for legacy `module(identity, version)` references.
  fallback?: ModuleArtifactLoader
}

/**
 * Loads exported resources of connected shared modules through the Endge Host
 * API. A declarative TimelineChart preset needs no code. A code resource loads
 * only its own artifact, from the bundle when embedded or from the Backend in a
 * live workspace. Nothing is loaded merely because a module is connected.
 */
export function createVueSharedResourceLoader(options: VueSharedResourceLoaderOptions): ModuleArtifactLoader {
  return async (reference, signal) => {
    if (!reference.resource) {
      if (!options.fallback) {
        throw new Error(`Module "${reference.identity}@${reference.version}" has no loader.`)
      }
      return options.fallback(reference, signal)
    }
    const qualified = `${reference.identity}:${reference.resource}`
    const found = Endge.domain.sharedModules.resource(qualified)
    if (!found) {
      throw new Error(`Shared module resource "${qualified}" is unavailable.`)
    }
    const { resource } = found
    if (resource.definition && !resource.artifact) {
      const definitions = declarativeDefinitions(reference.identity, resource.definition)
      return createVueModuleArtifact(undefined, undefined, undefined, undefined, definitions)
    }
    const artifact = resource.artifact
    if (!artifact) {
      throw new Error(`Shared module resource "${qualified}" has no implementation.`)
    }
    const [host, js, css] = await Promise.all([
      options.host(),
      artifact.code?.js ?? fetchAsset(options, artifact.js, signal),
      artifact.hasCss ? artifact.code?.css ?? (artifact.css ? fetchAsset(options, artifact.css, signal) : undefined) : undefined,
    ])
    signal.throwIfAborted()
    const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }))
    try {
      const imported = await import(/* @vite-ignore */ url) as VueModuleExports
      signal.throwIfAborted()
      return createVueModuleArtifact(imported, host, css)
    }
    finally {
      URL.revokeObjectURL(url)
    }
  }
}

function declarativeDefinitions(module: string, definition: Record<string, unknown>): TimelinePresetDefinition[] {
  const name = String(definition.name ?? '')
  const manifest = {
    identity: module,
    version: '0.0.0',
    formatVersion: 2,
    hostApi: 1,
    contributes: { timelinePresets: [{ name }] },
  } as ModuleManifest
  return readTimelinePresetDefinitions([definition], manifest)
}

async function fetchAsset(options: VueSharedResourceLoaderOptions, path: string, signal: AbortSignal): Promise<string> {
  if (!options.backendURL) {
    throw new Error('A live shared module resource requires the Backend URL.')
  }
  const backend = new URL(options.backendURL, globalThis.location?.href)
  // Published addresses are absolute Backend paths including its HTTP base path.
  const url = new URL(path, backend.origin)
  if (url.origin !== backend.origin) {
    throw new Error('Shared module assets must use the configured Backend origin.')
  }
  const token = await options.resolveAccessToken?.()
  const workspace = options.workspace?.()
  const headers: Record<string, string> = {}
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  if (workspace) {
    headers['X-Endge-Workspace'] = workspace
  }
  const response = await fetch(url, {
    signal,
    credentials: token ? 'omit' : 'include',
    headers,
    redirect: 'error',
  })
  if (!response.ok) {
    throw new Error(`Shared module asset request failed (HTTP ${response.status}).`)
  }
  return response.text()
}
