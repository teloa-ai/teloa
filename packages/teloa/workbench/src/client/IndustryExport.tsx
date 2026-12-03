import { materialChoiceLabel } from './library/material-choice-label.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { downloadReviewedPackage, exportErrorText } from './download-reviewed-package.ts'
import { versionKey, type ExportMaterialOption, type TeamExportPreview } from '@teloa/protocol'
import { teamRequest } from './teams-client.ts'
import { RequestStatus, useBusinessRead } from './business/read.tsx'
import { OfficialSubmission } from './market-preparation/OfficialSubmission.tsx'
import { IndustryResourceBrowser } from './IndustryResourceBrowser.tsx'
import { PackageRulePreview } from './work/handoffs/RuleDetails.tsx'
import { PackagePresentations } from './presentation/Summary.tsx'
import { useI18n } from './i18n/provider.tsx'
import { ApplicationProgramNotice } from './applications/ApplicationProgramNotice.tsx'
import css from './MarketPage.module.css'

export function IndustryExport({ teamId }: { teamId: string }) {
  const { t } = useI18n()
  const alive = useRef(true),
    running = useRef(false),
    controller = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      controller.current?.abort()
    }
  }, [])
  const [title, setTitle] = useState(''),
    [description, setDescription] = useState(''),
    [version, setVersion] = useState('1.0.0')
  const [selected, setSelected] = useState<Record<string, ExportMaterialOption>>({}),
    [pages, setPages] = useState<(string | null)[]>([null])
  const [preview, setPreview] = useState<TeamExportPreview | null>(null),
    [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const base = '/api/teams/' + encodeURIComponent(teamId) + '/exports',
    after = pages.at(-1)
  const options = useBusinessRead<{ items: ExportMaterialOption[]; next: string | null }>(
    base + '/options' + (after ? '?after=' + encodeURIComponent(after) : ''),
    refresh,
  )
  function edit() {
    setPreview(null)
    setNotice('')
    setError('')
  }
  function select(item: ExportMaterialOption, checked: boolean) {
    edit()
    setSelected((current) => {
      const next = { ...current }
      if (checked) next[item.documentId] = item
      else delete next[item.documentId]
      return next
    })
  }
  async function run(download: boolean) {
    if (running.current || (download && !preview)) return
    running.current = true
    setBusy(true)
    setError('')
    setNotice('')
    const cancel = new AbortController()
    controller.current = cancel
    const input = {
      title: title.trim(),
      description: description.trim() || title.trim(),
      version,
      materials: Object.values(selected).map(({ documentId, version }) => ({
        documentId,
        version,
      })),
    }
    try {
      if (!download) {
        const result = await teamRequest<TeamExportPreview>(
          base + '/preview',
          'POST',
          input,
          cancel.signal,
        )
        if (alive.current) setPreview(result)
      } else if (preview) {
        await downloadReviewedPackage(base + '/download', input, preview, cancel.signal)
        if (!alive.current) return
        setNotice(t('export.fileReady'))
      }
    } catch (cause) {
      if (alive.current) {
        setPreview(null)
        setRefresh((n) => n + 1)
        setError(exportErrorText(cause as Error, t))
      }
    } finally {
      if (alive.current) {
        running.current = false
        setBusy(false)
      }
    }
  }
  return (
    <section className={css.sheet} aria-label={t('market.industry.export.aria')}>
      <h3>{t('market.industry.export.title')}</h3>
      <p>{t('export.contents')}</p>
      <fieldset disabled={busy}>
        <label>
          {t('export.title')}
          <input
            maxLength={240}
            value={title}
            onChange={(e) => {
              edit()
              setTitle(e.target.value)
            }}
          />
        </label>
        <label>
          {t('export.description')}
          <textarea
            maxLength={32000}
            value={description}
            onChange={(e) => {
              edit()
              setDescription(e.target.value)
            }}
          />
        </label>
        <label>
          {t('export.version')}
          <input
            maxLength={64}
            value={version}
            onChange={(e) => {
              edit()
              setVersion(e.target.value)
            }}
          />
        </label>
        {options.data ? (
          <fieldset>
            <legend>{t('export.localMaterials')}</legend>
            {options.data.items.map((item) => (
              <label key={item.documentId + ':' + item.version}>
                <input
                  type="checkbox"
                  checked={selected[item.documentId]?.version === item.version}
                  onChange={(e) => select(item, e.target.checked)}
                />
                {materialChoiceLabel(item, options.data!.items)}
              </label>
            ))}
            {!options.data.items.length && <p>{t('export.none')}</p>}
            {pages.length > 1 && (
              <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
                {t('library.back')}
              </button>
            )}
            {options.data.next && (
              <button type="button" onClick={() => setPages((p) => [...p, options.data!.next])}>
                {t('plan.directory.more')}
              </button>
            )}
          </fieldset>
        ) : (
          <RequestStatus error={options.error} />
        )}
        {Object.keys(selected).length > 0 && (
          <ul>
            {Object.values(selected).map((item) => (
              <li key={item.documentId}>
                {materialChoiceLabel(item, Object.values(selected))}{' '}
                <button type="button" onClick={() => select(item, false)}>
                  {t('export.remove', { title: item.title, version: item.version })}
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          disabled={!title.trim() || !version.trim()}
          onClick={() => void run(false)}
        >
          {t('export.preview')}
        </button>
      </fieldset>
      {preview && (
        <>
          <p>
            {preview.title} · {preview.version} · {preview.bytes} B · SHA-256 {preview.digest}
          </p>
          <PackageRulePreview rules={preview.handoffs} />
          <PackagePresentations items={preview.presentations} resources={preview.resources} />
          <OfficialSubmission />
          <IndustryResourceBrowser
            resources={preview.resources.map((r) => ({ ...r, id: versionKey(r) }))}
            render={(r) => (
              <>
                <p>{r.description}</p>
                {r.kind === 'application' && r.definition.program && (
                  <ApplicationProgramNotice
                    program={r.definition.program}
                    tools={r.definition.tools}
                  />
                )}
                {r.kind === 'skill' && r.definition.directory && (
                  <p>{t('market.skill.exportReference')}</p>
                )}
                <p>
                  {versionKey(r)} · SHA-256 {r.digest}
                </p>
                <details>
                  <summary>{t('teamConfiguration.connectors.workflowDiff')}</summary>
                  <pre>
                    {r.kind === 'material'
                      ? r.definition.body
                      : JSON.stringify(r.definition, null, 2)}
                  </pre>
                  {r.dependencies.map((d) => (
                    <p key={d.name}>
                      {d.name} · {versionKey(d.resource)} ·{' '}
                      {t(
                        d.required
                          ? 'market.skillSecrets.required'
                          : 'market.skillSecrets.optional',
                      )}
                    </p>
                  ))}
                </details>
              </>
            )}
          />
          <button type="button" disabled={busy} onClick={() => void run(true)}>
            <Download size={16} />
            {busy ? t('market.industry.export.generating') : t('export.download')}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
