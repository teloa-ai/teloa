import { X } from 'lucide-react'
import { SidebarRightTabTitle } from '../conversation/inspection/SidebarRightTabTitle.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './FilePanels.module.css'

export function ConversationObjectTab({
  initialTitle,
  title,
  active,
  open,
  close,
}: {
  initialTitle: string
  title: string | undefined
  active: boolean
  open: () => void
  close: () => void
}) {
  const { t } = useI18n()
  return (
    <span className={css.tab}>
      <button
        type="button"
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        onClick={open}
      >
        <SidebarRightTabTitle initialTitle={initialTitle} title={title} />
      </button>
      <button
        type="button"
        data-right-tab-close
        aria-label={t('workingFile.closeTab', { name: title ?? initialTitle })}
        onClick={close}
      >
        <X size={12} />
      </button>
    </span>
  )
}
