import { Console } from 'node:console'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

// This module only runs inside the per-invocation container. Keep application logs out of its protocol stream.
const output = process.stdout.write.bind(process.stdout)
global.console = new Console({ stdout: process.stderr, stderr: process.stderr })
let started = false
let finished = false
let next = 0
let pending

function emit(frame) {
  const line = JSON.stringify(frame)
  if (Buffer.byteLength(line) > 2 * 1024 * 1024) throw Error('skill_message_too_large')
  output(line + '\n')
}
// Reject values that JSON.stringify would silently change (e.g. Infinity in a calculation).
function checkJson(value, limit) {
  let nodes = 0
  function visit(item, depth) {
    if (++nodes > 32768 || depth > 32) throw Error('skill_value_too_large')
    if (
      item === null ||
      typeof item === 'boolean' ||
      typeof item === 'string' ||
      Number.isFinite(item)
    )
      return
    if (
      !item ||
      typeof item !== 'object' ||
      (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))
    )
      throw Error('skill_value_unavailable')
    for (const part of Object.values(item)) visit(part, depth + 1)
  }
  visit(value, 0)
  if (Buffer.byteLength(JSON.stringify(value)) > limit) throw Error('skill_value_too_large')
}
function fail() {
  if (finished) return
  finished = true
  emit({ kind: 'failed' })
}
function callApplication(application, operation, parameters) {
  if (finished || pending) throw Error('skill_call_unavailable')
  checkJson(parameters, 64 * 1024)
  const id = ++next
  return new Promise((resolve, reject) => {
    pending = { id, resolve }
    try {
      emit({ kind: 'application', id, application, operation, parameters })
    } catch (error) {
      pending = undefined
      reject(error)
    }
  })
}
async function start(input) {
  // The host supplies the verified manifest entry in this invocation's read-only bundle.
  // eslint-disable-next-line teloa/import-boundaries -- This loader runs inside the isolated container, with no repository packages mounted.
  const script = await import(pathToFileURL(join(import.meta.dirname, process.argv[2])).href)
  const value = await script.default(input, Object.freeze({ callApplication }))
  if (pending) throw Error('skill_result_unavailable')
  checkJson(value, 256 * 1024)
  emit({ kind: 'result', value })
  finished = true
}
// The parent container bootstrap already bounds each line and only forwards parsed JSON.
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  try {
    const frame = JSON.parse(line)
    if (frame.kind === 'start' && !started) {
      started = true
      void start(frame.input).catch(fail)
    } else if (frame.kind === 'application-result' && pending && frame.id === pending.id) {
      const active = pending
      pending = undefined
      active.resolve(frame.value)
    } else fail()
  } catch {
    fail()
  }
})
process.stdin.on('end', () => process.exit(0))
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
