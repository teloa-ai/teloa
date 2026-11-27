import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { nativeInputCheckpoint, type ChatDriver } from '@teloa/protocol/node'

const run = promisify(execFile)
type Request = Parameters<NonNullable<ChatDriver['inspectContinuation']>>[0]
export async function readContinuation(home: string, { anchor, workspace, signal }: Request) {
  signal.throwIfAborted()
  if (!nativeInputCheckpoint.safeParse(anchor).success) return null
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
              config: { anchor },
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
        maxBuffer: 64 * 1024,
        env: {
          PATH: process.env.PATH,
          DSH_HOME: home,
          DSH_TELEMETRY_DISABLED: '1',
          ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }),
        },
      },
    )
    const result: unknown = JSON.parse(stdout.trim())
    return result &&
      typeof result === 'object' &&
      'continuation' in result &&
      typeof result.continuation === 'string' &&
      /^[a-f0-9]{64}$/u.test(result.continuation)
      ? result.continuation
      : null
  } catch {
    signal.throwIfAborted()
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
