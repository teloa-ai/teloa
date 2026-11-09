import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {identity} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {readRoleMemorySources} from '../src/work/role-memory-sources.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
type Fixture=Awaited<ReturnType<typeof derivedResourceFixture>>
const fixture=(t:{after:(cb:()=>unknown)=>void})=>derivedResourceFixture(environment,t)
const propose=(f:Fixture,source:{kind:'task'|'artifact';id:string;version:number},title='固定依据经验')=>f.memories.createForRun({ownerId:f.owner,kind:'agent',roleId:f.role.id},{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title,markdown:'依据本轮固定订单规则核对退款。',source,visibility:{kind:'role',scopeIds:['general']}},{runId:f.run.id,sessionId:f.sessionId})
const confirm=(f:Fixture,memory:Awaited<ReturnType<typeof propose>>)=>f.memories.confirm(f.human,{requestId:randomUUID(),memoryId:memory.id,expectedStateVersion:memory.stateVersion})

test('真实Run结束和任务普通编辑保留旧经验，任务取消仍停止后续使用及历史重放',async t=>{
 const f=await fixture(t),tasks=new TaskService(f.pool,identity)
 await f.read()
 const sourceTask=(await tasks.list(f.owner,{})).find(task=>task.id===f.run.taskId)!,source={kind:'task' as const,id:sourceTask.id,version:sourceTask.version}
 const memory=await confirm(f,await propose(f,source)),pending=await propose(f,source,'结束后确认的经验'),original=await readRoleMemorySources(f.pool,f.owner,memory.id),next=f.session()
 await f.consume(next,undefined,memory)
 await f.runs.record(f.owner,{runId:f.run.id,sessionId:f.sessionId,nativeRequestId:f.run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 const ended=(await tasks.list(f.owner,{})).find(task=>task.id===sourceTask.id)!
 assert.ok(ended.version>source.version)
 const edited=await tasks.edit(f.owner,{taskId:ended.id,expectedVersion:ended.version,fields:{title:'更新后的任务名',goal:'补充下一轮核对目标'}})
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(item=>item.id===memory.id)!.sourceTitle,sourceTask.title)
 await confirm(f,pending);await f.consume(next,undefined,memory)
 assert.deepEqual(await readRoleMemorySources(f.pool,f.owner,memory.id),original,'结束和编辑不把之后的输入加入旧经验')
 await assert.rejects(f.memories.create(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'不能猜旧任务定义',markdown:'新候选不能猜测旧任务版本。',source,visibility:{kind:'role',scopeIds:['general']}}),{code:'teloa/version-conflict'})
 await new TaskTransitions(f.pool,identity).change(f.owner,{requestId:randomUUID(),taskId:edited.id,expectedVersion:edited.version,action:'cancel'})
 await assert.rejects(f.consume(next),{code:'teloa/source-unavailable'})
 assert.deepEqual(await f.memories.confirmedForExperience(f.pool,f.owner,'general',f.role,f.session()),[])
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})
test('成果修订保留原固定版本经验和来源，撤回覆盖全部修订及其旧上下文',async t=>{
 const f=await fixture(t);await f.read()
 const artifact=await f.save(),source={kind:'artifact' as const,id:artifact.artifactId,version:1},memory=await confirm(f,await propose(f,source)),next=f.session()
 const original=await readRoleMemorySources(f.pool,f.owner,memory.id)
 await f.consume(next,undefined,memory)
 const revised=await f.artifacts.revise(f.owner,{artifactId:artifact.artifactId,expectedVersion:1,source:artifact.source,content:{...artifact.content,title:'后续修订名称',note:'追加说明，原版本仍保留'}})
 assert.equal(revised.number,2)
 const current=(await f.memories.list(f.human,{roleId:f.role.id}))[0]!
 assert.equal(current.sourceAvailable,true);assert.equal(current.sourceTitle,artifact.content.title)
 await f.consume(next,undefined,memory)
 assert.deepEqual(await readRoleMemorySources(f.pool,f.owner,memory.id),original)
 const retained=await propose(f,source,'修订后仍明确引用原版');assert.equal(retained.sourceAvailable,true)
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:artifact.artifactId,expectedVersion:2,source:artifact.source})
 await assert.rejects(f.consume(next),{code:'teloa/source-unavailable'})
 assert.deepEqual(await f.memories.confirmedForExperience(f.pool,f.owner,'general',f.role,f.session()),[])
 assert.equal((await f.artifacts.list(f.owner,{artifactId:artifact.artifactId})).length,2)
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})
test('显式旧成果引用不能把未授权资料包装成当前Run经验',async t=>{
 const f=await fixture(t),ownerSession=f.session(false)
 const pasted=await f.knowledge.createPaste(f.human,{requestId:randomUUID(),title:'未绑定的资料',markdown:'另一份独立依据。',category:'sop',topics:[],scopeIds:['general']})
 const draft=await f.resources.create(f.human,{requestId:randomUUID(),title:pasted.item.title,sourceId:'knowledge_'+pasted.item.id,sourceVersion:pasted.version.contentHash,scopeIds:['general']}),resource=await f.resources.apply(f.human,{draftId:draft.id,expectedVersion:draft.version})
 await f.resources.resolve(f.human,{sessionId:ownerSession,scopeIds:['general']},{messageId:randomUUID(),references:[{id:resource.id,version:resource.version}]})
 const artifact=await f.save(ownerSession),source={kind:'artifact' as const,id:artifact.artifactId,version:1}
 await f.artifacts.revise(f.owner,{artifactId:artifact.artifactId,expectedVersion:1,source:artifact.source,content:{...artifact.content,note:'普通修订不能解除来源'}})
 await assert.rejects(propose(f,source),{code:'teloa/forbidden'})
 assert.deepEqual(await f.memories.list(f.human,{roleId:f.role.id}),[],'拒绝发生在候选写入之前')
})
