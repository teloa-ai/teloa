import type { ComponentProps } from 'react'
import { ReviewedDeliveryCard } from '../../../packages/teloa/workbench/src/client/conversation/inspection/ReviewedDeliveryCard.tsx'
import { renderReview } from '../team-editions/review-renderer.tsx'

function show(delivery: ComponentProps<typeof ReviewedDeliveryCard>['delivery']) {
  renderReview(<main id="sample"><ReviewedDeliveryCard delivery={delivery} /></main>)
}
Object.assign(globalThis, { showReviewedDelivery: show })
