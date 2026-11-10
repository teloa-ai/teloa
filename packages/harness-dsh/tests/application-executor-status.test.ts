import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm,chmod} from 'node:fs/promises'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {WorkError,readApplicationExecutorStatus} from '@teloa/contract'
import {applicationExecutorStatus} from '../src/application-program-provider.ts'
import {createApplicationAccessHandler} from '../src/application-access.ts'

test('运行节点检查区分未配置、不可用和认证就绪，只返回公开状态',async t=>{
 const root=await mkdtemp('/tmp/teloa-executor-status-'),token=randomBytes(32).toString('hex');t.after(()=>rm(root,{recursive:true,force:true}))
 assert.deepEqual(await applicationExecutorStatus(root),{state:'unconfigured'})
 await mkdir(join(root,'executor'),{mode:0o700});await writeFile(join(root,'executor/control.token'),token,{mode:0o600})
 assert.deepEqual(await applicationExecutorStatus(root),{state:'unavailable'})
 let authorized=true,requests=0
 const server=createServer((req,res)=>{requests++;assert.equal(req.url,'/v1/health');assert.equal(req.headers.authorization,'Bearer '+token);res.writeHead(authorized?200:401,{'content-type':'application/json'});res.end(JSON.stringify({ready:true,protocol:'teloa.execution/v1',runtime:{kind:'node',platform:'linux',architecture:'arm64',image:'node@sha256:'+'a'.repeat(64)}}))})
 await new Promise<void>(resolve=>server.listen(join(root,'executor/control.sock'),resolve));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 assert.deepEqual(await applicationExecutorStatus(root),{state:'ready'});authorized=false;assert.deepEqual(await applicationExecutorStatus(root),{state:'unavailable'})
 await chmod(join(root,'executor/control.token'),0o644);assert.deepEqual(await applicationExecutorStatus(root),{state:'unconfigured'});assert.equal(requests,2)
})

test('节点状态仅本人当前上下文可读，拒绝浏览器传递路径、令牌及额外返回字段',async()=>{
 let checks=0,current=true
 const get=async()=>{throw Error('状态检查不能装配数据库或读取资源')},guard=()=>{if(!current)throw new WorkError('teloa/forbidden','会话已切换')}
 const handler=createApplicationAccessHandler('owner',get,undefined,undefined,async()=>{checks++;return {state:'ready'}})
 assert.deepEqual(await handler('applications/executor',{},guard),{state:'ready'})
 for(const input of [{root:'/tmp'},{controlSocket:'/other'},{token:'a'.repeat(64)},null])await assert.rejects(handler('applications/executor',input,guard),{code:'teloa/invalid-input'})
 current=false;await assert.rejects(handler('applications/executor',{},guard),{code:'teloa/forbidden'});assert.equal(checks,1)
 const changed=createApplicationAccessHandler('owner',get,undefined,undefined,async()=>{current=false;return {state:'ready'}});current=true;await assert.rejects(changed('applications/executor',{},guard),{code:'teloa/forbidden'})
 assert.throws(()=>readApplicationExecutorStatus({state:'ready',token:'private'}),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationExecutorStatus({state:'unknown'}),{code:'teloa/invalid-input'})
 assert.deepEqual(await createApplicationAccessHandler('owner',get)('applications/executor',{},()=>{}),{state:'unconfigured'})
})
