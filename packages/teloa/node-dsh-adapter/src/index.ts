import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { connectMaterialTools, materialToolNames } from './material-tools.ts'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type { ChatDriver, TurnUsage } from '@teloa/protocol/node'

export interface DshOptions {
  home: string
  workspace: string
  modelKey: () => Promise<string>
  allowedTools?: readonly string[]
}
type Fragment = { sessionId: string; text: string; reset: boolean }

async function lines(stream: Readable, handle: (value: Record<string, unknown>) => void) {
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    const value: unknown = JSON.parse(line)
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid DSH output')
    handle(value as Record<string, unknown>)
  }
}

/** One headless process owns one native turn. The Node persists its emitted session id. */
export function createDshDriver(options: DshOptions): ChatDriver {
  return async (turn) => {
    turn.signal.throwIfAborted()
    const workspace = await realpath(options.workspace)
    await mkdir(options.home, { recursive: true, mode: 0o700 })
    const home = await realpath(options.home)
    const model = turn.model,
      custom = model?.provider === 'openai-compatible'
    const key = model
      ? model.secret.mode === 'value'
        ? model.secret.value
        : ''
      : await options.modelKey()
    if ((!custom && !key?.trim()) || (custom && !model.url))
      throw new Error('Model configuration incomplete')
    const temp = await mkdtemp(join(home, 'teloa-turn-'))
    try {
      const patch = join(temp, 'adapter.patch.yml')
      await writeFile(
        patch,
        JSON.stringify([
          // The platform owns auxiliary title generation and its accounting (B6-D06).
          { id: 'session-title-llm', disabled: true },
          ...(custom
            ? [
                {
                  id: 'llm-pi-ai',
                  config: {
                    providers: {
                      'teloa-configured': {
                        api: 'openai-completions',
                        baseURL: model.url,
                        apiKeyEnv: 'TELOA_TEAM_MODEL_KEY',
                        ...(key ? {} : { headers: { Authorization: null } }),
                        models: [{ id: model.name }],
                      },
                    },
                  },
                },
                {
                  id: 'agent-default-model',
                  config: { provider: 'teloa-configured', model: model.name },
                },
              ]
            : model && model.name !== 'default'
              ? [
                  {
                    id: 'agent-default-model',
                    config: { provider: 'deepseek-official', model: model.name },
                  },
                ]
              : []),
          {
            insert: [
              {
                id: 'teloa-execution-stream',
                name: fileURLToPath(new URL('./stream-plugin.js', import.meta.url)),
                config: {
                  allowedTools: [
                    ...(options.allowedTools ?? []),
                    ...(turn.materials ? materialToolNames(turn.materials.canEdit) : []),
                  ],
                  ...(turn.materials ? { materialTools: { canEdit: turn.materials.canEdit } } : {}),
                  ...(turn.maxOutputTokens ? { maxOutputTokens: turn.maxOutputTokens } : {}),
                },
              },
            ],
          },
        ]),
        { mode: 0o600 },
      )
      const bin = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/lib/bin.js'))
      const args = [bin, '--profile', 'headless', '--patch', patch, '--json']
      if (turn.nativeSessionId) args.push('--session-id', turn.nativeSessionId)
      args.push('-')
      const child = spawn(process.execPath, args, {
        cwd: workspace,
        env: {
          PATH: process.env.PATH,
          DSH_HOME: home,
          DSH_TELEMETRY_DISABLED: '1',
          // The pinned SDK requires a nonempty constructor key. Its null header override omits
          // Authorization on the wire for a route explicitly configured without a credential.
          ...(custom
            ? { TELOA_TEAM_MODEL_KEY: key || 'unused-by-keyless-provider' }
            : { DEEPSEEK_API_KEY: key }),
          ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
        },
        stdio: ['pipe', 'pipe', 'pipe', 'pipe', ...(turn.materials ? ['ipc' as const] : [])],
      })
      const exited = once(child, 'close')
      let killTimer: NodeJS.Timeout | undefined
      function interrupt() {
        if (child.exitCode !== null || child.signalCode !== null) return
        child.kill('SIGTERM')
        killTimer ??= setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        }, 3000).unref()
      }
      const closeMaterialTools = turn.materials
        ? connectMaterialTools(child, turn.materials)
        : undefined
      turn.signal.addEventListener('abort', interrupt, { once: true })
      if (turn.signal.aborted) interrupt()
      let root: string | undefined,
        finalText: string | undefined,
        reportedError = false
      let sawStep = false,
        completeUsage = true
      const used: TurnUsage = { input: 0, output: 0 }
      const waiting: Fragment[] = []
      let waitingSize = 0
      let sawStderr = false
      child.stderr!.on('data', () => {
        sawStderr = true
      })
      child.stdin!.on('error', () => {})
      child.stdin!.end(turn.text)
      try {
        const [status] = await Promise.all([
          exited,
          lines(child.stdout!, (value) => {
            if (value.type === 'session') {
              if (
                typeof value.sessionId !== 'string' ||
                !value.sessionId ||
                value.sessionId.length > 256 ||
                (turn.nativeSessionId && value.sessionId !== turn.nativeSessionId) ||
                (root && root !== value.sessionId)
              )
                throw new Error('DSH native session mismatch')
              root = value.sessionId
              turn.onSession(root)
              for (const part of waiting)
                if (part.sessionId === root) turn.onText(part.text, part.reset)
              waiting.length = 0
            } else if (value.type === 'status' && value.phase === 'step_end') {
              sawStep = true
              const u = value.usage
              if (
                u &&
                typeof u === 'object' &&
                'inputTokens' in u &&
                typeof u.inputTokens === 'number' &&
                Number.isSafeInteger(u.inputTokens) &&
                u.inputTokens >= 0 &&
                'outputTokens' in u &&
                typeof u.outputTokens === 'number' &&
                Number.isSafeInteger(u.outputTokens) &&
                u.outputTokens >= 0
              ) {
                const cached = 'cacheReadTokens' in u ? u.cacheReadTokens : 0
                const written = 'cacheWriteTokens' in u ? u.cacheWriteTokens : 0
                if (
                  typeof cached !== 'number' ||
                  !Number.isSafeInteger(cached) ||
                  cached < 0 ||
                  typeof written !== 'number' ||
                  !Number.isSafeInteger(written) ||
                  written < 0 ||
                  u.inputTokens + cached + written + u.outputTokens === 0
                ) {
                  // Both pinned adapters can synthesize an all-zero step when the provider omitted usage.
                  completeUsage = false
                  return
                }
                if (cached) used.cacheRead = (used.cacheRead ?? 0) + cached
                if (written) used.cacheWrite = (used.cacheWrite ?? 0) + written
                used.input += u.inputTokens + cached + written
                used.output += u.outputTokens
              } else completeUsage = false
            } else if (value.type === 'final' && typeof value.text === 'string')
              finalText = value.text
            else if (value.type === 'error') reportedError = true
          }),
          lines(child.stdio[3] as Readable, (value) => {
            if (
              typeof value.sessionId !== 'string' ||
              typeof value.text !== 'string' ||
              typeof value.reset !== 'boolean'
            )
              throw new Error('Invalid DSH stream fragment')
            if (root === value.sessionId) turn.onText(value.text, value.reset)
            else if (!root && waitingSize < 128 * 1024) {
              waiting.push({ sessionId: value.sessionId, text: value.text, reset: value.reset })
              waitingSize += Buffer.byteLength(value.text) + 64
            }
          }),
        ])
        if (sawStep && completeUsage) turn.onUsage?.(used)
        turn.signal.throwIfAborted()
        if (status[0] !== 0 || reportedError || !root || finalText === undefined)
          throw new Error(
            sawStderr
              ? 'DSH turn failed with runtime diagnostics'
              : 'DSH turn did not commit a reply',
          )
        return finalText
      } finally {
        closeMaterialTools?.()
        turn.signal.removeEventListener('abort', interrupt)
        interrupt()
        await exited.catch(() => {})
        if (killTimer) clearTimeout(killTimer)
      }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
}
