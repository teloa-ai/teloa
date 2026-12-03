import { useMemo, useState } from 'react'
import { z } from 'zod'
import { MoreHorizontal, Search } from 'lucide-react'
import type { MaterialVersion } from '@teloa/protocol'
import { scopePath, RequestStatus, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { ScopedMaterialDirectory } from './ScopedMaterialDirectory.tsx'
import { RetrievalExcerpt } from './RetrievalExcerpt.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { DetailsMenu } from '../artifacts/DetailsMenu.tsx'
import { RetrievalManagement } from './retrieval/RetrievalManagement.tsx'
import { TeamEditionControls } from './TeamEditionControls.tsx'
import { MaterialEditor, type DraftMaterial } from './MaterialEditor.tsx'
import { verifiedEdition } from './checked-body.ts'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import { authoringLink } from '../resource-drafts/links.ts'
import { publicationLink } from '../artifacts/publication-requests.ts'
import css from './ResourceManager.module.css'
import reader from './KnowledgeDocument.module.css'

export function ScopedMaterialLibrary({
  owner,
  onSessionRefresh,
  team,
  employee,
  task,
  documentId,
  version,
  passage,
  digest,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
  team: string
  employee: string | null
  task: string | null
  documentId: string
  version: number
  passage: string | null
  digest: string | null
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<DraftMaterial | null>(null)
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const [inspectSearch, setInspectSearch] = useState(false)
  const [term, setTerm] = useState(''),
    [cursors, setCursors] = useState<(string | null)[]>([null])
  const root = '/api/teams/' + encodeURIComponent(team) + '/materials'
  const query = term.trim(),
    reading = !!documentId && passage === null
  const directoryPath = scopePath(query ? root + '/search' : root, employee, {
    before: cursors.at(-1) ?? null,
    q: query || null,
  })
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
  type Edition = MaterialVersion & { body: string }
  const selectedEdition = useMemo(
    () =>
      z.custom<Edition>(
        (value) => !!verifiedEdition(value as Edition, documentId, version || null, team),
      ),
    [documentId, version, team],
  )
  const edition = useBusinessRead(
    reading ? scopePath(contentPath, employee) : null,
    revision,
    'error',
    selectedEdition,
  )
  const body = edition.data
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
            <DetailsMenu className={css.addMenu} resetKey={team + '/' + employee} closeOnSelect>
              <summary aria-label={t('retrieval.keyword.moreDetails')}>
                <MoreHorizontal size={16} />
              </summary>
              <div data-teloa-menu-surface>
                <button type="button" onClick={() => setInspectSearch(true)}>
                  {t('retrieval.keyword.manager')}
                </button>
              </div>
            </DetailsMenu>
          </div>
        </div>
        <div className={css.mainColumn}>
          <div className={css.resourceContent}>
            {reading && draft && draft.documentId === documentId && !employee ? (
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
                      edition.failure === 'unreadable'
                        ? t('library.sourceReadFailed')
                        : edition.error
                    }
                    retry={refresh}
                  />
                )}
              </section>
            ) : (
              <ScopedMaterialDirectory
                key={directoryPath}
                path={directoryPath}
                revision={revision}
                team={team}
                employee={employee}
                back={cursors.length > 1 ? () => setCursors((pages) => pages.slice(0, -1)) : null}
                more={(next) => setCursors((pages) => [...pages, next])}
              />
            )}
          </div>
        </div>
      </div>
      {inspectSearch && (
        <RetrievalManagement
          team={team}
          employee={employee}
          revision={revision}
          close={() => setInspectSearch(false)}
        />
      )}
      {documentId && passage !== null && (
        <ContextDrawer
          title={t('retrieval.citation.original')}
          close={() => {
            location.hash = scopedLibraryLink(team, employee)
          }}
        >
          <RetrievalExcerpt
            team={team}
            employee={employee}
            documentId={documentId}
            version={version}
            passage={passage}
            digest={digest}
            revision={revision}
          />
        </ContextDrawer>
      )}
    </section>
  )
}
