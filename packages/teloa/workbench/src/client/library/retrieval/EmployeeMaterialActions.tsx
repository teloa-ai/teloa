import { MoreHorizontal } from 'lucide-react'
import type { MaterialRetrievalGroup } from '@teloa/protocol'
import { DirectoryFilterPopover } from '../../DirectoryFilterPopover.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import css from '../ResourceManager.module.css'

export function EmployeeMaterialActions({
  groups,
  selected,
  ready,
  busy,
  choose,
  enroll,
  onRetry,
}: {
  groups: readonly MaterialRetrievalGroup[]
  selected: MaterialRetrievalGroup | null
  ready: boolean
  busy: boolean
  choose: (id: string) => void
  enroll?: () => void
  onRetry?: () => void
}) {
  const { t } = useI18n()
  return (
    <DirectoryFilterPopover
      label={
        selected || onRetry
          ? t('library.employeeActions')
          : t('library.employeeActions') + ' · ' + t('library.chooseEmployee')
      }
      icon={<MoreHorizontal size={18} aria-hidden />}
      showLabel
      closeOnSelect
    >
      <div className={css.batchPanel}>
        {groups.length > 0 && (
          <label>
            {t('library.employeeActionScope')}
            <select
              aria-label={t('library.employeeActionScope')}
              disabled={busy}
              value={selected?.id ?? ''}
              onChange={(event) => choose(event.target.value)}
            >
              {!selected && (
                <option disabled value="">
                  {t('library.chooseEmployee')}
                </option>
              )}
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.teamName} · {group.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {onRetry && (
          <p role="alert">
            {t('library.sourceReadFailed')}{' '}
            <button type="button" onClick={onRetry}>
              {t('common.retry')}
            </button>
          </p>
        )}
        {selected && (
          <>
            <p>{t('library.count', { count: selected.documents })}</p>
            <p>{t('library.teamSearchScope', { name: selected.teamName })}</p>
            <button type="button" disabled={busy || !ready} onClick={enroll}>
              {t('retrieval.employee.enrollAll', { count: selected.documents })}
            </button>
          </>
        )}
      </div>
    </DirectoryFilterPopover>
  )
}
