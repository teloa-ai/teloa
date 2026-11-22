import { useId, useState, type ReactNode } from 'react'
import css from './MarketUnifiedList.module.css'
export function MarketDirectoryLayout({ nav, children }: { nav: ReactNode; children: ReactNode }) {
  return (
    <div className={css.directory}>
      <div className={css.directoryNav}>{nav}</div>
      <div className={css.directoryBody}>{children}</div>
    </div>
  )
}

/** 仅展示模板已有声明；切换分类不会创建、安装或启用内容。 */
export function MarketTemplateDetails({
  sections,
}: {
  sections: readonly { id: string; title: string; content: ReactNode }[]
}) {
  const id = useId(),
    [active, setActive] = useState(sections[0]?.id)
  return (
    <section className={css.templateDetails}>
      <nav role="tablist" className={css.detailTabs}>
        {sections.map((section) => (
          <button
            key={section.id}
            type="button"
            role="tab"
            id={id + '-' + section.id}
            aria-selected={active === section.id}
            aria-controls={id + '-panel-' + section.id}
            tabIndex={active === section.id ? 0 : -1}
            onClick={() => setActive(section.id)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const index = sections.findIndex((value) => value.id === section.id),
                next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? sections.length - 1
                      : (index + (event.key === 'ArrowRight' ? 1 : -1) + sections.length) %
                        sections.length
              setActive(sections[next]!.id)
              document.getElementById(id + '-' + sections[next]!.id)?.focus()
            }}
          >
            {section.title}
          </button>
        ))}
      </nav>
      {sections.map((section) => (
        <div
          key={section.id}
          id={id + '-panel-' + section.id}
          role="tabpanel"
          aria-labelledby={id + '-' + section.id}
          hidden={active !== section.id}
          className={css.detailPanel}
        >
          {section.content}
        </div>
      ))}
    </section>
  )
}
