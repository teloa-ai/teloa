'use strict'
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')

const limit = 2 * 1024 * 1024
let child
let stopped = false
function stop() {
  if (stopped) return
  stopped = true
  child?.kill('SIGKILL')
  process.exit(1)
}
function write(stream, value) {
  const line = JSON.stringify(value) + '\n'
  if (Buffer.byteLength(line) > limit || stream.writableLength > 4 * limit) return stop()
  stream.write(line)
}
function read(stream, receive) {
  // Limit unfinished lines too. readline alone can buffer input without a newline indefinitely.
  let buffered = 0
  stream.on('data', (chunk) => {
    let start = 0
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start)
      buffered += (end === -1 ? chunk.length : end) - start
      if (buffered > limit) return stop()
      if (end === -1) break
      buffered = 0
      start = end + 1
    }
  })
  createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line) => {
    try {
      receive(JSON.parse(line))
    } catch {
      stop()
    }
  })
  stream.on('error', stop)
}
function start(config) {
  child = spawn('/usr/local/bin/node', ['/bundle/' + config.entry, ...config.args], {
    cwd: '/work',
    env: {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      HOME: '/work',
      TMPDIR: '/tmp',
      LANG: 'C.UTF-8',
      ...config.environment,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.on('error', stop)
  child.on('exit', stop)
  child.stdin.on('error', stop)
  read(child.stdout, (message) => write(process.stdout, { kind: 'message', message }))
  let stderrBytes = 0
  child.stderr.on('data', (chunk) => {
    stderrBytes += chunk.length
    if (stderrBytes > limit) stop()
  })
  child.on('spawn', () => write(process.stdout, { kind: 'ready' }))
}
process.stdout.on('error', stop)
process.stdin.on('end', stop)
read(process.stdin, (frame) => {
  if (!child && frame.kind === 'init') return start(frame)
  if (child && frame.kind === 'message') return write(child.stdin, frame.message)
  stop()
})
