import type { PoolClient } from 'pg'
import type { Binding, CommandAttachment } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { FileStore } from './store.ts'

export async function readMessageUploadIds(c: PoolClient, message: string) {
  const { rows } = await c.query<{ id: string }>(
    'SELECT id FROM conversation_attachment_uploads WHERE message_id=$1 ORDER BY position',
    [message],
  )
  return rows.map((row) => row.id)
}

/** Written in the same transaction as the user message, its execution and the first Node command. */
export async function attachMessageFiles(
  files: FileStore,
  c: PoolClient,
  target: Binding,
  conversation: string,
  execution: string,
  message: string,
  ids: string[],
) {
  const { rows } = await c.query<{
    id: string
    file_id: string
    name: string
    bytes: number
    digest: string
  }>(
    `SELECT id,file_id,name,bytes,digest FROM conversation_attachment_uploads
      WHERE id=ANY($1::uuid[]) AND conversation_id=$2 AND complete AND message_id IS NULL AND touched_at>=now()-interval '1 day'
      ORDER BY id FOR UPDATE`,
    [ids, conversation],
  )
  if (rows.length !== ids.length) throw new HttpError(409, 'conversation_attachment_unavailable')
  const attachments: CommandAttachment[] = []
  for (const [position, id] of ids.entries()) {
    const row = rows.find((candidate) => candidate.id === id)!
    const file = { id: row.file_id, bytes: row.bytes, digest: row.digest }
    await files.content.verify(file)
    await files.register(c, target, execution, file, { kind: 'attachment', name: row.name })
    await c.query('UPDATE execution_files SET complete=true,linked_at=now() WHERE id=$1', [file.id])
    await c.query(
      'UPDATE conversation_attachment_uploads SET message_id=$2,position=$3 WHERE id=$1',
      [id, message, position],
    )
    attachments.push({ ...file, name: row.name })
  }
  return attachments
}
