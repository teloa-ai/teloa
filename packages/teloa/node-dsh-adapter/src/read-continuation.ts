import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  loadOptionalPatches,
  PROFILE_PATCH_FILENAME,
  readProfileManifest,
  resolveProfileDir,
} from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { inspectionSchemas, shellDetailPage } from '@teloa/protocol'
import {
  contextPayloadLimit,
  nativeShellSource,
  nativeInputCheckpoint,
  type ChatDriver,
  type NativeInputCheckpoint,
  type NativeShellSource,
  type ContextView,
  type ContextPluginRead,
} from '@teloa/protocol/node'

const run = promisify(execFile)
type Request = Parameters<NonNullable<ChatDriver['inspectContinuation']>>[0]
export async function readContinuation(home: string, { anchor, workspace, signal }: Request) {
  signal.throwIfAborted()
  if (!nativeInputCheckpoint.safeParse(anchor).success) return null
  const result = await inspectNative(home, { anchor }, workspace, signal)
  return result &&
    typeof result === 'object' &&
    'continuation' in result &&
    typeof result.continuation === 'string' &&
    /^[a-f0-9]{64}$/u.test(result.continuation)
    ? result.continuation
    : null
}

export async function readShellDetail(
  home: string,
  { source, workspace, offset, signal }: Parameters<NonNullable<ChatDriver['readShellDetail']>>[0],
) {
  signal.throwIfAborted()
  if (!nativeShellSource.safeParse(source).success) return null
  const result = await inspectNative(home, { source, offset }, workspace, signal)
  const page = shellDetailPage.safeParse(
    result && typeof result === 'object' && 'page' in result && result.page,
  )
  return page.success ? page.data : null
}

export async function readContext(
  home: string,
  defaultWorkspace: string,
  {
    sessionId,
    workspace,
    view,
    query,
    signal,
  }: Parameters<NonNullable<ChatDriver['inspectContext']>>[0],
) {
  const directory = workspace ?? (await realpath(defaultWorkspace).catch(() => null))
  if (!directory) return null
  const snapshot = await inspectNative(
    home,
    { context: { sessionId, view, ...(query && { query }) } },
    directory,
    signal,
  )
  const parsed = inspectionSchemas[view].safeParse(snapshot)
  return parsed.success ? parsed.data : null
}

function usesStockHeadlessProfile(home: string) {
  try {
    const dir = resolveProfileDir('headless', home)
    const manifest = readProfileManifest('teloa', dir)
    const bundles = manifest.dsh?.profile?.bundles
    const stock = PROFILE_TEMPLATES.headless!.bundles
    return (
      bundles?.length === stock.length &&
      stock.every((bundle, index) => bundles[index] === bundle) &&
      !Object.keys(manifest.dependencies ?? {}).length &&
      !existsSync(join(dir, 'node_modules')) &&
      !loadOptionalPatches('teloa', join(dir, PROFILE_PATCH_FILENAME))?.length &&
      !loadOptionalPatches('teloa', join(home, PROFILE_PATCH_FILENAME))?.length
    )
  } catch {
    // The full launcher owns custom configuration, setup and its diagnostics.
    return false
  }
}

async function inspectNative(
  home: string,
  config:
    | { anchor: NativeInputCheckpoint }
    | { source: NativeShellSource; offset: number }
    | { context: { sessionId: string; view: ContextView; query?: ContextPluginRead } },
  workspace: string,
  signal: AbortSignal,
): Promise<unknown> {
  const cwd = await realpath(workspace).catch(() => null)
  if (cwd !== workspace) return null
  const deadline = performance.now() + 9000
  const read = async (args: string[], maxBuffer: number) => {
    const { stdout } = await run(process.execPath, args, {
      cwd,
      signal,
      timeout: Math.max(1, Math.ceil(deadline - performance.now())),
      // Finish before the platform deadline even if a plugin delays disposal after SIGTERM.
      killSignal: 'SIGKILL',
      maxBuffer,
      env: {
        PATH: process.env.PATH,
        DSH_HOME: home,
        DSH_TELEMETRY_DISABLED: '1',
        ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
      },
    })
    return JSON.parse(stdout.trim()) as unknown
  }
  let dir: string | undefined
  try {
    if (
      'context' in config &&
      config.context.view === 'metrics' &&
      usesStockHeadlessProfile(home)
    ) {
      const reader = fileURLToPath(new URL('./native-metrics.js', import.meta.url))
      try {
        return await read([reader, home, config.context.sessionId], 64 * 1024)
      } catch (error) {
        signal.throwIfAborted()
        // Let the full profile handle logs the projection-only reader could not replay.
        if ((error as { code?: unknown }).code !== 1) throw error
      }
    }
    dir = await mkdtemp(join(tmpdir(), 'teloa-inspect-session-'))
    const patch = join(dir, 'inspection.patch.yml')
    await writeFile(
      patch,
      JSON.stringify([
        { id: 'headless-runner', disabled: true },
        { id: 'session-title-llm', disabled: true },
        {
          insert: [
            ...('context' in config
              ? [
                  {
                    id: 'teloa-inspection-stats',
                    name: fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-session-stats')),
                  },
                  ...(['panel', 'plugin'].includes(config.context.view)
                    ? [
                        {
                          id: 'teloa-inspection-plugin-reader',
                          name: fileURLToPath(
                            new URL('./context-plugin-reader.js', import.meta.url),
                          ),
                        },
                      ]
                    : []),
                  {
                    id: 'teloa-inspection-context',
                    name: fileURLToPath(import.meta.resolve('dsh-context')),
                  },
                ]
              : []),
            {
              id: 'teloa-continuation-inspector',
              name: fileURLToPath(new URL('./continuation-inspector.js', import.meta.url)),
              config,
            },
          ],
        },
      ]),
      { mode: 0o600 },
    )
    const bin = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/lib/bin.js'))
    return await read(
      [bin, '--profile', 'headless', '--patch', patch],
      'context' in config ? contextPayloadLimit + 1024 : 64 * 1024,
    )
  } catch (error) {
    signal.throwIfAborted()
    if (
      'context' in config &&
      (error as NodeJS.ErrnoException)?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    )
      throw Error('context_too_large', { cause: error })
    return null
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}
