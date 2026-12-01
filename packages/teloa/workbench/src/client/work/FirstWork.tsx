import { useMousePress } from '../use-mouse-press.ts'
import { useI18n } from '../i18n/provider.tsx'
import { authoringLink } from '../resource-drafts/links.ts'
import css from './WorkHome.module.css'

const destinations = [
  ['firstWork.ask', '#assistant'],
  ['firstWork.delegate', '#teams?view=employees'],
  ['project.create', '#projects'],
  ['home.action.newGroup', '#groups'],
  ['firstWork.plan', '#plans'],
  ['firstWork.follow', '#assistant'],
  ['workspaceModel.briefing', '#settings?section=briefings'],
  ['firstWork.dashboard', '#teams'],
  ['navigation.resources', '#materials'],
  ['market.title', '#market'],
  ['navigation.attention', '#attention'],
  ['shell.settings', '#settings'],
] as const

export function FirstWork() {
  const { t } = useI18n()
  const draftPress = useMousePress()
  const assignmentPress = useMousePress()
  const intentsPress = useMousePress()
  return (
    <div className={css.firstWork}>
      <ol>
        <li>
          <a href="#settings?section=models">{t('firstWork.model')}</a>
        </li>
        <li>
          <a {...draftPress} href={authoringLink(null, 'home')}>
            {t('firstWork.team')}
          </a>
        </li>
        <li>
          <details>
            <summary {...assignmentPress}>{t('firstWork.firstAssignment')}</summary>
            <ul>
              <li>
                <a href="#teams?view=employees">{t('business.responsibility.select')}</a>
              </li>
              <li>
                <a href="#assistant">{t('workspaceModel.assistant')}</a>
              </li>
            </ul>
          </details>
        </li>
      </ol>
      <details>
        <summary {...intentsPress}>{t('firstWork.intents')}</summary>
        <ul>
          {destinations.map(([label, href]) => (
            <li key={label}>
              <a href={href}>{t(label)}</a>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}
