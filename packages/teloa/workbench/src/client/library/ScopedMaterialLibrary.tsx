import { useState } from 'react'
import { FileText, Search } from 'lucide-react'
import type { FixedMaterialRef, MaterialVersion } from '@teloa/protocol'
import { scopePath, RequestStatus, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { TeamEditionControls } from './TeamEditionControls.tsx'
import { MaterialEditor, type DraftMaterial } from './MaterialEditor.tsx'
import { checkedBody } from './checked-body.ts'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import { authoringLink } from '../resource-drafts/links.ts'
import { publicationLink } from '../artifacts/publication-requests.ts'
import css from './ResourceManager.module.css'
import reader from './KnowledgeDocument.module.css'

type Hit = FixedMaterialRef & { title: string; excerpt?: string }
export function ScopedMaterialLibrary({
  owner,
  onSessionRefresh,
  team,
  employee,
  task,
  documentId,
  version,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
  team: string
  employee: string | null
  task: string | null
  documentId: string
  version: number
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<DraftMaterial | null>(null)
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const [term, setTerm] = useState(''),
    [cursors, setCursors] = useState<(string | null)[]>([null])
  const root = '/api/teams/' + encodeURIComponent(team) + '/materials'
  const query = term.trim(),
    reading = !!documentId
  const directory = useBusinessRead<{ items: Hit[]; next: string | null }>(
    reading
      ? null
      : scopePath(query ? root + '/search' : root, employee, {
          before: cursors.at(-1) ?? null,
          q: query || null,
        }),
    revision,
  )
  const contentPath =
    !version && !task && !employee
      ? root + '/' + encodeURIComponent(documentId) + '/current'
      : task
        ? '/api/teams/' +
          encodeURIComponent(team) +
          '/assignments/' +
          encodeURIComponent(task) +
          '/materials/' +
          encodeURIComponent(documentId) +
          '/versions/' +
          version +
          '/content'
        : root + '/' + encodeURIComponent(documentId) + '/versions/' + version
  const edition = useBusinessRead<MaterialVersion & { body: string }>(
    reading ? scopePath(contentPath, employee) : null,
    revision,
  )
  const body = edition.data && checkedBody(edition.data) ? edition.data : null
  return (
    <section
      className={css.page}
      aria-label={t('library.title')}
      data-reading={reading ? 'true' : undefined}
      data-mobile-detail={reading ? 'open' : 'directory'}
    >
      <h1 className={css.srOnly}>{t('library.title')}</h1>
      <div className={css.workspace}>
        <div className={css.directoryColumn}>
          <div className={css.libraryToolbar}>
            {!employee && <a href={authoringLink(team, 'library')}>{t('resourceDraft.create')}</a>}
            {employee && (
              <a href={publicationLink(undefined, employee, team)}>{t('library.publications')}</a>
            )}
            <label className={css.librarySearch} data-teloa-field-shell>
              <Search size={16} />
              <input
                type="search"
                aria-label={t('library.search')}
                placeholder={t('library.search')}
                value={term}
                maxLength={120}
                onChange={(e) => {
                  setTerm(e.target.value)
                  setCursors([null])
                  if (reading) location.hash = scopedLibraryLink(team, employee)
                }}
              />
            </label>
          </div>
        </div>
        <div className={css.mainColumn}>
          <div className={css.resourceContent}>
            {draft && draft.documentId === documentId && !employee ? (
              <MaterialEditor
                initial={draft}
                cancel={() => setDraft(null)}
                finish={(id, v) => {
                  setDraft(null)
                  refresh()
                  location.hash = scopedLibraryLink(team, null, { documentId: id, version: v })
                }}
              />
            ) : reading ? (
              <section className={reader.document} data-library-reader>
                <LibraryReaderHeader
                  title={body?.title ?? t('material.version')}
                  navigation={<a href={scopedLibraryLink(team, employee)}>{t('library.back')}</a>}
                >
                  {body && <span>v{body.version}</span>}
                </LibraryReaderHeader>
                {body ? (
                  <div className={reader.body}>
                    <main className={reader.canvas}>
                      {body.format === 'markdown' ? (
                        <MarkdownPreview markdown={body.body} images={false} />
                      ) : (
                        <pre>{body.body}</pre>
                      )}
                      <p>SHA-256 {body.digest}</p>
                      {!employee && (
                        <TeamEditionControls
                          team={team}
                          edition={body}
                          revision={revision}
                          refresh={refresh}
                          edit={(value) =>
                            setDraft({
                              title: value.title,
                              format: value.format,
                              body: value.body,
                              source: { kind: 'authored' },
                              teamId: team,
                              documentId: value.documentId,
                              version: value.version,
                            })
                          }
                        />
                      )}
                    </main>
                  </div>
                ) : (
                  <RequestStatus
                    error={
                      edition.error ?? (edition.data ? t('library.sourceReadFailed') : undefined)
                    }
                  />
                )}
              </section>
            ) : directory.data ? (
              <>
                <h2>{t(employee ? 'material.employeeLibrary' : 'material.team')}</h2>
                <div className={css.tableScroll}>
                  <table className={css.fileTable} aria-label={t('library.views')}>
                    <thead>
                      <tr>
                        <th>{t('library.name')}</th>
                        <th>{t('material.version')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {directory.data.items.map((hit) => (
                        <tr key={hit.documentId}>
                          <td>
                            <a href={scopedLibraryLink(team, employee, hit)}>
                              <FileText size={16} />
                              {hit.title}
                            </a>
                            {hit.excerpt && <p>{hit.excerpt}</p>}
                          </td>
                          <td>v{hit.version}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!directory.data.items.length && <p>{t('library.empty')}</p>}
                {cursors.length > 1 && (
                  <button onClick={() => setCursors((p) => p.slice(0, -1))}>
                    {t('library.back')}
                  </button>
                )}
                {directory.data.next && (
                  <button onClick={() => setCursors((p) => [...p, directory.data!.next])}>
                    {t('plan.directory.more')}
                  </button>
                )}
              </>
            ) : (
              <RequestStatus error={directory.error} />
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
