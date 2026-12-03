import { constants } from 'node:fs'
import { access, opendir, realpath, stat } from 'node:fs/promises'
import { homedir, hostname, userInfo } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { WebSocket } from 'ws'
import { availableShells } from './terminals/shells.ts'
import {
  environmentProfile,
  type DirectoryEntry,
  type EnvironmentDirectory,
  type EnvironmentProfile,
} from '@teloa/protocol'
import {
  controlLimit,
  encodeControl,
  type DirectoryRequest,
  type DirectoryResult,
} from '@teloa/protocol/node'

export interface NodeWorkspaceOptions {
  directory: string
  kind: EnvironmentProfile['kind']
  name?: string
  platformHost?: boolean
  desktopLauncher?: import('./desktop-open.ts').DesktopLauncher | false
}
export class NodeWorkspace {
  private reading = 0
  constructor(private readonly options: NodeWorkspaceOptions) {}
  async resolvePath(input: string | null) {
    const requested = input ?? this.options.directory
    const expanded =
      requested === '~'
        ? homedir()
        : requested.startsWith('~/')
          ? resolve(homedir(), requested.slice(2))
          : requested
    return realpath(resolve(this.options.directory, expanded))
  }
  async directoryPath(input: string | null) {
    const path = await this.resolvePath(input)
    if (!(await stat(path)).isDirectory()) throw new Error('directory_unavailable')
    await access(path, constants.R_OK | constants.X_OK)
    return path
  }
  async requireDirectory(path: string) {
    const verified = await this.directoryPath(path).catch(() => null)
    if (verified !== path) throw new Error('directory_unavailable')
  }
  async profile(terminal = false) {
    return environmentProfile.parse({
      name: this.options.name || hostname(),
      kind: this.options.kind,
      account: userInfo().username,
      directory: await this.directoryPath(null),
      platformHost: this.options.platformHost ?? false,
      ...(terminal ? { shells: await availableShells() } : {}),
    })
  }
  private async list(request: DirectoryRequest): Promise<EnvironmentDirectory> {
    const path = await this.directoryPath(request.path),
      parent = dirname(path)
    const result: EnvironmentDirectory = {
      path,
      parent: path === parent ? null : parent,
      entries: [],
      next: null,
    }
    if (!request.entries) return result
    // Keep just one sorted page and one lookahead even for directories with many entries.
    const entries: DirectoryEntry[] = []
    for await (const item of await opendir(path)) {
      if (request.after !== null && item.name <= request.after) continue
      const index = entries.findIndex((entry) => entry.name > item.name)
      if (index === -1 && entries.length === 33) continue
      entries.splice(index === -1 ? entries.length : index, 0, {
        name: item.name,
        path: resolve(path, item.name),
        kind: item.isDirectory()
          ? 'directory'
          : item.isFile()
            ? 'file'
            : item.isSymbolicLink()
              ? 'link'
              : 'other',
      })
      if (entries.length > 33) entries.pop()
    }
    result.entries = entries.slice(0, 32)
    if (entries.length > 32) result.next = result.entries.at(-1)!.name
    while (Buffer.byteLength(JSON.stringify(result)) > controlLimit - 1024) {
      if (result.entries.length <= 1) throw new Error('directory_unavailable')
      result.entries.pop()
      result.next = result.entries.at(-1)!.name
    }
    return result
  }
  async respond(
    socket: WebSocket,
    request: DirectoryRequest,
    search?: import('@teloa/protocol/node').ChatDriver['searchWorkspaceReferences'],
  ) {
    let result: DirectoryResult['result']
    if (this.reading >= 8) result = { error: 'directory_busy' }
    else {
      this.reading++
      try {
        if (request.referenceQuery === undefined) result = await this.list(request)
        else {
          if (!search || !request.entries || !request.path || request.after !== null)
            throw Error('invalid_reference_query')
          await this.requireDirectory(request.path)
          const entries = await search(
            request.path,
            request.referenceQuery,
            AbortSignal.timeout(12000),
          )
          result = {
            path: request.path,
            parent: null,
            next: null,
            entries: entries.map((row) => ({ ...row, name: basename(row.path) })),
          }
          while (
            Buffer.byteLength(JSON.stringify(result)) > controlLimit - 1024 &&
            result.entries.length
          )
            result.entries.pop()
        }
      } catch {
        result = { error: 'directory_unavailable' }
      } finally {
        this.reading--
      }
    }
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= controlLimit * 8) {
      socket.send(encodeControl({ type: 'directoryResult', id: request.id, result }), (error) => {
        if (error) socket.terminate()
      })
    }
  }
}
