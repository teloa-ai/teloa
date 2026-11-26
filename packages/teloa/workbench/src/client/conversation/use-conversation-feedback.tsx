import { lazy, Suspense, useEffect, useState } from 'react'
import type { DeploymentRelease } from '@teloa/protocol'
import { TeloaFeedbackModel } from '../about/TeloaFeedbackClient.ts'
import { useBusinessRead } from '../business/read.tsx'

const Form = lazy(() =>
  import('../about/TeloaFeedback.tsx').then(({ TeloaFeedbackForm }) => ({
    default: TeloaFeedbackForm,
  })),
)

export function useConversationFeedback(
  drafts: Map<string, TeloaFeedbackModel>,
  conversation: string | undefined,
) {
  const release = useBusinessRead<DeploymentRelease>(
    conversation ? '/api/deployment/release' : null,
  )
  const [opened, setOpened] = useState<{
    id: string
    model: TeloaFeedbackModel
    trigger: HTMLElement
  }>()
  const available = Boolean(conversation && release.data?.manualFeedback)
  useEffect(() => {
    setOpened((previous) => (available && previous?.id === conversation ? previous : undefined))
  }, [available, conversation])

  function open(trigger: HTMLElement) {
    if (!conversation || !release.data?.manualFeedback) return
    let model = drafts.get(conversation)
    if (!model) {
      model = new TeloaFeedbackModel(undefined, release.data.version)
      drafts.set(conversation, model)
    }
    setOpened({ id: conversation, model, trigger })
  }

  return {
    open: available ? open : undefined,
    dialog: available && opened && opened.id === conversation && (
      <Suspense fallback={null}>
        <Form
          model={opened.model}
          onClose={() => {
            setOpened(undefined)
            queueMicrotask(() => {
              if (opened.trigger.isConnected) opened.trigger.focus()
            })
          }}
        />
      </Suspense>
    ),
  }
}
