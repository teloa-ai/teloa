import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { shellDetailPage } from '@teloa/protocol'
import { nativeShellSource, nativeInputCheckpoint, type ChatDriver } from '@teloa/protocol/node'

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
        maxBuffer: 64 * 1024,
        env: {
          PATH: process.env.PATH,
          DSH_HOME: home,
          DSH_TELEMETRY_DISABLED: '1',
          ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
        },
      },
    )
    return JSON.parse(stdout.trim())
  } catch {
    signal.throwIfAborted()
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
