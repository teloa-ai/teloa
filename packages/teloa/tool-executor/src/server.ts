import { parseArgs } from 'node:util'
import { publicIdentity } from '@teloa/protocol/node'
import { SkillReceiptStore } from './skill-receipts.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { state: { type: 'string' } },
})
if (positionals.length !== 1 || positionals[0] !== 'identity' || !values.state)
  throw Error('Use identity --state <private executor directory>')
const receipts = new SkillReceiptStore(values.state)
try {
  console.log(JSON.stringify({ executorKey: publicIdentity(receipts.key) }))
} finally {
  receipts.close()
}
