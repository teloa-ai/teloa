import { useState } from 'react'
import { executionTeamReceipt } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useBusinessRead } from '../../business/read.tsx'
import { TeamAction } from './TeamAction.tsx'
import type { TeamTranslate } from './locales.ts'

export function ExecutionTeamEntry({
  conversation,
  task,
  execution,
  revision,
  historical,
  leadName,
  focusMain,
}: ({ conversation: string; task?: never } | { task: string; conversation?: never }) & {
  execution: string | undefined
  revision: number
  historical?: boolean
  leadName?: string | undefined
  focusMain?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const [open, inspect] = useState(false)
  const [attempt, retry] = useState(0)
  const parent = conversation ? '/conversations/' + conversation : '/api/work/tasks/' + task
  const path = open && execution ? parent + '/executions/' + execution + '/team' : null
  const version = revision + attempt
  const read = useBusinessRead(path, version, true, executionTeamReceipt)
  const result = read.data?.executionId === execution ? read.data : undefined
  const canRetry =
    read.failure === 'temporary' || read.failure === 'unreadable' || (read.data && !result)
  const translate: TeamTranslate = (key, values) => {
    if (historical && key === 'trigger') return t('executionTeam.viewChecklist')
    if (key === 'memberStatus.failed') return t('status.failed')
    if (key === 'status.completed') return t('status.completed')
    return t(`executionTeam.${key}`, values)
  }
  const name = leadName ?? t('executionTeam.current')
  const visible = result?.view && {
    members: result.view.members.map((member) =>
      member.id === 'lead' ? { ...member, name } : member,
    ),
    tasks: result.view.tasks.map((item) =>
      item.ownerName === 'lead' ? { ...item, ownerName: name } : item,
    ),
  }
  return (
    <TeamAction
      executionId={execution ?? parent}
      currentMemberId="lead"
      team={execution ? (visible ?? undefined) : { members: [], tasks: [] }}
      loading={!!execution && !read.data && !read.error}
      onInspect={inspect}
      retryRead={
        canRetry
          ? {
              label: t('common.retry'),
              pending: 'revision' in read && read.revision !== version,
              run: () => retry((n) => n + 1),
            }
          : undefined
      }
      t={translate}
      returnToMain={
        focusMain
          ? {
              label: t('executionTeam.returnToMain'),
              focus: focusMain,
            }
          : undefined
      }
    />
  )
}
