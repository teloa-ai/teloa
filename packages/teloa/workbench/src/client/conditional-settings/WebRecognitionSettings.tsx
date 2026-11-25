import { useRef, useState } from 'react'
import type { ChangeRecognition, RecognitionProvider, RecognitionSettings } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { voiceServiceCopy } from './voice-service-copy.ts'
import { RecognitionSourcePicker } from './RecognitionSourcePicker.tsx'
import css from '../AutoDreamSettingsPage.module.css'
import voiceCss from './MiniMaxVoiceSettings.module.css'

const path = '/api/voice/recognition'
export function WebRecognitionSettings() {
  const { locale, t } = useI18n(),
    copy = (key: Parameters<typeof voiceServiceCopy>[1]) => voiceServiceCopy(locale, key)
  const [revision, refresh] = useState(0),
    [selection, select] = useState<RecognitionProvider>(),
    [key, setKey] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false)
  const inFlight = useRef(false)
  const { data, error: readError } = useBusinessRead<RecognitionSettings>(path, revision)
  const selected = selection ?? data?.provider
  async function save(command: ChangeRecognition) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setSaved(false)
    if (command.action === 'save-key') setKey('')
    try {
      await teamRequest(path, 'PUT', command)
      if (command.action !== 'save-key') select(undefined)
      setSaved(true)
    } catch {
      setError(t('recognition.checkSettings'))
    } finally {
      refresh((v) => v + 1)
      inFlight.current = false
      setBusy(false)
    }
  }
  return (
    <section className={css.card} aria-label={copy('recognition')}>
      <h3>{copy('recognition')}</h3>
      {!data ? (
        <RequestStatus error={readError} />
      ) : (
        <>
          <form
            className={css.row}
            onSubmit={(e) => {
              e.preventDefault()
              if (selected)
                void save({ action: 'select', provider: selected, revision: data.revision })
            }}
          >
            <div className={css.rowText}>
              <strong>{copy('asrProvider')}</strong>
              <p>
                {t('recognition.used', {
                  provider: copy(data.provider === 'minimax' ? 'asrCloud' : 'asrLocal'),
                })}
              </p>
            </div>
            <div className={css.rowControl}>
              <RecognitionSourcePicker
                value={selected}
                disabled={busy}
                change={(provider) => {
                  select(provider)
                  setSaved(false)
                  setError('')
                  setKey('')
                }}
              />
              {data.provider !== selected && (
                <button
                  type="submit"
                  disabled={busy || (selected === 'minimax' && !data.credentialConfigured)}
                >
                  {copy('saveAsrSettings')}
                </button>
              )}
            </div>
          </form>
          {(selected === 'minimax' || data.credentialConfigured) && (
            <form
              className={voiceCss.form}
              onSubmit={(e) => {
                e.preventDefault()
                if (key.trim())
                  void save({ action: 'save-key', revision: data.revision, value: key.trim() })
              }}
            >
              <label htmlFor="voice-asr-key">{copy('asrKey')}</label>
              <input
                id="voice-asr-key"
                type="password"
                autoComplete="new-password"
                aria-describedby="voice-asr-notice"
                disabled={busy}
                value={key}
                placeholder={data.credentialConfigured ? copy('replace') : 'API Key'}
                maxLength={8192}
                onChange={(e) => {
                  setKey(e.target.value)
                  setError('')
                  setSaved(false)
                }}
              />
              <p id="voice-asr-notice" className={voiceCss.cardNote}>
                {t('recognition.consent')}
              </p>
              {data.credentialConfigured && <p>{copy('configured')}</p>}
              <div className={voiceCss.actions}>
                <button type="submit" disabled={busy || !key.trim()}>
                  {copy('saveAsr')}
                </button>
                {data.credentialConfigured && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void save({ action: 'clear-key', revision: data.revision })}
                  >
                    {t('recognition.remove')}
                  </button>
                )}
              </div>
            </form>
          )}
          {saved && <p role="status">{copy('saved')}</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
