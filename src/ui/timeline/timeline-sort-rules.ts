import type { TimelineFilterRule, TimelineFilterSettings, TimelineSortKey, TimelineSortSettings } from '@endge/core'
import type { TimelineChartMountConfig, TimelineGroupColumnInput, TimelineGroupInput, TimelineGroupSortVariant, TimelineTaskInput } from '@nova-lab/timeline'
import type { SFCVueRenderContext } from '@/services/render/sfc/sfc-vue-render.type'
import { compileComponentSFCExpression } from '@endge/core'
import { evaluateSFCValue } from '@/ui/render/sfc/SFCRender_Evaluator'

type Group = TimelineGroupInput
type Task = TimelineTaskInput
type Data = NonNullable<TimelineChartMountConfig['data']>
type Options = NonNullable<TimelineChartMountConfig['options']>
type SortValue = string | number | boolean | null

function evaluateCondition(rule: Extract<TimelineFilterRule, { field: string }>, value: unknown): boolean {
  const expected = rule.value
  switch (rule.operator) {
    case 'eq': return value === expected
    case 'ne': return value !== expected
    case 'gt': return typeof value === 'number' && typeof expected === 'number' && value > expected
    case 'gte': return typeof value === 'number' && typeof expected === 'number' && value >= expected
    case 'lt': return typeof value === 'number' && typeof expected === 'number' && value < expected
    case 'lte': return typeof value === 'number' && typeof expected === 'number' && value <= expected
    case 'contains': return typeof value === 'string' && typeof expected === 'string' && value.includes(expected)
    case 'empty': return value == null || value === ''
    case 'not-empty': return value != null && value !== ''
  }
}

