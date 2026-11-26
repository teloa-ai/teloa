import { useI18n } from '../../i18n/provider.tsx'
import { ReferenceChip } from '../primitives/user-text.tsx'

interface MentionedEmployee {
  teamId: string
  employeeId: string
  version: number
}

type VisibleName = MentionedEmployee & { name: string }

interface EmployeeMentionProps {
  reference: MentionedEmployee
  messageId: string
  directoryName?: VisibleName
  messageName?: VisibleName & { messageId: string }
}

/** Callers supply only labels the current reader can still see. */
export function EmployeeMentionReference({
  reference,
  messageId,
  directoryName,
  messageName,
}: EmployeeMentionProps) {
  const { t } = useI18n()
  const name = [directoryName, messageName?.messageId === messageId ? messageName : undefined]
    .find(
      (candidate) =>
        candidate?.teamId === reference.teamId &&
        candidate.employeeId === reference.employeeId &&
        candidate.version === reference.version &&
        candidate.name.trim(),
    )
    ?.name.trim()
  const label = '@' + (name ?? t('composition.row.staff'))
  return <ReferenceChip appearance="session" label={label} title={label} />
}
