import { spawn } from 'node:child_process'
import type { EmbeddingEngine, EmbeddingKind } from './service.ts'
import type { WorkerConfig } from './inference.ts'

const maxLineBytes = 1024 * 1024

/**
 * 启动平台本机推理子进程，只传入运行所需的环境变量。子进程确认就绪后通过标准输入输出逐行收发请求。
 * 格式错、错误类别、进程退出或截止时间到都拒绝，由调用方回收进程。
 */
export async function startWorkerEngine(options: {
  workerPath: string
  config: WorkerConfig
  cwd: string
  signal: AbortSignal
}): Promise<EmbeddingEngine> {
  options.signal.throwIfAborted()
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'HOME',
    'USERPROFILE',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LC_ALL',
    'TZ',
    'SYSTEMROOT',
    'WINDIR',
  ])
    if (process.env[key]) env[key] = process.env[key]
  const handle = spawn(process.execPath, [options.workerPath, JSON.stringify(options.config)], {
    cwd: options.cwd,
    env,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let exited = false
  const done = new Promise<void>((resolve) => {
    handle.once('error', () => {})
    handle.once('close', () => {
      exited = true
      resolve()
    })
  })
  const waiters: ((line: string | undefined) => void)[] = []
  const lines: string[] = []
  let buffer = ''
  let broken = false
  const push = (line: string | undefined) => {
    const waiter = waiters.shift()
    if (waiter) waiter(line)
    else if (line !== undefined) lines.push(line)
  }
  handle.stdout!.setEncoding('utf8')
  handle.stdout!.on('data', (chunk: string) => {
    buffer += chunk
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      push(buffer.slice(0, end))
      buffer = buffer.slice(end + 1)
    }
    if (buffer.length > maxLineBytes) {
      broken = true
      buffer = ''
      handle.kill('SIGKILL')
    }
  })
  void done.then(() => {
    while (waiters.length) push(undefined)
  })
  handle.stdin!.on('error', () => {})
  const next = (signal: AbortSignal) =>
    new Promise<string>((resolve, reject) => {
      signal.throwIfAborted()
      if (lines.length) {
        resolve(lines.shift()!)
        return
      }
      if (exited || broken) {
        reject(new Error('推理进程已退出。'))
        return
      }
      const abort = () => {
        const index = waiters.indexOf(waiter)
        if (index >= 0) waiters.splice(index, 1)
        reject(signal.reason)
      }
      const waiter = (line: string | undefined) => {
        signal.removeEventListener('abort', abort)
        if (line === undefined) reject(new Error('推理进程已退出。'))
        else resolve(line)
      }
      signal.addEventListener('abort', abort, { once: true })
      waiters.push(waiter)
    })
  const close = async () => {
    handle.stdin?.end()
    handle.kill('SIGKILL')
    await done
  }
  try {
    const ready = JSON.parse(await next(options.signal)) as unknown
    if (
      typeof ready !== 'object' ||
      ready === null ||
      (ready as { ready?: unknown }).ready !== true
    )
      throw new Error('推理进程就绪帧格式不正确。')
  } catch (error) {
    await close()
    if (options.signal.aborted) throw options.signal.reason
    throw error instanceof SyntaxError ? new Error('推理进程就绪帧格式不正确。') : error
  }
  let sequence = 0
  const dimensions = options.config.dimensions
  return {
    exited: done,
    close,
    async embed(kind: EmbeddingKind, texts: string[], signal: AbortSignal) {
      const id = ++sequence
      handle.stdin!.write(JSON.stringify({ id, kind, texts }) + '\n')
      const response = JSON.parse(await next(signal)) as {
        id?: unknown
        vectors?: unknown
        truncated?: unknown
        error?: unknown
      }
      if (response.id !== id) throw new Error('推理响应与请求不对应。')
      if (response.error !== undefined) throw new Error('推理进程报告失败。')
      if (typeof response.vectors !== 'string' || !Number.isSafeInteger(response.truncated))
        throw new Error('推理响应格式不正确。')
      const bytes = Buffer.from(response.vectors, 'base64')
      if (bytes.byteLength !== texts.length * dimensions * 4)
        throw new Error('推理响应向量长度不符。')
      const flat = new Float32Array(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      )
      return {
        vectors: texts.map((_, index) => flat.slice(index * dimensions, (index + 1) * dimensions)),
        truncated: response.truncated as number,
      }
    },
  }
}
