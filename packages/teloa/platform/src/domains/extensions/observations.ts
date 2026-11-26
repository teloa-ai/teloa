import type { Context } from 'cordis'
import {
  extensionHostSelection,
  extensionHostStatus,
  type ExtensionHostObservation,
  type ExtensionPermission,
  type TeamExtension,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { ExtensionRow } from './installations.ts'

type Runtime = TeamExtension['runtime']
type Permit = Pick<ExtensionPermission, 'requestId' | 'versionId' | 'nodeId'>

/** One upstream read stays in flight even if the workbench's deadline expires. */
function readWithin(signal: AbortSignal, inspect: (deadline: AbortSignal) => Promise<Runtime>) {
  let result: Promise<Runtime> | undefined
  return () => {
    if (signal.aborted) return Promise.resolve<Runtime>('unverified')
    return (result ??= new Promise<Runtime>((resolve) => {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)])
      const unavailable = () => resolve('unverified')
      deadline.addEventListener('abort', unavailable, { once: true })
      void inspect(deadline)
        .then((state) => resolve(deadline.aborted ? 'unverified' : state), unavailable)
        .finally(() => {
          deadline.removeEventListener('abort', unavailable)
          result = undefined
        })
    }))
  }
}

export function extensionObservations(
  ctx: Context,
  assertPermission: Context['assertExtensionPermission'],
) {
  const readers = new Map<
    string,
    {
      read: (owner: TeamScope, row: ExtensionRow) => Promise<Runtime>
      dispose: () => void
    }
  >()
  let stopped = false
  ctx.on('dispose', () => {
    stopped = true
    for (const reader of readers.values()) reader.dispose()
  })

  async function register(scope: TeamScope, permission: Permit, source: ExtensionHostObservation) {
    const owner = { userId: scope.userId, workspace: { id: scope.workspace.id } }
    const target = extensionHostSelection.parse(source.selection)
    const permit = {
      requestId: permission.requestId,
      versionId: permission.versionId,
      nodeId: permission.nodeId,
    }
    const previous = readers.get(target.resourceId)
    await assertPermission(owner, target, permit, 'manage')
    source.closed.throwIfAborted()
    if (stopped || previous !== readers.get(target.resourceId))
      throw new Error('extension_observer_changed')

    const lifetime = new AbortController()
    let generation = new AbortController()
    async function inspect(deadline: AbortSignal): Promise<Runtime> {
      await assertPermission(owner, target, permit, 'manage')
      deadline.throwIfAborted()
      const status = extensionHostStatus.parse(await source.readStatus())
      deadline.throwIfAborted()
      await assertPermission(
        owner,
        target,
        permit,
        status.active || status.selected ? 'run' : 'manage',
      )
      return status.runtime
    }
    let current = readWithin(generation.signal, inspect)
    function announce() {
      if (stopped) return
      // The durable event only asks browsers to read again. It never stores a live state.
      void ctx.database
        .transaction((c) =>
          appendWorkbenchChange(c, owner.workspace.id, {
            kind: 'teamExtensionChanged',
            teamId: target.teamId,
            resourceId: target.resourceId,
          }),
        )
        .catch(() => {})
    }
    function dispose() {
      lifetime.abort()
      generation.abort()
      if (readers.get(target.resourceId) === reader) {
        readers.delete(target.resourceId)
        announce()
      }
    }
    const reader = {
      dispose,
      async read(requester: TeamScope, row: ExtensionRow): Promise<Runtime> {
        if (
          requester.userId !== owner.userId ||
          requester.workspace.id !== owner.workspace.id ||
          row.team_id !== target.teamId ||
          row.version_id !== permit.versionId ||
          row.node_id !== permit.nodeId ||
          row.environment_id !== target.environmentId ||
          row.artifact_digest !== target.digest
        )
          return 'unverified'
        return current()
      },
    }
    readers.set(target.resourceId, reader)
    previous?.dispose()
    source.closed.addEventListener('abort', dispose, { once: true, signal: lifetime.signal })
    source.onChange(() => {
      generation.abort()
      generation = new AbortController()
      current = readWithin(generation.signal, inspect)
      announce()
    }, lifetime.signal)
    announce()
    return dispose
  }
  return {
    register,
    read: (owner: TeamScope, row: ExtensionRow) =>
      readers.get(row.id)?.read(owner, row) ?? ('unverified' as const),
  }
}
