const { accessSync, constants, existsSync, readFileSync, writeFileSync } = require('node:fs')
const { networkInterfaces } = require('node:os')
const { createInterface } = require('node:readline')

// Runs inside the same disposable environment as a managed tool.
createInterface({ input: process.stdin }).once('line', (line) => {
  const { challenge } = JSON.parse(line)
  writeFileSync('result.txt', challenge, { flag: 'wx' })
  let inputWritable = true
  try {
    accessSync('/bundle/input.txt', constants.W_OK)
  } catch {
    inputWritable = false
  }
  const status = readFileSync('/proc/self/status', 'utf8')
  const evidence = {
    challenge: readFileSync('result.txt', 'utf8'),
    input: readFileSync('/bundle/input.txt', 'utf8'),
    uid: process.getuid(),
    gid: process.getgid(),
    inputWritable,
    dockerSocket: existsSync('/var/run/docker.sock'),
    interfaces: Object.keys(networkInterfaces()),
    noNewPrivileges: /^NoNewPrivs:\s+1$/m.test(status),
    effectiveCapabilities: /^CapEff:\s+0+$/m.test(status) ? 'none' : 'present',
  }
  process.stdout.write(JSON.stringify(evidence) + '\n')
})
