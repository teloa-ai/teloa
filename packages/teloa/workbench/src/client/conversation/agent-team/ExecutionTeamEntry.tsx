import { useState } from 'react'
import { executionTeamReceipt } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useBusinessRead } from '../../business/read.tsx'
import { TeamAction } from './TeamAction.tsx'
import { productTeamTranslation } from './locales.ts'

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
  const { locale } = useI18n()
  const [open, inspect] = useState(false)
  const parent = conversation ? '/conversations/' + conversation : '/api/work/tasks/' + task
  const path = open && execution ? parent + '/executions/' + execution + '/team' : null
  const read = useBusinessRead(path, revision, true, executionTeamReceipt)
  const result = read.data?.executionId === execution ? read.data : undefined
  const translate = productTeamTranslation(locale)
  const name = leadName ?? (locale.startsWith('zh') ? '负责人' : 'Lead')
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
      t={
        historical
          ? (key, values) =>
              key === 'trigger'
                ? locale.startsWith('zh')
                  ? '查看本次分工'
                  : 'View this checklist'
                : translate(key, values)
          : translate
      }
      returnToMain={
        focusMain
          ? {
              label: locale.startsWith('zh') ? '回到主聊继续交办' : 'Continue in the main chat',
              focus: focusMain,
            }
          : undefined
      }
    />
  )
}
