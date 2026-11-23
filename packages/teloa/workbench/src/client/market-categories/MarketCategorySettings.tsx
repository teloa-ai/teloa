import { useEffect, useRef, useState } from 'react'
import {
  defaultMarketCategoryConfiguration,
  type MarketCategoryDefinition,
  type MarketTaxonomyDimension,
  type MarketCategoryChange,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useCategoryWriter, useMarketCategories } from './settings-api.ts'
import { categoryLabel } from './classification.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import css from './MarketCategorySettings.module.css'
import { useRouteQuery } from '../route-query.ts'
import { directoryQuery, marketLink } from './catalog-view.ts'

export const marketCategorySettingsTitle = (locale: string) =>
  locale.startsWith('zh') ? '市场分类' : 'Market categories'
type Editor = {
  category: MarketCategoryDefinition
  existing: boolean
  revision: number
  dimension: MarketTaxonomyDimension
}
export function MarketCategorySettings({ owner }: { owner: DirectoryOwner }) {
  const { locale } = useI18n(),
    c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const back = marketLink(
    directoryQuery(new URLSearchParams(useRouteQuery('settings').get('directory') ?? '')),
  )
  const state = useMarketCategories(owner),
    api = useCategoryWriter(owner, state),
    configuration = state.data ?? defaultMarketCategoryConfiguration()
  const [dimension, setDimension] = useState<MarketTaxonomyDimension>('functions'),
    [selected, setSelected] = useState<string[]>([]),
    [editor, setEditor] = useState<Editor>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [message, setMessage] = useState('')
  const editorKey = useRef<HTMLInputElement>(null),
    editorName = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (editor) (editor.existing ? editorName : editorKey).current?.focus()
  }, [!!editor, editor?.existing])
  useEffect(() => {
    try {
      const request = api.pending()
      const change = request?.changes.length === 1 && request.changes[0]
      if (request && change && change.kind === 'save') {
        setDimension(change.dimension)
        setEditor({
          dimension: change.dimension,
          existing: true,
          revision: request.expectedRevision,
          category: change.category,
        })
      }
    } catch (cause) {
      setError(cause)
    }
  }, [api])
  const rows = configuration[dimension]
  const [selectedRevision, setSelectedRevision] = useState<number>()
  const changed = editor && editor.revision !== configuration.revision
  const saved =
    editor && configuration[editor.dimension].find((row) => row.key === editor.category.key)
  const messageFor = (v: unknown) => {
    const text = v instanceof Error ? v.message : String(v)
    if (text === 'market_categories_changed')
      return c(
        '分类已在其他页面修改，请核对已保存的内容。',
        'Categories changed elsewhere. Review the saved values.',
      )
    if (text === 'invalid_market_categories')
      return c(
        '请检查分类标识、名称、排序和保留的“其它”分类。',
        'Check the key, name, order and the reserved Other category.',
      )
    return c('分类请求未完成。', 'The category request did not complete.') + ' ' + text
  }
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    setMessage('')
    try {
      await operation()
      setSelected([])
      setEditor(undefined)
      setMessage(c('分类已保存。', 'Categories saved.'))
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }
  const save = (changes: MarketCategoryChange[], revision = configuration.revision) =>
    run(() => api.configure(changes, revision))
  const batch = (kind: 'enable' | 'disable' | 'remove') => {
    const changes: MarketCategoryChange[] = rows
      .filter((row) => selected.includes(row.key) && row.key !== 'other')
      .map((row) =>
        kind === 'remove'
          ? { dimension, kind: 'remove', key: row.key }
          : { dimension, kind: 'save', category: { ...row, enabled: kind === 'enable' } },
      )
    if (changes.length) void save(changes, selectedRevision ?? configuration.revision)
  }
  const change = (patch: Partial<MarketCategoryDefinition>) =>
    setEditor((value) => (value ? { ...value, category: { ...value.category, ...patch } } : value))
  let pending = false
  try {
    pending = !!api.pending()
  } catch {
    pending = true
  }
  return (
    <section className={css.page} aria-label={marketCategorySettingsTitle(locale)}>
      <h2>{marketCategorySettingsTitle(locale)}</h2>
      <p>
        {c(
          '管理资源的用途和行业分类。未配置或停用的分类显示为“其它”；补充相同标识后，已有资源会自动归类。',
          'Manage purpose and industry categories. Missing or disabled categories appear under Other; adding the same key reclassifies existing resources.',
        )}
      </p>
      <div className={css.actions} role="group" aria-label={c('分类维度', 'Category dimension')}>
        {(['functions', 'industries'] as const).map((axis) => (
          <button
            type="button"
            key={axis}
            aria-pressed={dimension === axis}
            disabled={busy || !!editor}
            onClick={() => {
              setDimension(axis)
              setSelected([])
            }}
          >
            {axis === 'functions' ? c('用途分类', 'Purposes') : c('行业分类', 'Industries')}
          </button>
        ))}
        <button type="button" disabled={busy} onClick={state.refresh}>
          {c('刷新', 'Refresh')}
        </button>
      </div>
      {!!(error || state.error) && <p role="alert">{messageFor(error ?? state.error)}</p>}
      {message && <p role="status">{message}</p>}
      {pending && (
        <div role="status">
          <p>
            {c(
              '上次保存结果尚未核对，请重试原请求。',
              'The previous save needs verification. Retry the original request.',
            )}
          </p>
          <button type="button" disabled={busy} onClick={() => void run(() => api.retry())}>
            {c('重试保存', 'Retry save')}
          </button>
        </div>
      )}
      {!state.data ? (
        <p role="status">
          {!state.error
            ? c('正在读取分类…', 'Loading categories…')
            : c('分类暂不可用，请刷新重试。', 'Categories unavailable. Refresh to retry.')}
        </p>
      ) : (
        <>
          <div className={css.actions}>
            <button
              type="button"
              disabled={busy || pending || !!editor}
              onClick={() =>
                setEditor({
                  dimension,
                  existing: false,
                  revision: configuration.revision,
                  category: {
                    key: '',
                    label: '',
                    labels: {},
                    description: '',
                    order: Math.max(0, ...rows.map((row) => row.order)) + 1,
                    enabled: true,
                  },
                })
              }
            >
              {c('新增分类', 'Add category')}
            </button>
            {(['enable', 'disable', 'remove'] as const).map((kind) => (
              <button
                type="button"
                key={kind}
                disabled={
                  busy ||
                  pending ||
                  !selected.length ||
                  selectedRevision !== configuration.revision ||
                  !!editor
                }
                onClick={() => batch(kind)}
              >
                {kind === 'enable'
                  ? c('启用所选', 'Enable selected')
                  : kind === 'disable'
                    ? c('停用所选', 'Disable selected')
                    : c('删除所选', 'Delete selected')}
              </button>
            ))}
            <span>
              {c('修订', 'Revision')} {configuration.revision}
            </span>
          </div>
          {!editor && (
            <ul className={css.list}>
              {rows.map((row) => (
                <li key={row.key}>
                  <label className={css.check}>
                    <input
                      type="checkbox"
                      aria-label={c('选择 ', 'Select ') + row.label}
                      disabled={row.key === 'other' || busy || pending || !!editor}
                      checked={selected.includes(row.key)}
                      onChange={(event) => {
                        if (!selected.length) setSelectedRevision(configuration.revision)
                        setSelected((keys) =>
                          event.target.checked
                            ? [...keys, row.key]
                            : keys.filter((key) => key !== row.key),
                        )
                      }}
                    />
                    <span>
                      <strong>{categoryLabel(dimension, row, locale)}</strong>
                      <small>
                        {row.key} · {row.enabled ? c('已启用', 'Enabled') : c('已停用', 'Disabled')}
                      </small>
                      {row.description && <small>{row.description}</small>}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={busy || pending || !!editor}
                    onClick={() =>
                      setEditor({
                        dimension,
                        existing: true,
                        revision: configuration.revision,
                        category: structuredClone(row),
                      })
                    }
                  >
                    {c('编辑', 'Edit')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {!editor && selected.length > 0 && selectedRevision !== configuration.revision && (
        <p role="status">
          {c(
            '所选分类已刷新。请核对当前列表再继续。',
            'Review the updated list before applying a batch change.',
          )}{' '}
          <button type="button" onClick={() => setSelectedRevision(configuration.revision)}>
            {c('使用当前修订', 'Use current revision')}
          </button>
        </p>
      )}
      {editor && (
        <form
          className={css.form}
          onSubmit={(event) => {
            event.preventDefault()
            if (!changed && !pending)
              void save(
                [{ dimension: editor.dimension, kind: 'save', category: editor.category }],
                editor.revision,
              )
          }}
        >
          <h3>
            {editor.existing ? c('编辑分类', 'Edit category') : c('新增分类', 'Add category')}
          </h3>
          <label>
            {c('稳定标识', 'Stable key')}
            <input
              ref={editorKey}
              required
              value={editor.category.key}
              disabled={editor.existing || busy || pending}
              maxLength={96}
              placeholder={dimension === 'functions' ? 'incident-review' : 'technology/review'}
              onChange={(event) => change({ key: event.target.value })}
            />
          </label>
          <label>
            {c('显示名称', 'Display name')}
            <input
              ref={editorName}
              required
              value={editor.category.label}
              disabled={busy || pending}
              maxLength={120}
              onChange={(event) => change({ label: event.target.value })}
            />
          </label>
          <label>
            {c('说明', 'Description')}
            <textarea
              value={editor.category.description}
              disabled={busy || pending}
              maxLength={1000}
              onChange={(event) => change({ description: event.target.value })}
            />
          </label>
          <label>
            {c('排序（数值小的在前）', 'Order (lowest first)')}
            <input
              required
              type="number"
              min={0}
              max={100000}
              value={editor.category.order}
              disabled={busy || pending}
              onChange={(event) => change({ order: Number(event.target.value) })}
            />
          </label>
          <label className={css.check}>
            <input
              type="checkbox"
              checked={editor.category.enabled}
              disabled={busy || pending || editor.category.key === 'other'}
              onChange={(event) => change({ enabled: event.target.checked })}
            />
            {c('启用', 'Enabled')}
          </label>
          <details>
            <summary>{c('多语言名称', 'Localized names')}</summary>
            {['en', 'zh-CN', 'zh-Hant', 'ja', 'ko', 'vi', 'es', 'fr', 'de', 'pt'].map(
              (language) => (
                <label key={language}>
                  {language}
                  <input
                    value={editor.category.labels[language] ?? ''}
                    maxLength={120}
                    disabled={busy || pending}
                    onChange={(event) => {
                      const labels = { ...editor.category.labels }
                      if (event.target.value) labels[language] = event.target.value
                      else delete labels[language]
                      change({ labels })
                    }}
                  />
                </label>
              ),
            )}
          </details>
          {(changed || !!error) && state.data && (
            <div role="status">
              <p>
                {c(
                  '下面是平台已保存的内容，你输入的草稿仍在上方。',
                  'Your draft is above and the current saved values are below.',
                )}
              </p>
              {saved ? (
                <dl>
                  {[
                    [c('显示名称', 'Display name'), saved.label],
                    [c('说明', 'Description'), saved.description],
                    [c('排序', 'Order'), String(saved.order)],
                    [
                      c('状态', 'Status'),
                      saved.enabled ? c('已启用', 'Enabled') : c('已停用', 'Disabled'),
                    ],
                    [
                      c('多语言名称', 'Localized names'),
                      Object.entries(saved.labels)
                        .map(([key, value]) => key + ' · ' + value)
                        .join(' / '),
                    ],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>
                  {c('当前修订没有这个标识。', 'This key is absent from the current revision.')}
                </p>
              )}
              {changed && (
                <button
                  type="button"
                  disabled={busy || pending}
                  onClick={() => setEditor({ ...editor, revision: configuration.revision })}
                >
                  {c('使用当前修订继续编辑', 'Continue editing against this revision')}
                </button>
              )}
            </div>
          )}
          <div className={css.actions}>
            <button type="submit" disabled={busy || pending || !!changed}>
              {busy ? c('正在保存…', 'Saving…') : c('保存', 'Save')}
            </button>
            <button type="button" disabled={busy} onClick={() => setEditor(undefined)}>
              {c('取消', 'Cancel')}
            </button>
          </div>
        </form>
      )}
      <a href={back}>{c('返回市场目录', 'Back to market directory')}</a>
    </section>
  )
}
