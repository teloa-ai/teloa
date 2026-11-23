import { useMemo, useState } from 'react'
import {
  resourceKinds,
  type ResourceRef,
  type TeamPackage,
  type TeamResource,
} from '@teloa/protocol'
import { localeKind } from '../IndustryResourceBrowser.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './BusinessSetupManualEditor.module.css'
type Kind = ResourceRef['kind']
function portableKey(label: string) {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^[^a-z]+|-+$/g, '')
      .slice(0, 75) || 'item-' + crypto.randomUUID().slice(0, 8)
  )
}
function starter(kind: Kind, title: string, source: string): TeamResource {
  const shared = {
    source,
    key: portableKey(title),
    version: '1.0.0',
    title,
    description: title,
    dependencies: [],
  }
  switch (kind) {
    case 'employee-template':
      return { ...shared, kind, definition: { duties: title, scope: title, needsModel: true } }
    case 'skill':
      return { ...shared, kind, definition: { steps: [title] } }
    case 'material':
      return { ...shared, kind, definition: { format: 'markdown', body: title } }
    case 'task-template':
      return {
        ...shared,
        kind,
        definition: { objective: title, steps: [title], deliverables: [title] },
      }
    case 'record-type':
      return {
        ...shared,
        kind,
        definition: { fields: [{ key: 'name', title, type: 'text', required: true }] },
      }
    case 'business-view':
      return {
        ...shared,
        kind,
        definition: { recordType: 'record', filters: [], columns: ['name'], distinctBy: 'record' },
      }
    case 'dashboard':
      return { ...shared, kind, definition: { cards: [{ title, view: 'view', display: 'table' }] } }
    case 'application':
      return {
        ...shared,
        kind,
        definition: {
          transport: 'http',
          authentication: 'none',
          tools: [{ key: 'read', title, action: 'read' }],
        },
      }
    case 'data-source':
      return {
        ...shared,
        kind,
        definition: {
          application: 'app',
          recordType: 'record',
          readTool: 'read',
          history: 'queryable',
          externalId: 'id',
          mapping: { name: 'name' },
        },
      }
    case 'business-action':
      return {
        ...shared,
        kind,
        definition: { application: 'app', tool: 'read', confirmation: 'per-call' },
      }
    case 'plan':
      return {
        ...shared,
        kind,
        definition: {
          trigger: 'record-changed',
          employee: 'employee',
          template: 'template',
          filters: [],
        },
      }
    case 'extension':
      return {
        ...shared,
        kind,
        definition: { runtime: 'dsh', artifact: shared.key, artifactVersion: '1.0.0', digest: '' },
      }
  }
}
function editable(text: string): TeamPackage | null {
  try {
    const p = JSON.parse(text)
    if (
      p?.format !== 'teloa.team/v1' ||
      typeof p.title !== 'string' ||
      typeof p.source !== 'string' ||
      !Array.isArray(p.resources) ||
      !p.resources.every(
        (r: TeamResource | null) =>
          r &&
          resourceKinds.includes(r.kind) &&
          typeof r.title === 'string' &&
          typeof r.key === 'string' &&
          r.definition &&
          typeof r.definition === 'object',
      )
    )
      return null
    return p
  } catch {
    return null
  }
}
export function DefinitionEditor({
  name,
  document,
  update,
}: {
  name: string
  document: string
  update: (text: string) => void
}) {
  const { t } = useI18n(),
    [kind, setKind] = useState<Kind>('employee-template'),
    [title, setTitle] = useState(''),
    [selected, select] = useState(0)
  const pkg = useMemo(() => editable(document), [document]),
    row = pkg?.resources[selected]
  const label = (k: Kind) => t(`market.industry.resource.${localeKind[k]}`)
  function add() {
    if (!title.trim() || (!pkg && document.trim())) return
    const target = pkg ?? {
      format: 'teloa.team/v1' as const,
      source: 'authored',
      key: portableKey(name),
      version: '1.0.0',
      title: name,
      description: name,
      resources: [],
    }
    const resource = starter(kind, title.trim(), target.source)
    select(target.resources.length)
    update(JSON.stringify({ ...target, resources: [...target.resources, resource] }, null, 2))
    setTitle('')
  }
  function change(resource: TeamResource) {
    if (pkg)
      update(
        JSON.stringify(
          { ...pkg, resources: pkg.resources.map((old, i) => (selected === i ? resource : old)) },
          null,
          2,
        ),
      )
  }
  return (
    <div className={css.editor}>
      {(pkg || !document.trim()) && (
        <fieldset>
          <legend>{t('resourceDraft.add')}</legend>
          <label>
            {t('market.industry.browser.categories')}
            <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {resourceKinds.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('business.manual.name')}
            <input value={title} maxLength={240} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button type="button" disabled={!title.trim()} onClick={add}>
            {t('resourceDraft.add')}
          </button>
        </fieldset>
      )}
      {pkg && pkg.resources.length > 0 && (
        <fieldset>
          <legend>{t('resourceDraft.properties')}</legend>
          <label>
            {t('market.industry.browser.allCount', { count: pkg.resources.length })}
            <select value={selected} onChange={(e) => select(Number(e.target.value))}>
              {pkg.resources.map((r, i) => (
                <option key={i} value={i}>
                  {label(r.kind)} · {r.title}
                </option>
              ))}
            </select>
          </label>
          {row && (
            <>
              <label>
                {t('business.manual.name')}
                <input
                  value={row.title}
                  onChange={(e) => change({ ...row, title: e.target.value })}
                />
              </label>
              <label>
                {t('business.manual.description')}
                <textarea
                  value={row.description}
                  onChange={(e) => change({ ...row, description: e.target.value })}
                />
              </label>
              {row.kind === 'employee-template' && (
                <>
                  <label>
                    {t('business.manual.duty')}
                    <textarea
                      value={row.definition.duties}
                      onChange={(e) =>
                        change({
                          ...row,
                          definition: { ...row.definition, duties: e.target.value },
                        })
                      }
                    />
                  </label>
                  <label>
                    {t('project.staffing.scope')}
                    <textarea
                      value={row.definition.scope}
                      onChange={(e) =>
                        change({ ...row, definition: { ...row.definition, scope: e.target.value } })
                      }
                    />
                  </label>
                </>
              )}
              {row.kind === 'material' && (
                <label>
                  {t('resourceDraft.properties')}
                  <textarea
                    value={row.definition.body}
                    onChange={(e) =>
                      change({
                        ...row,
                        definition: { format: row.definition.format, body: e.target.value },
                      })
                    }
                  />
                </label>
              )}
            </>
          )}
        </fieldset>
      )}
      <details open={!pkg && !!document}>
        <summary>{t('resourceDraft.document')}</summary>
        <label>
          {t('resourceDraft.document')}
          <textarea
            rows={16}
            spellCheck={false}
            value={document}
            onChange={(e) => update(e.target.value)}
          />
        </label>
      </details>
    </div>
  )
}