function sortable(value: unknown): SortValue {
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function createTimelineSortRules(
  settings: TimelineSortSettings,
  context: SFCVueRenderContext | undefined,
  data: () => Data,
) {
  const collator = new Intl.Collator(String((context?.context as { locale?: string } | undefined)?.locale ?? 'en'), { numeric: true, sensitivity: 'base' })
  let taskReadsGroup = false
  let groupSource: Data['groups']
  let groups = new Map<string, Group>()
  type Cache = Map<string, Map<(item: never) => unknown, unknown>>
  const groupValues: Cache = new Map()
  const taskValues: Cache = new Map()
  const sampleKeys: Partial<Record<'groups' | 'tasks', Array<(item: Group | Task) => SortValue>>> = {}

  function compile(source: string, kind: 'groups' | 'tasks') {
    const { value, diagnostics } = compileComponentSFCExpression(source, {
      props: Object.keys(context?.props ?? {}),
      locals: [...Object.keys(context?.locals ?? {}), '$group', ...(kind === 'tasks' ? ['$task'] : [])],
    })
    const invalid = diagnostics.find(item => item.severity === 'error')
    if (invalid) {
      throw new TypeError(invalid.message)
    }
    const readsGroup = kind === 'tasks' && value.kind === 'expression' && value.reads.some(read => read.source === 'local' && read.path[0] === '$group')
    taskReadsGroup ||= readsGroup
    function evaluate(item: Group | Task): unknown {
      if (!context) {
        return undefined
      }
      let group: Group | null = item as Group
      if (kind === 'tasks') {
        group = null
        if (readsGroup) {
          const current = data().groups
          if (groupSource !== current) {
            groupSource = current
            groups = new Map(current?.flatMap(item => item ? [[item.id, item]] : []))
          }
          const groupId = (item as Task).groupId
          group = groupId == null ? null : groups.get(groupId) ?? null
        }
      }
      return evaluateSFCValue(value, { ...context, locals: { ...context.locals, $group: group, ...(kind === 'tasks' ? { $task: item } : {}) } })
    }
    return evaluate
  }

  function cached<I extends Group | Task, V>(cache: Cache, read: (item: I) => V) {
    return (item: I): V => {
      let values = cache.get(item.id)
      if (!values) {
        values = new Map()
        cache.set(item.id, values)
      }
      if (!values.has(read)) {
        values.set(read, read(item))
      }
      return values.get(read) as V
    }
  }

  function order<I extends Group | Task>(keys: TimelineSortKey[] | null | undefined, kind: 'groups' | 'tasks') {
    if (!keys?.length) {
      return null
    }
    const cache = kind === 'groups' ? groupValues : taskValues
    const reads = keys.map((key) => {
      const value = compile(key.expression, kind)
      return cached<I, SortValue>(cache, item => sortable(value(item)))
    })
    sampleKeys[kind] = reads as unknown as Array<(item: Group | Task) => SortValue>
    return (a: I, b: I) => {
      for (const [index, key] of keys.entries()) {
        const left = reads[index]!(a)
        const right = reads[index]!(b)
        if (left === null || right === null) {
          if (left === right) {
            continue
          }
          return (left === null ? 1 : -1) * (key.nulls === 'first' ? -1 : 1)
        }
        const result = typeof left === 'number' && typeof right === 'number' ? left - right : collator.compare(String(left), String(right))
        if (result) {
          return key.direction === 'desc' ? -result : result
        }
      }
      return 0
    }
  }

  function filter<I extends Group | Task>(filter: TimelineFilterSettings | null | undefined, kind: 'groups' | 'tasks') {
    if (!filter?.rules.length) {
      return null
    }
    const conditions = filter.rules.map((rule) => {
      const read = compile('expression' in rule ? rule.expression : rule.field, kind)
      if ('expression' in rule) {
        return (item: I) => read(item) === true
      }
      return (item: I) => evaluateCondition(rule, read(item))
    })
    return cached<I, boolean>(kind === 'groups' ? groupValues : taskValues, item => filter.match === 'all'
      ? conditions.every(condition => condition(item))
      : conditions.some(condition => condition(item)))
  }

  const groupOrder = order<Group>(settings.groupOrder, 'groups')
  const taskOrder = order<Task>(settings.taskOrder, 'tasks')
  const groupFilter = filter<Group>(settings.groupFilter, 'groups')
  const taskFilter = filter<Task>(settings.taskFilter, 'tasks')

  const columns = new Map(Object.entries(settings.columns ?? {}).map(([id, config]) => {
    const variants: Array<TimelineGroupSortVariant<Group>> | undefined = config?.variants.map(variant => ({
      ...variant,
      keys: variant.keys.map((key) => {
        const read = compile(key.expression, 'groups')
        return { direction: key.direction, nulls: key.nulls, value: (item: Group) => sortable(read(item)) }
      }),
    }))
    return [id, config ? { ...config, variants } : null] as const
  }))

  return {
    taskReadsGroup,
    options(options: Options, headerNames: ReadonlyArray<string>): Options {
      const groups = options.groups
      const ordinaryColumns = groups?.columns as TimelineGroupColumnInput[] | undefined
      return {
        ...options,
        groups: {
          ...groups,
          ...(settings.groupOrder !== undefined ? { order: groupOrder } : {}),
          ...(settings.groupFilter !== undefined ? { filter: groupFilter } : {}),
          ...(columns.size && ordinaryColumns
            ? {
                columns: ordinaryColumns.map((column) => {
                  if (!columns.has(column.id)) {
                    return column
                  }
                  const config = columns.get(column.id)
                  if (!config) {
                    return { ...column, sortable: false, sortControls: 'button' as const }
                  }
                  const custom = config.controls === 'custom'
                  const sortControls = custom && (!config.renderer || !headerNames.includes(config.renderer))
                    ? 'menu'
                    : config.controls
                  return {
                    ...column,
                    sortControls,
                    sortable: config.variants?.length ? { variants: config.variants } : column.sortable,
                  }
                }),
              }
            : {}),
        },
        tasks: {
          ...options.tasks,
          ...(settings.taskOrder !== undefined ? { order: taskOrder } : {}),
          ...(settings.taskFilter !== undefined ? { filter: taskFilter } : {}),
        },
      }
    },
    rendererFor(column: string): string | undefined {
      const config = columns.get(column)
      return config?.controls === 'custom' ? config.renderer : undefined
    },
    invalidate(updates?: ReadonlyArray<{ collection: string, id: string }>): void {
      if (!updates) {
        groupValues.clear()
        taskValues.clear()
        groupSource = undefined
        groups.clear()
        return
      }
      for (const { collection, id } of updates) {
        if (collection === 'groups') {
          groupValues.delete(id)
        }
        if (collection === 'tasks') {
          taskValues.delete(id)
        }
      }
    },
    inspectSample(collection: 'groups' | 'tasks', id?: string) {
      if (!id) {
        return undefined
      }
      const input = data()[collection]?.find(item => item.id === id)
      if (!input) {
        return undefined
      }
      return {
        keys: sampleKeys[collection]?.map(read => read(input)) ?? [],
        passed: collection === 'groups' ? groupFilter?.(input as Group) ?? true : taskFilter?.(input as Task) ?? true,
      }
    },
    inspect() {
      const source = data()
      const allGroups = source.groups?.filter(Boolean) ?? []
      const allTasks = source.tasks?.filter(Boolean) ?? []
      return {
        groups: { total: allGroups.length, matched: groupFilter ? allGroups.filter(groupFilter).length : allGroups.length },
        tasks: { total: allTasks.length, matched: taskFilter ? allTasks.filter(taskFilter).length : allTasks.length },
      }
    },
  }
}
