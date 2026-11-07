import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {WorkError} from '@teloa/contract'
import type {RunSkill,TaskExecutionScope,TaskRun,TaskRunSkillDatabase} from '@teloa/backend'
import type {Context} from '@deepseek-ai/cordis'
import {dshTaskRunPorts} from '../src/task-run-dsh.ts'

const hash=(text:string)=>createHash('sha256').update(text).digest('hex')
function managed(version:string):RunSkill{
 const id=randomUUID(),content='核对方法 '+version,files=[{path:'SKILL.md',hash:hash(content),size:Buffer.byteLength(content)}]
 return {name:'review',provider:'teloa-market',source:'custom',description:'核对',content,sha256:hash(content),resourceBase:{kind:'directory',path:'/managed/'+id},managed:{installationId:id,bundleHash:hash(JSON.stringify(files.map(file=>[file.path,file.hash]))),files}}
}
const target:TaskExecutionScope={taskId:'task',taskVersion:3,sessionId:'session',linkVersion:2,scope:'SOC'}
function run(skills:RunSkill[]):TaskRun{return {id:'run',roleId:null,roleVersion:null,state:'prepared',evidence:null,stopRequestedAt:null,knowledge:[],memory:[],createdAt:'2026-11-08T00:00:00.000Z',allowedTools:[],taskId:target.taskId,taskVersion:target.taskVersion,linkVersion:target.linkVersion,sessionId:target.sessionId,skills,nativeRequestId:'request',inputText:'固定目标'}}
function fixture(exactOverride?:(ids:readonly string[])=>RunSkill[]){
 const old=managed('1.0.0'),next=managed('2.0.0'),snapshots=new Map([old,next].map(skill=>[skill.managed!.installationId,skill]))
 const ordinary:RunSkill={name:'notes',provider:'native',source:'project',description:'记录',content:'记录方法',sha256:hash('记录方法')}
 const byName:string[]=[],exact:Array<{ids:readonly string[];database:TaskRunSkillDatabase|undefined}>=[],sent:unknown[]=[],disabled=new Set<string>()
 const agent={status:'idle',inbox:{nextTurn:[],nextStep:[]},session:{header:{cwd:'/target'},snapshotEvents:()=>[]}}
 const ctx={sessionController:{resolveAgent:async()=>({agent}),prompt:async(value:unknown)=>{sent.push(value)}},agentPresets:{serviceFor:()=>({get:async(name:string)=>{byName.push(name);assert.equal(name,'notes','已采用的 Skill 不得再读取全局同名版本');return {...ordinary,invocation:{modelInvocable:true,userInvocable:true}}}})}} as unknown as Context
 const loadExact=async(_session:string,ids:readonly string[],_signal:AbortSignal,database?:TaskRunSkillDatabase)=>{
  exact.push({ids:[...ids],database})
  if(ids.some(id=>disabled.has(id)))throw new WorkError('teloa/skill-unavailable','固定安装已停用')
  return exactOverride?exactOverride(ids):ids.map(id=>snapshots.get(id)!)
 }
 const ports=dshTaskRunPorts(ctx,'owner',async()=>({ownerId:'owner',sessionId:'session',status:'ready'}),undefined,undefined,undefined,undefined,loadExact)
 return {old,next,ordinary,byName,exact,sent,disabled,ports,signal:new AbortController().signal}
}

test('团队采用与普通技能混合时保留员工声明顺序，行业重复引用同一安装只加载一次',async()=>{
 const f=fixture(),id=f.old.managed!.installationId,database={} as TaskRunSkillDatabase
 const loaded=await f.ports.loadSkills!('session',['review','notes'],f.signal,database,[id],[{name:'review',installationId:id}])
 assert.deepEqual(loaded,[f.old,f.ordinary])
 assert.deepEqual(f.byName,['notes'])
 assert.deepEqual(f.exact,[{ids:[id],database}])
 await f.ports.send(run(loaded),f.signal,target)
 assert.equal(f.sent.length,1)
 assert.deepEqual(f.byName,['notes','notes'])
 assert.deepEqual(f.exact[1],{ids:[id],database:undefined})
})

test('两个团队准备同名不同版本，发送旧 Run 仍只复核原安装',async()=>{
 const f=fixture(),oldId=f.old.managed!.installationId,nextId=f.next.managed!.installationId
 const old=await f.ports.loadSkills!('session',['review'],f.signal,undefined,[],[{name:'review',installationId:oldId}])
 const next=await f.ports.loadSkills!('session',['review'],f.signal,undefined,[],[{name:'review',installationId:nextId}])
 assert.deepEqual(old,[f.old]);assert.deepEqual(next,[f.next])
 await f.ports.send(run(old),f.signal,target)
 assert.deepEqual(f.exact.map(call=>call.ids),[[oldId],[nextId],[oldId]])
 assert.deepEqual(f.byName,[]);assert.equal(f.sent.length,1)
})

test('精确安装停用后，准备和发送均拒绝，不能按同名技能回退',async()=>{
 const f=fixture(),id=f.old.managed!.installationId
 f.disabled.add(id)
 await assert.rejects(f.ports.loadSkills!('session',['review'],f.signal,undefined,[],[{name:'review',installationId:id}]),{code:'teloa/skill-unavailable'})
 await assert.rejects(f.ports.send(run([f.old]),f.signal,target),{code:'teloa/skill-unavailable'})
 assert.deepEqual(f.byName,[]);assert.equal(f.sent.length,0)
})

test('精确加载器缺少安装、返回另一个版本或更换原生名称时均停止准备',async()=>{
 const requested=managed('1.0.0'),another=managed('2.0.0'),id=requested.managed!.installationId
 for(const loaded of [[],[another],[{...requested,name:'unexpected'}]]){
  const f=fixture(()=>loaded)
  await assert.rejects(f.ports.loadSkills!('session',['review'],f.signal,undefined,[],[{name:'review',installationId:id}]),{code:'teloa/version-conflict'})
  assert.deepEqual(f.byName,[]);assert.equal(f.sent.length,0)
 }
})

test('未声明或重复的采用关系不能进入任何技能加载器',async()=>{
 const f=fixture(),id=f.old.managed!.installationId,binding={name:'review',installationId:id}
 for(const bindings of [[{name:'ungranted',installationId:id}],[binding,binding],[{name:'review',installationId:'invalid'}]]){
  await assert.rejects(f.ports.loadSkills!('session',['review'],f.signal,undefined,[],bindings),{code:'teloa/storage-corrupt'})
 }
 assert.deepEqual(f.exact,[]);assert.deepEqual(f.byName,[])
})

test('同一次执行的员工与行业引用选择同名不同安装时拒绝，不任意选择其一',async()=>{
 const f=fixture()
 await assert.rejects(f.ports.loadSkills!('session',['review'],f.signal,undefined,[f.next.managed!.installationId],[{name:'review',installationId:f.old.managed!.installationId}]),{code:'teloa/storage-corrupt'})
 assert.deepEqual(f.byName,[]);assert.equal(f.sent.length,0)
})
