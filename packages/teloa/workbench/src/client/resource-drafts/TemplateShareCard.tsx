import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Blocks, Plug, Puzzle } from 'lucide-react'
import { resourceKinds, type DraftFilePreview } from '@teloa/protocol'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { staffAvatarSeed } from '../staff-avatar-seed.ts'
import { useI18n } from '../i18n/provider.tsx'
import avatarCss from '../StaffAvatar.module.css'
import css from './TemplateShareDrawer.module.css'
import { localeKind } from '../IndustryResourceBrowser.tsx'

/** The original share card, with its cover, counts and disclosure sourced from the reviewed portable definitions. */
export function TemplateShareCard({
  preview,
  children,
}: {
  preview: DraftFilePreview
  children: ReactNode
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false),
    [clipped, setClipped] = useState(false)
  const description = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const node = description.current
    if (!node || expanded) return
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [preview.description, expanded])
  const roles = preview.resources.filter((x) => x.kind === 'employee-template')
  const only = preview.resources.length === 1 ? preview.resources[0] : undefined
  const subject =
    only?.kind === 'employee-template'
      ? 'employee'
      : only?.kind === 'skill'
        ? 'skill'
        : only?.kind === 'application'
          ? only.definition.transport === 'mcp'
            ? 'mcp'
            : 'app'
          : 'team'
  const Icon = subject === 'mcp' ? Plug : subject === 'app' ? Puzzle : Blocks
  const badge = (
    <span className={css.status} role="status">
      <span aria-hidden="true" />
      {t('templateShare.draft')}
    </span>
  )
  const identity = (
    <>
      <span className={css.subject}>{t('templateShare.subject.' + subject)}</span>
      <h3>{preview.title}</h3>
    </>
  )
  return (
    <article className={clsx(css.card, !roles.length && css.compactCard)} data-draft-file-card>
      {!!roles.length && (
        <div className={clsx(css.cover, avatarCss['tone' + staffAvatarSeed(preview.key).tone])}>
          {badge}
          {subject === 'employee' ? (
            <div className={css.portrait}>
              <EmployeeAvatar size="xl" />
            </div>
          ) : (
            <div className={css.portraitGroup}>
              {roles.slice(0, 3).map((r) => (
                <span key={r.digest} className={css.portrait}>
                  <EmployeeAvatar size="lg" />
                </span>
              ))}
              {roles.length > 3 && <span className={css.portraitMore}>+{roles.length - 3}</span>}
            </div>
          )}
        </div>
      )}
      <div className={css.cardContent}>
        {roles.length ? (
          identity
        ) : (
          <div className={css.compactIdentity}>
            <Icon className={css.capabilityIcon} size={22} aria-hidden />
            <div className={css.identityText}>{identity}</div>
            {badge}
          </div>
        )}
        <p ref={description} className={clsx(css.description, !expanded && css.descriptionClamped)}>
          {preview.description}
        </p>
        {(clipped || expanded) && (
          <button
            type="button"
            className={css.textButton}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? 'templateShare.readLess' : 'templateShare.readMore')}
          </button>
        )}
        <div className={css.cardMeta}>
          <span>v{preview.version}</span>
          <span aria-hidden="true">·</span>
          {resourceKinds.map((kind) => {
            const count = preview.resources.filter((row) => row.kind === kind).length
            return count ? (
              <span key={kind}>
                {t('market.industry.resource.' + localeKind[kind])} {count}
              </span>
            ) : null
          })}
        </div>
        <div className={css.cardActions}>{children}</div>
      </div>
    </article>
  )
}
