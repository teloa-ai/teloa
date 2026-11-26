import type { PoolClient } from 'pg'
import type { AuxiliaryPurpose } from '@teloa/protocol'
import type { TeamScope } from '../teams/index.ts'

export interface Sources {
  text: string
  scheduledPrivateMemory?: true
  conversationId?: string
  teamId?: string
  taskId?: string
  planId?: string
}
export type Subject = Record<string, unknown>
export interface AuxiliaryUse {
  /** Reopen the fixed sources under their current permissions before every send and publication. */
  prepare(
    c: PoolClient,
    owner: TeamScope,
    subject: Subject,
    mode: 'read' | 'write',
  ): Promise<Sources>
  publish(
    c: PoolClient,
    owner: TeamScope,
    subject: Subject,
    jobId: string,
    output: string,
  ): Promise<void>
}
export type Job = {
  id: string
  workspace_id: string
  owner_id: string
  purpose: AuxiliaryPurpose
  subject: Subject
  model_id: string
  attempts: number
  status: string
  reason: string | null
}
