import { validProgramFilePath } from '@teloa/protocol'

/** Options assembled by the trusted host after checking the selected tool and its caller. */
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
    super(executionMessages[code] ?? '隔离执行器不可用。')
    this.name = 'ExecutorError'
    this.code = code
  }
}
const executionMessages: Record<string, string> = {
  'executor/invalid-input': '程序描述或输入不符合受管执行要求。',
  'executor/application-package-unavailable': '请在执行器主机准备依赖锁指定的程序包，并核对原件。',
  'executor/application-result-unconfirmed': '应用执行结果待核对。',
  'executor/undeclared-application': '此脚本没有声明所请求的应用操作。',
  'executor/skill-result-unconfirmed': '程序执行结果待核对。',
  'executor/cleanup-unverified': '本次执行的资源回收情况待核对。',
}
export const invalid = () => new ExecutorError('executor/invalid-input')
export const unavailable = () => new ExecutorError()
export const maxMessageBytes = 2 * 1024 * 1024
export function programPath(value: string): string {
  if (typeof value !== 'string' || !validProgramFilePath(value)) throw invalid()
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
