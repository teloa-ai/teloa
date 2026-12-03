import { environmentLabel, readableMachineName } from './environment-label.ts'
import { useEffect, useState } from 'react'
import {
  personalNodeOffer,
  personalNodeOfferLimit,
  type PersonalNodeOffer,
  type PersonalNodeReview,
  type PersonalNodePairing,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import css from './WorkspaceSettings.module.css'

const cli = 'node packages/teloa/node/lib/cli.js'

// The command runs in the paired Mac or Linux shell. Preserve literal names and paths.
function shellArgument(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

function controlAddress(input: string) {
  try {
    const url = new URL(input)
    if (
      !['ws:', 'wss:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/iu.test(url.hostname) ||
      url.pathname !== '/node/control'
    )
      return null
    return url
  } catch {
    return null
  }
}

export function PersonalPairing({ close, onPaired }: { close: () => void; onPaired: () => void }) {
  const { t } = useI18n()
  const [sameHost, setSameHost] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [checked, setChecked] = useState<{
    offer: PersonalNodeOffer
    review: PersonalNodeReview
  } | null>(null)
  const [receipt, setReceipt] = useState<PersonalNodePairing | null>(null)
  const [download, setDownload] = useState('')
  const [address, setAddress] = useState(
    () => location.origin.replace(/^http/u, 'ws') + '/node/control',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!receipt) return
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(receipt) + '\n'], { type: 'application/json' }),
    )
    setDownload(url)
    return () => URL.revokeObjectURL(url)
  }, [receipt])

  async function preview() {
    if (!file) return
    setError('')
    setChecked(null)
    setBusy(true)
    try {
      if (!file.size || file.size > personalNodeOfferLimit) throw Error('invalid_node_identity')
      // Reject unrelated JSON (including a private journal export) before sending any of it.
      const parsed = personalNodeOffer.safeParse(JSON.parse(await file.text()))
      if (!parsed.success) throw Error('invalid_node_identity')
      if (sameHost && !parsed.data.profile.platformHost) {
        setError(t('nodePair.hostFileRequired'))
        return
      }
      const review = await teamRequest<PersonalNodeReview>(
        '/api/nodes/pairing/preview',
        'POST',
        parsed.data,
      )
      setChecked({ offer: parsed.data, review })
    } catch (cause) {
      setError(
        cause instanceof SyntaxError || (cause as Error).message === 'invalid_node_identity'
          ? t('nodePair.invalid')
          : (cause as Error).message,
      )
    } finally {
      setBusy(false)
    }
  }
  async function confirm() {
    if (!checked) return
    setBusy(true)
    setError('')
    try {
      const pairing = await teamRequest<PersonalNodePairing>('/api/nodes/pairing/confirm', 'POST', {
        offer: checked.offer,
        digest: checked.review.digest,
      })
      setReceipt(pairing)
      onPaired()
    } catch (cause) {
      const message = (cause as Error).message
      setError(message === 'node_pairing_revoked' ? t('place.revoked') : message)
    } finally {
      setBusy(false)
    }
  }
  const review = checked?.review,
    endpoint = controlAddress(address)
  return (
    <ContextDrawer title={t('nodePair.add')} close={close} canClose={!busy} padded>
      <div className={css.page}>
        {!receipt && (
          <>
            <p>{t('nodePair.instructions')}</p>
            <label className={css.confirm}>
              <input
                type="checkbox"
                checked={sameHost}
                disabled={busy}
                onChange={(event) => {
                  setSameHost(event.target.checked)
                  setChecked(null)
                  setError('')
                }}
              />
              {t('nodePair.sameHost')}
            </label>
            <pre className={css.command}>
              <code>
                {cli +
                  ' pairing-info' +
                  (sameHost ? ' --platform-host' : '') +
                  ' > teloa-node-info.json'}
              </code>
            </pre>
            <label>
              {t('nodePair.file')}
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={(event) => {
                  setChecked(null)
                  setError('')
                  setFile(event.target.files?.[0] ?? null)
                }}
              />
            </label>
            <div className={css.actions}>
              <button type="button" disabled={!file || busy} onClick={() => void preview()}>
                {t('nodePair.review')}
              </button>
            </div>
          </>
        )}
        {review && (
          <section className={css.editor} aria-label={t('nodePair.review')}>
            <strong>{environmentLabel(t, review)}</strong>
            {readableMachineName(review.machine) &&
              review.machine !== environmentLabel(t, review) && <p>{review.machine}</p>}
            <p>{review.profile.account}</p>
            <p>
              {t('place.workspace')} <code>{review.profile.directory}</code>
            </p>
            <p>
              {t('nodePair.identity')} <code>{review.nodeKey}</code>
            </p>
            {review.profile.kind !== 'container' && (
              <p className={css.hint}>
                {t(review.profile.platformHost ? 'place.host' : 'place.machine', {
                  account: review.profile.account,
                })}
              </p>
            )}
            {!receipt && (
              <div className={css.add}>
                <button type="button" disabled={busy} onClick={() => void confirm()}>
                  {t('nodePair.confirm')}
                </button>
              </div>
            )}
          </section>
        )}
        {receipt && review && (
          <>
            {download && (
              <a href={download} download="teloa-pairing.json">
                {t('nodePair.download')}
              </a>
            )}
            <p>{t('nodePair.connect')}</p>
            <label>
              {t('nodePair.endpoint')}
              <input
                value={address}
                aria-invalid={!endpoint}
                onChange={(event) => setAddress(event.target.value)}
              />
            </label>
            {endpoint && (
              <>
                {endpoint.protocol === 'ws:' &&
                  !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) && (
                    <p className={css.hint}>{t('nodePair.cleartext')}</p>
                  )}
                <pre className={css.command}>
                  <code>
                    {cli +
                      ' connect --pairing ./teloa-pairing.json --endpoint ' +
                      shellArgument(endpoint.href) +
                      (review.profile.platformHost ? ' --platform-host' : '') +
                      ' --kind=' +
                      shellArgument(review.profile.kind) +
                      ' --workspace=' +
                      shellArgument(review.profile.directory) +
                      ' --name=' +
                      shellArgument(review.profile.name)}
                  </code>
                </pre>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </ContextDrawer>
  )
}
