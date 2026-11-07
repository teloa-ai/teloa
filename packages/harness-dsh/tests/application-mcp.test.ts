import test from 'node:test'
import assert from 'node:assert/strict'
import {boundedApplicationMcpResponse,validateApplicationMcpArguments} from '../src/application-mcp.ts'
import {applicationMcpTool} from './fixtures/application-mcp-server.ts'

test('同名 Schema 标识的不同身份分别校验，嵌套参数和类型错误不被默认值修复',()=>{
 const base={...applicationMcpTool(),hash:'a'.repeat(64),revision:1,available:true},schema=(tenant:string)=>({$id:'https://schemas.example/search',type:'object',properties:{tenant:{type:'string',const:tenant}},required:['tenant'],additionalProperties:false})
 const a={...base,inputSchema:schema('a')},b={...base,inputSchema:schema('b')}
 for(let i=0;i<2;i++){validateApplicationMcpArguments(a,{tenant:'a'});validateApplicationMcpArguments(b,{tenant:'b'});assert.throws(()=>validateApplicationMcpArguments(b,{tenant:'a'}),{code:'teloa/invalid-input'});assert.throws(()=>validateApplicationMcpArguments(a,{tenant:'b'}),{code:'teloa/invalid-input'})}
 validateApplicationMcpArguments(base,{tenant:'security',filter:{severity:'high'},ids:['one']})
 for(const args of [{tenant:'security',filter:{severity:'other'}},{tenant:'security',filter:{severity:'high'},ids:[1]},{tenant:'security',filter:{severity:'high'},extra:true}])assert.throws(()=>validateApplicationMcpArguments(base,args),{code:'teloa/invalid-input'})
})

test('SSE 长连接按实际帧限制，跨块 LF、CRLF 和 CR 不累计正常通知的总长度',async()=>{
 for(const ending of ['\n','\r\n','\r']){
  const frame='data: '+ 'x'.repeat(180000)+ending+ending,bytes=new TextEncoder().encode(frame.repeat(13));let offset=0
  const response=new Response(new ReadableStream<Uint8Array>({pull(controller){if(offset===bytes.length){controller.close();return}const next=Math.min(bytes.length,offset+17999);controller.enqueue(bytes.slice(offset,next));offset=next}}))
  assert.equal((await boundedApplicationMcpResponse(response,true).arrayBuffer()).byteLength,bytes.length)
 }
})

test('过大 SSE 帧即使同块内紧跟空行也拒绝；普通协议响应同样有总量上限',async()=>{
 for(const ending of ['\n\n','\r\n\r\n'])await assert.rejects(boundedApplicationMcpResponse(new Response('data: '+'x'.repeat(1024*1024)+ending),true).text(),{code:'teloa/dependency-unavailable'})
 await assert.rejects(boundedApplicationMcpResponse(new Response('x'.repeat(2*1024*1024+1)),false).text(),{code:'teloa/dependency-unavailable'})
 assert.equal(await boundedApplicationMcpResponse(new Response('{"result":[]}'),false).text(),'{"result":[]}')
})
