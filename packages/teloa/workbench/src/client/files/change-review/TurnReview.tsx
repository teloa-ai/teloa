import { useState } from 'react'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import type { WorkingFileLocation } from '../../artifacts/ReplyWorkingFiles.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { ChangedFiles } from './ChangedFiles.tsx'
import { ReviewTab } from './ReviewTab.tsx'
import type { FileReviewSource, ReviewLabels } from './change-review.ts'
import { zh, en, turnReviewLabels } from './locales.ts'

export default function TurnReview({
  source,
  environment,
  openWorkingFile,
}: {
  source: FileReviewSource
  environment: string | undefined
  openWorkingFile: (file: WorkingFileLocation) => void
}) {
  const { locale } = useI18n()
  const labels = turnReviewLabels(locale)
  const [selected, select] = useState<number | null>(null)
  const dictionary = locale.startsWith('zh') ? zh : en
  const t: ReviewLabels['t'] = (key, values = {}) =>
    dictionary[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '')

  return (
    <>
      <ChangedFiles source={source} openReview={select} t={t} />
      {selected !== null && (
        <ContextDrawer compact={false} title={labels.title} close={() => select(null)} padded>
          <ReviewTab
            source={source}
            selected={selected}
            select={select}
            t={t}
            openFile={
              environment
                ? ({ path, display }) => {
                    select(null)
                    openWorkingFile({ environment, path, title: display })
                  }
                : undefined
            }
          />
          {source.summary.total > source.summary.files.length && <p>{labels.limit}</p>}
          <p>{labels.scope}</p>
        </ContextDrawer>
      )}
    </>
  )
}
