import { isTimelineRecord } from './timeline-input'

const defaultLine = { color: '#c5c5c5', width: 0.5 }

function line(input: unknown) {
  const value = isTimelineRecord(input) ? input : {}
  return {
    color: typeof value.color === 'string' ? value.color : defaultLine.color,
    width: typeof value.width === 'number' && Number.isFinite(value.width) ? value.width : defaultLine.width,
  }
}

// Timeline replaces grid as a whole. Keep its complete shape for partial
// overrides and for resetting grid without remounting the current viewport.
export function resolveTimelineGrid(input: unknown) {
  const grid = isTimelineRecord(input) ? input : {}
  const horizontal = isTimelineRecord(grid.horizontal) ? grid.horizontal : {}
  const vertical = isTimelineRecord(grid.vertical) ? grid.vertical : {}
  const type = grid.type === 'striped' ? 'striped' as const : 'plain' as const
  return {
    type,
    horizontal: {
      ...line(horizontal),
      accent: typeof horizontal.accent === 'string' ? horizontal.accent : 'rgba(63, 63, 71, 0.04)',
    },
    vertical: {
      major: line(vertical.major),
      minor: line(vertical.minor),
      accent: typeof vertical.accent === 'string' ? vertical.accent : 'rgba(0, 92, 241, 0.04)',
    },
  }
}
