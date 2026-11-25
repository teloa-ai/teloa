import type { BusinessRecordReference, ConversationRecordReference } from '@teloa/protocol'
import { useBusinessRead } from '../../business/read.tsx'
import { businessLink } from '../../business/route.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { ReferenceChip } from './ReferenceChip.tsx'

export function RecordChip({
  reference,
  open = false,
}: {
  reference: ConversationRecordReference
  open?: boolean
}) {
  const { t } = useI18n()
  const read = useBusinessRead<{ items: BusinessRecordReference[] }>(
    '/api/teams/' +
      reference.teamId +
      '/record-types/' +
      reference.typeId +
      '/references?fact=' +
      reference.factId,
  )
  const row = read.data?.items.find(
    (item) =>
      item.id === reference.factId &&
      item.recordId === reference.recordId &&
      item.recordVersionId === reference.versionId,
  )
  const label = row
    ? row.title + ' · ' + t('business.records.version', { version: row.version })
    : t('business.records.preparedTitle')
  const chip = (
    <ReferenceChip
      appearance="file"
      label={label}
      invalid={!!read.error || (!!read.data && !row)}
    />
  )
  if (!open || !row) return chip
  return (
    <a
      data-record-reference={reference.factId}
      href={businessLink(new URLSearchParams(), {
        team: reference.teamId,
        section: 'data',
        type: reference.typeId,
        record: reference.recordId,
        version: reference.versionId,
        fact: reference.factId,
      })}
    >
      {chip}
    </a>
  )
}
