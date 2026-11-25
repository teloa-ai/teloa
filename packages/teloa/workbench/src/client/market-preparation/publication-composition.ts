import type { MarketPackageContents } from '@teloa/protocol'
import type { MessageKey } from '../i18n/messages.ts'
import type { TeloaTranslate } from '../i18n/index.ts'
type Kind = MarketPackageContents['resources'][number]['kind']

// Original market presentation groups. They describe published names and counts only.
export type CompositionRowId =
  'staff' | 'skill' | 'knowledge' | 'source' | 'board' | 'method' | 'extension'
export type CompositionRow = {
  id: CompositionRowId
  kinds: readonly Kind[]
  label: MessageKey
  question: MessageKey
  unit: MessageKey
}

/** 顺序就是搭一个业务的过程：先有人 → 靠什么本事和依据 → 接上外部世界 → 东西被管起来看起来 → 对它开工 → 额外装的能力。 */
export const COMPOSITION_ROWS: readonly CompositionRow[] = [
  {
    id: 'staff',
    kinds: ['role'],
    label: 'composition.row.staff',
    question: 'composition.question.staff',
    unit: 'composition.unit.staff',
  },
  {
    id: 'skill',
    kinds: ['skill'],
    label: 'composition.row.skill',
    question: 'composition.question.skill',
    unit: 'composition.unit.skill',
  },
  {
    id: 'knowledge',
    kinds: ['knowledge'],
    label: 'composition.row.knowledge',
    question: 'composition.question.knowledge',
    unit: 'composition.unit.knowledge',
  },
  {
    id: 'source',
    kinds: ['application', 'mcp', 'data-source', 'execution-tool'],
    label: 'composition.row.source',
    question: 'composition.question.source',
    unit: 'composition.unit.source',
  },
  {
    id: 'board',
    kinds: ['object-type', 'business-view', 'business-configuration'],
    label: 'composition.row.board',
    question: 'composition.question.board',
    unit: 'composition.unit.board',
  },
  {
    id: 'method',
    kinds: ['work-template', 'plan', 'business-action'],
    label: 'composition.row.method',
    question: 'composition.question.method',
    unit: 'composition.unit.method',
  },
  {
    id: 'extension',
    kinds: ['plugin'],
    label: 'composition.row.extension',
    question: 'composition.question.extension',
    unit: 'composition.unit.extension',
  },
]

export type CompositionCount = {
  id: CompositionRowId
  count: number
  detail?: {
    configurations?: number
    objectTypes?: number
    views?: number
    automations?: number
    actions?: number
  }
}

const rowById = (id: CompositionRowId): CompositionRow =>
  COMPOSITION_ROWS.find((row) => row.id === id)!

/** 数量为 1 时的单数句式（英文；中文两式同文，其余语言沿用原词条）。看板行两个数各自判断单复数。 */
const UNIT_ONE_KEYS: Readonly<Record<Exclude<CompositionRowId, 'board'>, MessageKey>> = {
  staff: 'composition.unit.staff.one',
  skill: 'composition.unit.skill.one',
  knowledge: 'composition.unit.knowledge.one',
  source: 'composition.unit.source.one',
  method: 'composition.unit.method.one',
  extension: 'composition.unit.extension.one',
}
const BOARD_UNIT_KEYS: readonly (readonly [MessageKey, MessageKey])[] = [
  ['composition.unit.board', 'composition.unit.board.oneView'],
  ['composition.unit.board.oneType', 'composition.unit.board.one'],
]

/** 一行的计数文字（市场卡摘要、方案产品页与本机方案页共用）：业务看板配置按份数说，其余按该行单位，数量为 1 用单数句式。 */
export function compositionCountText(
  row: CompositionCount,
  t: TeloaTranslate,
  number: (n: number) => string,
): string {
  const configurations = row.detail?.configurations,
    views = row.detail?.views ?? 0
  if (configurations)
    return t(configurations === 1 ? 'market.dashboard.count.one' : 'market.dashboard.count', {
      count: number(configurations),
    })
  const key =
    row.id === 'board'
      ? BOARD_UNIT_KEYS[row.count === 1 ? 1 : 0]![views === 1 ? 1 : 0]
      : row.count === 1
        ? UNIT_ONE_KEYS[row.id]
        : rowById(row.id).unit
  return t(key, { count: number(row.count), views: number(views) })
}

/** 七行计数的唯一算法：整行一个资源都没有就不返回，界面据此不渲染空行、也不显示「0 位同事」。 */
function countRows(countOf: (kind: Kind) => number): CompositionCount[] {
  const rows: CompositionCount[] = []
  for (const row of COMPOSITION_ROWS) {
    const total = row.kinds.reduce((sum, kind) => sum + countOf(kind), 0)
    if (!total) continue
    if (row.id === 'board')
      rows.push({
        id: row.id,
        count: countOf('object-type'),
        detail: {
          objectTypes: countOf('object-type'),
          views: countOf('business-view'),
          ...(countOf('business-configuration')
            ? { configurations: countOf('business-configuration') }
            : {}),
        },
      })
    else if (row.id === 'method')
      rows.push({
        id: row.id,
        count: countOf('work-template'),
        detail: { automations: countOf('plan'), actions: countOf('business-action') },
      })
    else rows.push({ id: row.id, count: total })
  }
  return rows
}

/**
 * 市场包按七行说清「添加后你会得到」。清单里的 `role` 都是要新建的同事，本人的默认分身不在包里，
 * 因此包计数天然不含分身。
 */
export function composeFromManifest(manifest: MarketPackageContents): CompositionCount[] {
  return countRows((kind) => manifest.resources.filter((resource) => resource.kind === kind).length)
}

export function compositionMethodNote(
  detail: CompositionCount['detail'],
  t: TeloaTranslate,
  number: (n: number) => string,
): string {
  const automations = detail?.automations ?? 0,
    actions = detail?.actions ?? 0
  if (automations && actions)
    return t('composition.note.method', {
      automations: number(automations),
      actions: number(actions),
    })
  if (automations) return t('composition.note.automations', { automations: number(automations) })
  if (actions) return t('composition.note.actions', { actions: number(actions) })
  return ''
}
