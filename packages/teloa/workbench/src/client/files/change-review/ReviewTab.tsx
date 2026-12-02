/**
 * The review tab: one turn's changed files behind a file selector, with the
 * selected file's turn-start and turn-end comparison drawn unified or side by
 * side, wrapped or scrolling, and controls to open the file itself.
 */
import { useState, type ReactNode } from 'react'
import {
  IconChevronDownOutlineRegular,
  IconCompareSplitOutlineRegular,
  IconInspectOutlineRegular,
  IconNowrapFillRegular,
  IconWrapFillRegular,
} from '../../conversation/primitives/icons/index.tsx'
import { Menu } from '../../conversation/primitives/Menu.tsx'
import { Tooltip } from '../../conversation/primitives/Tooltip.tsx'
import { PathLabel } from '../PathLabel.tsx'
import { FileDiff } from './FileDiff.tsx'
import {
  useFileComparison,
  type FileReviewSource,
  type ChangedFile,
  type ReviewLabels,
} from './change-review.ts'
import diffCss from './FileDiff.module.css'
import css from './ReviewTab.module.css'

const GROUPED = new Intl.NumberFormat('en-US')

/** Added and deleted line counts in the card's colors. */
function Counts({ file, t }: { file: ChangedFile } & ReviewLabels): ReactNode {
  if (file.binary === true) return <span className={css.label}>{t('changes.binary')}</span>
  if (file.oversized === true) return <span className={css.label}>{t('changes.oversized')}</span>
  return (
    <>
      <span className={css.added}>{t('changes.added', { count: GROUPED.format(file.added) })}</span>
      <span className={css.deleted}>
        {t('changes.deleted', { count: GROUPED.format(file.deleted) })}
      </span>
    </>
  )
}

export type ReviewTabProps = ReviewLabels & {
  source: FileReviewSource
  selected: number
  select: (index: number) => void
  openFile?: ((file: ChangedFile) => void) | undefined
  fileActions?: (file: ChangedFile) => ReactNode
}

/** File navigation in the same review preserves its split and wrap choices. */
export function ReviewTab(props: ReviewTabProps) {
  return <FileReview key={props.source.id} {...props} />
}

function FileReview({ source, selected, select, openFile, fileActions, t }: ReviewTabProps) {
  const { files, turn } = source.summary
  const index = files[selected] ? selected : 0
  const file = files[index]
  const { state: diffState, retry } = useFileComparison(source, index)
  const [menuOpen, setMenuOpen] = useState(false)
  const [split, setSplit] = useState(true),
    [wrap, setWrap] = useState(false)
  return (
    <div className={`${diffCss.root} ${css.root}`} data-changes-review data-review-state="ready">
      <div className={diffCss.header}>
        {file === undefined ? (
          <span className={css.selectorLabel}>{t('review.title', { turn: String(turn) })}</span>
        ) : (
          <Menu
            className={css.selector}
            open={menuOpen}
            autoFocus
            portal
            align="start"
            dense
            onClose={() => {
              setMenuOpen(false)
            }}
            anchor={
              <button
                type="button"
                className={css.selectorButton}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={t('review.selectFile')}
                title={file.display}
                data-review-file={file.path}
                onClick={() => {
                  setMenuOpen((value) => !value)
                }}
              >
                <PathLabel path={file.display} />
                <IconChevronDownOutlineRegular size={12} />
              </button>
            }
            items={files.map((entry, at) => ({
              id: String(at),
              label: (
                <span className={css.item}>
                  <span className={css.itemPath}>{entry.display}</span>
                  <span className={css.itemCounts}>
                    <Counts file={entry} t={t} />
                  </span>
                </span>
              ),
            }))}
            selectedId={String(index)}
            onSelect={(id) => {
              select(Number(id))
              setMenuOpen(false)
            }}
          />
        )}
        {file !== undefined && (
          <span className={css.counts}>
            <Counts file={file} t={t} />
          </span>
        )}
        <span className={css.tools}>
          <Tooltip label={t(split ? 'review.unified' : 'review.split')} side="bottom" delayMs={500}>
            <button
              type="button"
              className={css.tool}
              aria-pressed={split}
              aria-label={t('review.splitAria')}
              data-review-tool="split"
              onClick={() => {
                setSplit((value) => !value)
              }}
            >
              <IconCompareSplitOutlineRegular className={css.compareIcon} />
            </button>
          </Tooltip>
          <Tooltip label={t(wrap ? 'review.nowrap' : 'review.wrap')} side="bottom" delayMs={500}>
            <button
              type="button"
              className={css.tool}
              aria-pressed={wrap}
              aria-label={t('review.wrapAria')}
              data-review-tool="wrap"
              onClick={() => {
                setWrap((value) => !value)
              }}
            >
              {wrap ? <IconNowrapFillRegular /> : <IconWrapFillRegular />}
            </button>
          </Tooltip>
          {file !== undefined && openFile && (
            <Tooltip label={t('review.openFile')} side="bottom" delayMs={500}>
              <button
                type="button"
                className={css.tool}
                aria-label={t('review.openFileAria', { name: file.display })}
                data-review-tool="open-file"
                onClick={() => {
                  openFile(file)
                }}
              >
                <IconInspectOutlineRegular />
              </button>
            </Tooltip>
          )}
          {file && fileActions?.(file)}
        </span>
      </div>
      {file !== undefined && (
        <FileDiff state={diffState} split={split} wrap={wrap} t={t} retry={retry} />
      )}
    </div>
  )
}
