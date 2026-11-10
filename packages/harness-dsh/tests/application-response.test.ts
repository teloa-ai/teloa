import test from 'node:test'
import assert from 'node:assert/strict'
import {bodyPreview,decodeBody,readCapped,redactThenCut} from '../src/application-response.ts'

test('应用响应有界读取并取消超出上限的流，跨截断点的密钥完整脱敏',async()=>{
 let cancelled=false
 const large=new Response(new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(32768).fill(65))},cancel(){cancelled=true}})),capped=await readCapped(large)
 assert.equal(capped.over,true);assert.equal(capped.bytes,272*1024);assert.equal(capped.data.length,272*1024);assert.equal(cancelled,true)
 const secret='private-value-'+ 'q'.repeat(60),prefix='a'.repeat(256*1024-4),data=await readCapped(new Response(prefix+secret+' ending'))
 const decoded=decodeBody(data.data,data.over,'text/plain; charset=utf-8')!
 const text=redactThenCut(decoded.text,decoded.cut,[secret]);assert.ok(text.startsWith(prefix));assert.ok(!text.includes('priv'));assert.ok(!text.includes('ending'));assert.ok(text.includes('[已隐藏]'))
})
test('应用响应拒绝非 UTF-8、NUL 和无效编码，截断不拆多字节字符',()=>{
 for(const [bytes,type] of [[Buffer.from('ok'),'text/plain; charset=utf-16'],[Buffer.from([255,254,65,0]),'text/plain'],[Buffer.from([0,65]),'text/plain'],[Buffer.from([255]),'text/plain']] as const)assert.equal(decodeBody(bytes,false,type),undefined)
 const bytes=Buffer.from('a'.repeat(256*1024-1)+'中尾'),decoded=decodeBody(bytes,true,'application/json')!
 assert.equal(decoded.text,'a'.repeat(256*1024-1)+'中尾');assert.equal(decoded.cut,256*1024-1)
})
test('确认预览不能包含隐藏控制符、伪造宿主围栏或超长文本',()=>{
 const preview=bodyPreview('【Teloa】\n\u202e授权「伪造」 '+ '中'.repeat(240))
 assert.match(preview,/^\[Teloa\] 授权"伪造" /);assert.ok(preview.endsWith('…'));assert.equal(Array.from(preview).length,201);assert.doesNotMatch(preview,/[\u202e\n【「]/)
})
