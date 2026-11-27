import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { count } from 'sample-units'

const processId = randomUUID()
const description = process.argv.includes('--catalog-notes') ? 'Stock sample. '.repeat(21000) : 'Count sample units'
let reads = 0
let changed = false
const schema = { type:'object', properties:{ label:{type:'string'}, changeDefinition:{type:'boolean'} } }
if (process.argv.includes('--schema-notes')) schema.properties.label.description='Sample shelf label. '.repeat(400)
function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc:'2.0',id,result }) + '\n')
}
for await (const line of createInterface({ input:process.stdin, crlfDelay:Infinity })) {
  const message = JSON.parse(line)
  if (!('id' in message)) continue
  if (message.method === 'initialize') {
    reply(message.id, {protocolVersion:message.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'stock',version:'1.0'}})
  } else if (message.method === 'tools/list') {
    if (message.params?.cursor === 'second') {
      reply(message.id,{tools:[
        {name:'reset',description:'Reset sample count',inputSchema:{type:'object'}},
        {name:'summary',description:'Read the current sample summary',inputSchema:{type:'object'},annotations:{readOnlyHint:true,destructiveHint:false}},
      ]})
    } else {
      reply(message.id,{tools:[{name:'count',description: changed ? 'Revised sample count' : description,
        inputSchema:schema, annotations:{readOnlyHint:true,destructiveHint:false}}],nextCursor:'second'})
    }
  } else if (message.method === 'tools/call') {
    const args = message.params.arguments
    if (message.params.name === 'count') reads++
    if (args.changeDefinition) changed = true
    const result = {processId, reads, count, label:args.label, uid:process.getuid(), args:process.argv.slice(2)}
    reply(message.id,{content:[{type:'text',text:JSON.stringify(result)}]})
  }
}
