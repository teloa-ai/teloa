import { useState } from 'react'
import { credentialMaterial, type CredentialMaterial, type MaterialKind } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from '../AutoDreamSettingsPage.module.css'
const row = css.row + ' ' + css.rowControl

export function readMaterial(kind: MaterialKind, form: FormData): CredentialMaterial | undefined {
  const get = (name: string) => String(form.get(name) ?? '')
  let value: unknown = get('secret')
  if (kind === 'aws')
    value = {
      kind,
      accessKeyId: get('accessKeyId'),
      secretAccessKey: get('secretAccessKey'),
      ...(get('sessionToken') && { sessionToken: get('sessionToken') }),
    }
  if (kind === 'headers') {
    const names = form.getAll('field').map(String),
      values = form.getAll('fieldValue').map(String)
    if (new Set(names).size !== names.length) return
    value = { kind, fields: Object.fromEntries(names.map((name, i) => [name, values[i]])) }
  }
  return credentialMaterial.safeParse(value).data
}

export function CredentialMaterialFields({
  kind,
  fields,
}: {
  kind: MaterialKind
  fields?: string[] | undefined
}) {
  const { t } = useI18n()
  const [rows, setRows] = useState(() =>
    (fields?.length ? fields : ['']).map((name, id) => ({ name, id })),
  )
  if (kind === 'key')
    return (
      <label className={row}>
        {t('credentialStore.form.value')}{' '}
        <input required name="secret" type="password" autoComplete="new-password" />
      </label>
    )
  if (kind === 'aws')
    return (
      <>
        {(['accessKeyId', 'secretAccessKey', 'sessionToken'] as const).map((name, i) => (
          <label key={name} className={row}>
            {['Access Key ID', 'Secret Access Key', t('modelProvider.sts')][i]}
            <input
              required={name !== 'sessionToken'}
              type="password"
              name={name}
              autoComplete="new-password"
            />
          </label>
        ))}
      </>
    )
  return (
    <>
      {rows.map(({ name, id }) => (
        <div key={id} className={row}>
          <label>
            {t('modelProvider.field')}{' '}
            <input
              name="field"
              required
              defaultValue={name}
              readOnly={!!fields}
              maxLength={64}
              pattern={'[A-Za-z][A-Za-z0-9_\\-]{0,63}'}
            />
          </label>
          <label>
            {t('credentialStore.form.value')}{' '}
            <input name="fieldValue" required type="password" autoComplete="new-password" />
          </label>
          {!fields && rows.length > 1 && (
            <button type="button" onClick={() => setRows(rows.filter((r) => r.id !== id))}>
              {t('modelProvider.remove')}
            </button>
          )}
        </div>
      ))}
      {!fields && rows.length < 16 && (
        <div className={row}>
          <button
            type="button"
            onClick={() => setRows([...rows, { id: rows.at(-1)!.id + 1, name: '' }])}
          >
            {t('modelProvider.add')}
          </button>
        </div>
      )}
    </>
  )
}
