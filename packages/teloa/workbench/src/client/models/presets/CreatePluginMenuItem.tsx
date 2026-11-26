/** Create a plugin through the existing Creator flow from the Add plugin menu. */
import { useEffect } from 'react'
import { MenuItemButton } from '../../conversation/primitives/Menu.tsx'
import { IconAgentPresetOutlineRegular } from '../../conversation/primitives/icons/index.tsx'
import { canStageCreator, type PresetDisplaySource } from './preset-display.ts'
import type { PresetTranslate } from './locales.ts'
import css from './CreatePluginMenuItem.module.css'

interface CreatePluginMenuItemProps {
  t: PresetTranslate
  roster: {
    status: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable'
    options: readonly (PresetDisplaySource & { broken?: string })[]
  }
  load: () => Promise<void>
  startCreatorDraft?: () => void
  onDismiss: () => void
}

/**
 * Close the Add plugin menu before opening Creator without sending a message.
 * @param props - locale, roster, dismissal and navigation callbacks.
 * @returns a stable menu item that explains why Creator is unavailable.
 */
export function CreatePluginMenuItem({
  t,
  roster,
  load,
  onDismiss,
  startCreatorDraft,
}: CreatePluginMenuItemProps) {
  const enabled =
    roster.status === 'ready' && !!startCreatorDraft && canStageCreator(roster.options)
  useEffect(() => {
    void load()
  }, [load])

  let description = t('createPluginDescription')
  if (roster.status === 'idle' || roster.status === 'loading')
    description = t('createPluginChecking')
  else if (roster.status === 'error' || roster.status === 'unavailable')
    description = t('createPluginUnavailable')
  else if (!enabled) description = t('createPluginMissing')

  return (
    <MenuItemButton
      icon={<IconAgentPresetOutlineRegular size={14} />}
      disabled={!enabled}
      onSelect={() => {
        if (!enabled || !startCreatorDraft) return
        onDismiss()
        startCreatorDraft()
      }}
    >
      <span className={css.copy}>
        <span>{t('createPlugin')}</span>
        <span className={css.description} title={description}>
          {description}
        </span>
      </span>
    </MenuItemButton>
  )
}
