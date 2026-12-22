import { describe, expect, it, vi } from 'vitest'
import { readTimelineColumns } from '@/ui/timeline/timeline-input'

describe('timeline columns', () => {
  it('only translates explicit keys and preserves the original fallback', () => {
    const translate = vi.fn((key: string) => key === 'shift' ? 'Смена' : undefined)
    const input = [
      { id: 'a', titleKey: 'shift', field: 'a', title: 'Shift' },
      { id: 'b', titleKey: 'missing', field: 'b', title: 'Name' },
      { id: 'c', field: 'c', title: 'shift' },
    ]
    expect(readTimelineColumns(input, { host: null, translate }).map(c => c.title)).toEqual(['Смена', 'Name', 'shift'])
    expect(translate).toHaveBeenCalledTimes(2)
    expect(readTimelineColumns(input).map(c => c.title)).toEqual(['Shift', 'Name', 'shift'])
  })
})
