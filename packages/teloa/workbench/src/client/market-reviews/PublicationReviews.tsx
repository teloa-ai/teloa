import { lazy, Suspense } from 'react'
import type { MarketReviewAccess } from './port.ts'

const ReviewPanel = lazy(async () => ({
  default: (await import('./MarketReviews.tsx')).MarketReviews,
}))

export function PublicationReviews({
  entryId,
  access,
}: {
  entryId: string
  access?: MarketReviewAccess | undefined
}) {
  if (!access?.summary?.enabled) return null
  const rating = access.summary.entries.find((row) => row.id === entryId)
  return (
    <Suspense fallback={null}>
      <ReviewPanel key={entryId} entryId={entryId} api={access.api} rating={rating} />
    </Suspense>
  )
}
