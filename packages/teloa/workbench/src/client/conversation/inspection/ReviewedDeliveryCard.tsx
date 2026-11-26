import { useMemo, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { MarkdownPreview } from '../../artifacts/knowledge-markdown.tsx'
import { contentDigest } from '../../content-digest.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { ToolbarIconButton } from '../../skills/ToolbarIconButton.tsx'
import { writeClipboard } from '../primitives/clipboard.ts'
import { reviewedDeliveryCopy } from './reviewed-delivery-copy.ts'
import css from './ReviewedDeliveryCard.module.css'

interface ReviewedDelivery {
  id: string
  text: string
  edits: number | null
  deliverySha256: string | null
}

/** The caller supplies the engine's reviewed draft for this reader and version. */
export function ReviewedDeliveryCard({ delivery }: { delivery: ReviewedDelivery | null }) {
  const text = delivery?.text ?? ''
  const digest = useMemo(() => contentDigest(new TextEncoder().encode(text)), [text])
  if (!delivery || !text.trim()) return null
  return <Delivery key={delivery.id + ':' + digest} delivery={delivery} digest={digest} />
}

function Delivery({ delivery, digest }: { delivery: ReviewedDelivery; digest: string }) {
  const { locale, t, number } = useI18n()
  const words = reviewedDeliveryCopy(locale)
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  const { edits, deliverySha256 } = delivery
  const mismatch =
    !!deliverySha256 && /^[a-f0-9]{64}$/.test(deliverySha256) && deliverySha256 !== digest
  const editSummary =
    edits === 0
      ? words.unchanged
      : edits !== null && Number.isSafeInteger(edits) && edits > 0
        ? words.edits.replace('{count}', number(edits))
        : null
  return (
    <section className={css.card} aria-label={words.title}>
      <article className={css.body}>
        <MarkdownPreview markdown={delivery.text} images={false} />
      </article>
      <footer className={css.footer}>
        <ToolbarIconButton
          label={words.copy}
          icon={copied === 'done' ? Check : Copy}
          onClick={async () => setCopied((await writeClipboard(delivery.text)) ? 'done' : 'failed')}
        />
        <details className={css.provenance}>
          <summary>{words.details}</summary>
          <p>
            {words.origin}
            {editSummary && ' · ' + editSummary}
          </p>
        </details>
        <span aria-live="polite">
          {copied === 'done'
            ? t('collaboration.markdown.code.copiedLabel')
            : copied === 'failed'
              ? words.copyFailed
              : ''}
        </span>
        {mismatch && (
          <span role="alert" className={css.warning}>
            {words.mismatch}
          </span>
        )}
      </footer>
    </section>
  )
}
