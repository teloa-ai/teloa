import { useState } from 'react'
import { renderReview } from './review-renderer.tsx'
import {
  BusinessDashboardUpgradePanel,
  type DashboardReview,
  type DashboardReviewMode,
  type DashboardReviewSelection,
} from '../../../packages/teloa/workbench/src/client/market-preparation/BusinessDashboardUpgradePanel.tsx'

const resource = { id: 'inventory-overview', version: '2.0.0' }
const conflict = {
  key: 'status-card',
  entity: 'definition',
  kind: 'widget',
  id: 'status-card',
  current: { title: '本班设备', columns: 2 },
  incoming: { title: '所有设备', columns: 3 },
}
const calls: (DashboardReviewSelection | 'recover' | 'cancel')[] = []
function Fixture() {
  const [review, setReview] = useState<DashboardReview | null>(null)
  const [available, setAvailable] = useState(false)
  Object.assign(window, {
    dashboardReviewFixture: {
      calls,
      setAvailable,
      setRevision: (localRevision: number) => setReview((r) => r && { ...r, localRevision }),
      lock: () =>
        setReview(
          (r) => r && { ...r, locked: true, recoveryChoices: { 'status-card': 'use-incoming' } },
        ),
      fail: () => setReview((r) => r && { ...r, error: true }),
    },
  })
  function open(mode: DashboardReviewMode) {
    const version = mode === 'upgrade' ? '3.0.0' : '1.0.0'
    setReview({
      mode,
      localRevision: 4,
      options: [{ id: 'edition-' + version, title: '设备值班看板', version }],
      selected: '',
      candidate: null,
      conflicts: [],
      locked: false,
      error: false,
    })
  }
  function select(selected: string) {
    setReview((r) => {
      if (!r) return null
      const version = r.options.find((x) => x.id === selected)?.version
      return {
        ...r,
        selected,
        candidate: version
          ? {
              version,
              digest:
                r.mode === 'upgrade'
                  ? 'e464eeef2dd00034a198bc7f9985ac98d224f400584b5977cf54bedcf0048aa7'
                  : 'b'.repeat(64),
            }
          : null,
        conflicts: [],
      }
    })
  }
  function prepare(v: DashboardReviewSelection) {
    if (!Object.keys(v.choices).length) {
      setReview((r) => r && { ...r, conflicts: [conflict] })
      return
    }
    calls.push(v)
  }
  return (
    <BusinessDashboardUpgradePanel
      resource={resource}
      review={review}
      available={available}
      busy={false}
      open={open}
      select={select}
      prepare={prepare}
      recover={() => calls.push('recover')}
      close={() => {
        calls.push('cancel')
        setReview(null)
      }}
    />
  )
}
renderReview(<Fixture />)
