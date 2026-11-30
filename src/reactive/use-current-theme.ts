import { Endge } from '@endge/core'
import { onScopeDispose, ref } from 'vue'

// Текущая пользовательская тема из EndgeContext_Module.
// Каталог и default theme принадлежат активному workspace.
export function useCurrentTheme() {
  const context = Endge.context
  const readTheme = () => Endge.state === 'idle' ? null : context.serialize().theme
  const current = ref(readTheme())

  const off = context.subscribe(() => {
    const theme = readTheme()
    if (theme !== null) {
      current.value = theme
    }
  })
  onScopeDispose(off)

  return {
    current,
    setCurrent: (theme: string | null) => Endge.commands.execute({ type: 'context:set-theme', payload: { theme } }),
  }
}
