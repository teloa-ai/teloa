import { parseArgs } from 'node:util'
import { localSkillReceipt, publicIdentity } from '@teloa/protocol/node'
import { SkillReceiptStore } from './skill-receipts.ts'
import { listenForSkillReceipts } from './receipt-listener.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { state: { type: 'string' }, 'socket-dir': { type: 'string' } },
})
if (positionals.length !== 1 || !values.state)
  throw Error('Use identity --state <private executor directory>')
if (positionals[0] === 'identity' && !values['socket-dir']) {
  const receipts = new SkillReceiptStore(values.state)
  try {
    console.log(JSON.stringify({ executorKey: publicIdentity(receipts.key) }))
  } finally {
    receipts.close()
  }
} else if (positionals[0] === 'serve-receipts' && values['socket-dir']) {
  if (process.stdin.isTTY) throw Error('Supply the platform registration receipt on standard input')
  const contents: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > localSkillReceipt.requestBytes) throw Error('Registration receipt too large')
    contents.push(chunk)
  }
  const pin = JSON.parse(Buffer.concat(contents).toString('utf8')) as unknown
  const listener = await listenForSkillReceipts(values.state, values['socket-dir'], pin)
  console.log(JSON.stringify({ ready: true }))
  const stop = () => {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    void listener.close()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} else {
  throw Error(
    'Use identity, or serve-receipts --state <private directory> --socket-dir <shared directory>',
  )
}
