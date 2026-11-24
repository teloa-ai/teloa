import { useState } from 'react'
import { renderReview } from '../team-editions/review-renderer.tsx'
import {
  LocalModelsView,
  type LocalModelsViewProps,
} from '../../../packages/teloa/workbench/src/client/models/LocalModelsView.tsx'
import type { LocalModelsOverview } from '../../../packages/teloa/workbench/src/client/models/local-model-view.ts'
const overview: LocalModelsOverview = {
  runtime: {
    state: 'running',
    outdated: false,
    version: '0.15.1',
    address: { baseURL: 'http://models.example.invalid:11434', custom: true, local: false },
  },
  hardware: { totalMemGb: 16, unified: false, diskFreeBytes: null },
  rows: [
    {
      entryId: 'example.model',
      version: '1.0.0',
      variant: 1,
      name: 'example-model:small',
      title: { 'zh-CN': '样本模型', en: 'Sample model' },
      quant: 'Q4',
      sizeBytes: 2 ** 30,
      fit: 'good',
      licenseTier: 'restricted',
      licenseName: 'Example',
      licenseURL: 'https://example.invalid/license',
      restrictions: [
        { 'zh-CN': '样本模型仅用作界面核对。', en: 'Sample for the interface check.' },
      ],
      catalogDigest: 'sha256:' + 'a'.repeat(64),
      status: 'not-pulled',
      loaded: false,
    },
  ],
  offCatalog: [
    {
      name: 'other:latest',
      sizeBytes: 2 ** 28,
      family: null,
      parameterSize: '2B',
      loaded: true,
      runtimeContextLength: 8192,
      status: 'unverified',
    },
  ],
  pull: null,
}
const calls: string[] = []
function Screen() {
  const [review, setReview] = useState<LocalModelsViewProps['confirmation']>(),
    [ack, setAck] = useState(false)
  return (
    <LocalModelsView
      overview={overview}
      loading={false}
      busy={false}
      error={undefined}
      focus={undefined}
      acknowledged={ack}
      confirmation={review}
      onAsk={(value) => {
        setReview(value)
        setAck(false)
      }}
      onClose={() => setReview(undefined)}
      onAcknowledge={setAck}
      onConfirm={() => {
        if (review) calls.push(review.kind)
        setReview(undefined)
      }}
      onCancelPull={() => {}}
      onRefresh={() => {}}
      onAddress={() => {}}
    />
  )
}
Object.assign(globalThis, { localModelViewCalls: calls })
renderReview(<Screen />)
