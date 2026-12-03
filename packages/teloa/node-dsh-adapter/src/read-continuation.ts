import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { inspectionSchemas, shellDetailPage } from '@teloa/protocol'
import {
  contextPayloadLimit,
  nativeShellSource,
  nativeInputCheckpoint,
  type ChatDriver,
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
    { context: { sessionId, view, query } },
    directory,
    signal,
  )
  const parsed = inspectionSchemas[view].safeParse(snapshot)
  return parsed.success ? parsed.data : null
}

async function inspectNative(
  home: string,
  config: object,
  workspace: string,
  signal: AbortSignal,
): Promise<unknown> {
  const cwd = await realpath(workspace).catch(() => null)
  if (cwd !== workspace) return null
  const dir = await mkdtemp(join(tmpdir(), 'teloa-inspect-session-'))
  try {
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
                  ...(['panel', 'plugin'].includes((config.context as { view: string }).view)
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
    const { stdout } = await run(
      process.execPath,
      [bin, '--profile', 'headless', '--patch', patch],
      {
        cwd,
        signal,
        timeout: 9000,
        // The read-only child must stop before the platform's response deadline.
        // DSH can keep running to dispose plugins after receiving SIGTERM.
        killSignal: 'SIGKILL',
        maxBuffer: 'context' in config ? contextPayloadLimit + 1024 : 64 * 1024,
        env: {
          PATH: process.env.PATH,
          DSH_HOME: home,
          DSH_TELEMETRY_DISABLED: '1',
          ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
        },
      },
    )
    return JSON.parse(stdout.trim())
  } catch (error) {
    signal.throwIfAborted()
    if (
      'context' in config &&
      (error as NodeJS.ErrnoException)?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    )
      throw Error('context_too_large', { cause: error })
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
