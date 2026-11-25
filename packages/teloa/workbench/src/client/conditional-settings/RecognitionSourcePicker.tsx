import { useI18n } from '../i18n/provider.tsx'
import { voiceServiceCopy } from './voice-service-copy.ts'
import type { RecognitionProvider } from '@teloa/protocol'

export function RecognitionSourcePicker({
  value,
  disabled,
  change,
}: {
  value: RecognitionProvider | undefined
  disabled: boolean
  change: (provider: RecognitionProvider) => void
}) {
  const { locale } = useI18n()
  return (
    <select
      aria-label={voiceServiceCopy(locale, 'asrProvider')}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => change(e.target.value as RecognitionProvider)}
    >
      <option value="minimax">{voiceServiceCopy(locale, 'asrCloud')}</option>
      <option value="sensevoice-local">{voiceServiceCopy(locale, 'asrLocal')}</option>
    </select>
  )
}
