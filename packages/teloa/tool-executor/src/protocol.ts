/** 执行器内部协议；不得直接作为浏览器或模型可自由填写的执行接口。 */
export type ProgramFile = { path: string; content: Uint8Array }
export type ContainerProgram = {
  /** 由授权装配层从工作空间、主体和固定运行许可计算的摘要，不接收账号或密钥明文。 */
  isolationKey: string
  files: ProgramFile[]
  entry: string
  args: string[]
  environment: Record<string, string>
}
export type ExecutionPorts = {
  assertCurrent: () => Promise<void>
  message: (message: unknown) => void
  closed: () => void
}
export class ExecutorError extends Error {
  readonly code: string
  constructor(code = 'executor/unavailable') {
    super(
      code === 'executor/invalid-input'
        ? '执行程序描述不符合受控运行要求。'
        : '隔离执行器不可用，未回退到宿主运行。',
    )
    this.name = 'ExecutorError'
    this.code = code
  }
}
export const invalid = () => new ExecutorError('executor/invalid-input')
export const unavailable = () => new ExecutorError()
export const maxMessageBytes = 2 * 1024 * 1024
export function programPath(value: string): string {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value) > 240 ||
    !value ||
    !/^[-A-Za-z0-9_@./]+$/.test(value) ||
    value.split('/').some((part) => !part || part === '.' || part === '..') ||
    value.startsWith('.teloa-')
  )
    throw invalid()
  return value
}
export function hasControlCharacter(value: string) {
  return Array.from(value).some(
    (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
  )
}
export function environmentName(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value) ||
    /^(?:NODE_|NPM_|LD_|DYLD_|DOCKER_|TELOA_)/i.test(value) ||
    /^(?:PATH|HOME|PWD|SHELL|USER|TMPDIR|TMP|TEMP)$/i.test(value)
  )
    throw invalid()
  return value
}
