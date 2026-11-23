import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import {
  materialToolCall,
  materialToolResult,
  type ChatTurn,
  type MaterialToolCall,
} from '@teloa/protocol/node'

const prefix = 'teloa-material-'
const text = { type: 'string', required: true } as const
const edition = {
  documentId: text,
  version: { type: 'integer', required: true },
  digest: text,
} as const
const declarations = [
  {
    kind: 'references',
    description:
      'List the fixed material versions referenced by this task which you can still access. Pass next as after to continue.',
    parameters: { after: { type: 'string' } },
  },
  {
    kind: 'list',
    description:
      'List the materials the current employee may read. Use the returned document ID, version and digest to read a passage.',
    parameters: { after: { type: 'string' } },
  },
  {
    kind: 'search',
    description:
      'Search authorized, indexed materials for a keyword. Results include the source version, digest and a matching excerpt.',
    parameters: { query: text, after: { type: 'string' } },
  },
  {
    kind: 'read',
    description:
      'Read one passage of a fixed material version. Use next as the offset for the following passage.',
    parameters: { ...edition, offset: { type: 'integer' } },
  },
  {
    kind: 'revise',
    description:
      'Save a new version of a document you have permission to edit. Use the current document ID, version and digest. This creates a version for your team and retains the shared original.',
    parameters: {
      ...edition,
      title: text,
      format: { type: 'string', enum: ['text', 'markdown'], required: true },
      body: text,
    },
  },
] as const satisfies readonly {
  kind: MaterialToolCall['kind']
  description: string
  parameters: ParameterSchemaSpec
}[]
const name = (kind: MaterialToolCall['kind']) => 'teloa_material_' + kind
export const materialToolNames = (canEdit: boolean) =>
  declarations.filter((d) => canEdit || d.kind !== 'revise').map((d) => name(d.kind))

type Available = NonNullable<ChatTurn['materials']>
/** The adapter owns the IPC endpoint. Only the Node owns the pairing key and signs requests. */
export function connectMaterialTools(child: ChildProcess, access: Available) {
  const calls = new Map<string, AbortController>()
  const reply = (id: string, result: object) => {
    if (child.connected) child.send({ type: prefix + 'reply', id, ...result }, () => {})
  }
  const onMessage = (raw: unknown) => {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('id' in raw) ||
      typeof raw.id !== 'string' ||
      !('type' in raw)
    )
      return
    const id = raw.id
    if (raw.type === prefix + 'cancel') {
      calls.get(id)?.abort()
      return
    }
    if (raw.type !== prefix + 'call' || id.length > 128 || !('call' in raw) || calls.has(id)) return
    const parsed = materialToolCall.safeParse(raw.call)
    if (!parsed.success || calls.size >= 16 || (parsed.data.kind === 'revise' && !access.canEdit)) {
      reply(id, { unavailable: true })
      return
    }
    const controller = new AbortController()
    calls.set(id, controller)
    void access
      .call(parsed.data, controller.signal)
      .then(
        (value) => reply(id, { value }),
        () => reply(id, { unavailable: true }),
      )
      .finally(() => calls.delete(id))
  }
  child.on('message', onMessage)
  return () => {
    child.off('message', onMessage)
    for (const pending of calls.values()) pending.abort()
    calls.clear()
  }
}

export function registerMaterialTools(ctx: Context, canEdit: boolean) {
  type Pending = { resolve: (s: string) => void; reject: () => void }
  const pending = new Map<string, Pending>()
  const onMessage = (raw: unknown) => {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('type' in raw) ||
      raw.type !== prefix + 'reply' ||
      !('id' in raw) ||
      typeof raw.id !== 'string'
    )
      return
    const handle = pending.get(raw.id)
    if (!handle) return
    const parsed = materialToolResult.safeParse('value' in raw ? raw.value : null)
    if (parsed.success) handle.resolve(JSON.stringify(parsed.data))
    else handle.reject()
  }
  const disconnect = () => {
    for (const item of pending.values()) item.reject()
  }
  process.on('message', onMessage)
  process.on('disconnect', disconnect)
  process.channel?.unref()
  ctx.effect(() => () => {
    process.off('message', onMessage)
    process.off('disconnect', disconnect)
    disconnect()
  })
  for (const declaration of declarations) {
    if (declaration.kind === 'revise' && !canEdit) continue
    ctx.tools.register(
      defineTool({
        name: name(declaration.kind),
        description: declaration.description,
        parameters: declaration.parameters,
        output: { schema: { type: 'string' }, render: (_args, v) => [{ type: 'text', text: v }] },
        async execute(args, execution) {
          const call = materialToolCall.parse({ ...args, kind: declaration.kind }),
            id = randomUUID()
          const signal = AbortSignal.any([execution.signal, AbortSignal.timeout(30000)])
          signal.throwIfAborted()
          if (!process.connected || !process.send) throw new Error('Material unavailable')
          let cancel: () => void = () => {}
          try {
            return await new Promise<string>((resolve, reject) => {
              const fail = () => reject(new Error('Material unavailable'))
              cancel = () => {
                if (process.connected) process.send?.({ type: prefix + 'cancel', id }, () => {})
                fail()
              }
              pending.set(id, { resolve, reject: fail })
              signal.addEventListener('abort', cancel, { once: true })
              process.send!({ type: prefix + 'call', id, call }, (error: Error | null) => {
                if (error) fail()
              })
            })
          } finally {
            signal.removeEventListener('abort', cancel)
            pending.delete(id)
          }
        },
      }),
    )
  }
}
