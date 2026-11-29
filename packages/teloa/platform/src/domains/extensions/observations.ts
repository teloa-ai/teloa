import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import {
  extensionHostSelection,
  extensionHostStatus,
  type ExtensionHostObservation,
  type ExtensionPermission,
  type ExtensionHostStatus,
} from '@teloa/protocol'
import { HttpError, type RequestContext } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { ExtensionRow } from './installations.ts'

type Observation = ExtensionHostStatus | null
/** Only reviewed platform plugins supply these handlers. The DSH package supplies neither routes nor code to the workbench. */
export interface ExtensionEntry {
  open: (request: RequestContext, owner: TeamScope) => unknown
  call?: (request: RequestContext, owner: TeamScope) => unknown
}
interface HostActions {
  entry?: ExtensionEntry
  setEnabled?: (selected: boolean) => Promise<void>
}
type Selection = { selected: boolean; revision: string }
type Permit = Pick<ExtensionPermission, 'requestId' | 'versionId' | 'nodeId'>

/** One upstream read stays in flight even if the workbench's deadline expires. */
function readWithin(signal: AbortSignal, inspect: (deadline: AbortSignal) => Promise<Observation>) {
  let result: Promise<Observation> | undefined
  return () => {
    if (signal.aborted) return Promise.resolve<Observation>(null)
    return (result ??= new Promise<Observation>((resolve) => {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)])
      const unavailable = () => resolve(null)
      deadline.addEventListener('abort', unavailable, { once: true })
      void inspect(deadline)
        .then((state) => resolve(deadline.aborted ? null : state), unavailable)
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
      permissionId: string
      read: (owner: TeamScope, row: ExtensionRow) => Promise<Observation>
      entry: { permissionId: string; versionId: string } | null
      dispatch: (owner: TeamScope, row: ExtensionRow, request: RequestContext) => Promise<unknown>
      control: () => { permissionId: string; revision: string } | null
      select: (
        owner: TeamScope,
        row: ExtensionRow,
        request: RequestContext,
        choice: Selection,
      ) => Promise<void>
      dispose: () => void
    }
  >()
  let stopped = false
  ctx.on('dispose', () => {
    stopped = true
    for (const reader of readers.values()) reader.dispose()
  })

  async function register(
    scope: TeamScope,
    permission: Permit,
    source: ExtensionHostObservation,
    actions: HostActions = {},
  ) {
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
    let revision = randomUUID()
    let changing = false
    async function inspect(deadline: AbortSignal): Promise<Observation> {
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
      return status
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
    function invalidate() {
      generation.abort()
      generation = new AbortController()
      current = readWithin(generation.signal, inspect)
      revision = randomUUID()
      announce()
    }
    function matchesRequest(request: RequestContext) {
      return (
        request.params.version === permit.versionId &&
        request.params.permission === permit.requestId
      )
    }
    const reader = {
      permissionId: permit.requestId,
      dispose,
      entry: actions.entry ? { permissionId: permit.requestId, versionId: permit.versionId } : null,
      control: () =>
        actions.setEnabled && !changing ? { permissionId: permit.requestId, revision } : null,
      async select(
        requester: TeamScope,
        row: ExtensionRow,
        request: RequestContext,
        choice: Selection,
      ) {
        const set = actions.setEnabled
        if (!set || !matchesRequest(request)) throw new HttpError(404, 'extension_control_missing')
        const status = await reader.read(requester, row)
        if (!status?.installed || status.runtime === 'unverified')
          throw new HttpError(409, 'extension_state_unknown')
        await assertPermission(owner, target, permit, choice.selected ? 'run' : 'manage')
        await ctx.identity.requireOwnerView(request.request, request.url)
        if (
          lifetime.signal.aborted ||
          changing ||
          choice.revision !== revision ||
          status.selected === choice.selected
        )
          throw new HttpError(409, 'extension_choice_changed')
        changing = true
        invalidate()
        try {
          await set(choice.selected)
        } finally {
          changing = false
          if (!lifetime.signal.aborted) invalidate()
        }
      },
      async dispatch(requester: TeamScope, row: ExtensionRow, request: RequestContext) {
        const handler = request.request.method === 'GET' ? actions.entry?.open : actions.entry?.call
        if (!handler || !matchesRequest(request))
          throw new HttpError(404, 'extension_entry_missing')
        const admission = generation.signal
        const status = await reader.read(requester, row)
        await ctx.identity.requireOwnerView(request.request, request.url)
        if (changing || admission.aborted || !status?.selected || status.runtime !== 'running')
          throw new HttpError(409, 'extension_not_enabled')
        return handler(request, requester)
      },
      async read(requester: TeamScope, row: ExtensionRow): Promise<Observation> {
        if (
          changing ||
          requester.userId !== owner.userId ||
          requester.workspace.id !== owner.workspace.id ||
          row.team_id !== target.teamId ||
          row.version_id !== permit.versionId ||
          row.node_id !== permit.nodeId ||
          row.environment_id !== target.environmentId ||
          row.artifact_digest !== target.digest
        )
          return null
        return current()
      },
    }
    readers.set(target.resourceId, reader)
    previous?.dispose()
    source.closed.addEventListener('abort', dispose, { once: true, signal: lifetime.signal })
    source.onChange(invalidate, lifetime.signal)
    announce()
    return dispose
  }
  return {
    register,
    async detail(owner: TeamScope, row: ExtensionRow, permissionId: string | undefined) {
      const reader = readers.get(row.id)
      if (!reader || reader.permissionId !== permissionId)
        return { status: null, entry: null, control: null }
      const status = await reader.read(owner, row)
      if (readers.get(row.id) !== reader) return { status: null, entry: null, control: null }
      const entry = status?.selected && status.runtime === 'running' ? reader.entry : null
      const control = status?.installed && status.runtime !== 'unverified' ? reader.control() : null
      return { status, entry, control }
    },
    async select(owner: TeamScope, row: ExtensionRow, request: RequestContext, choice: Selection) {
      const reader = readers.get(row.id)
      if (!reader) throw new HttpError(404, 'extension_control_missing')
      await reader.select(owner, row, request, choice)
    },
    dispatch(owner: TeamScope, row: ExtensionRow, request: RequestContext) {
      const reader = readers.get(row.id)
      if (!reader) throw new HttpError(404, 'extension_entry_missing')
      return reader.dispatch(owner, row, request)
    },
    read: (owner: TeamScope, row: ExtensionRow) => readers.get(row.id)?.read(owner, row) ?? null,
  }
}
