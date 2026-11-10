import test from 'node:test'
import assert from 'node:assert/strict'
import {Session,SessionId} from '@deepseek-ai/dsh-session'
import {nativeWorkOutstanding} from '../src/team-native-work-outstanding.ts'

function fixture(){
 const root={id:SessionId('root'),session:Session.create(SessionId('root')),status:'running',inbox:{nextTurn:[],nextStep:[]}}
 const id=SessionId('child'),base=Session.create(id),child=Session.create(id,[],{...base.header,origin:'subagent',parentSession:root.id})
 const state={pending:false,inbox:false,jobs:[] as {status:string}[],children:[] as unknown[],members:[] as unknown[],tasks:[] as unknown[],unreadable:false,reads:0}
 const services={jobs:{list:()=>state.jobs},agentTeams:{tryMembership:()=>({root}),listMembers:()=>state.members,listTasks:()=>state.tasks},subagents:{listDescendants:async()=>state.children}}
 const ctx={get:(key:string)=>Reflect.get(services,key),agents:{list:()=>[root],get:()=>undefined},
  sessionController:{inspect:async(target:string)=>{state.reads++;assert.equal(target,id);if(state.unreadable)throw Error('unavailable');return {meta:child.header,events:child.snapshotEvents(),inheritedEventCount:0}}},
  sessionProjections:{stateOf:()=>({'next-turn':state.inbox?[{}]:[],'next-step':[]})},
 }
 const read=(external?:(parent:string,id:string)=>boolean)=>nativeWorkOutstanding(ctx as never,root as never,()=>state.pending,external)
 return {root,child,state,read}
}

test('终态核对忽略尚在收尾的root running状态，但不忽略队列、通知、任务和工作进程',async()=>{
 const f=fixture()
 f.state.members=[{id:f.root.id,status:'running'}];assert.equal(await f.read(),false)
 for(const status of ['running','provisioning']){f.state.members=[{id:'other',status}];assert.equal(await f.read(),true)}
 f.state.members=[];f.state.pending=true;assert.equal(await f.read(),true)
 f.state.pending=false;f.state.jobs=[{status:'running'}];assert.equal(await f.read(),true)
 f.state.jobs=[{status:'completed'}];assert.equal(await f.read(),false)
 f.state.tasks=[{status:'pending'}];assert.equal(await f.read(),true)
})

test('未驻留子会话必须有持久终态且无待处理输入，目录或冷读取失败不等于完成',async()=>{
 const f=fixture()
 f.state.children=[{kind:'child',mode:'continuable',activity:'inactive',id:f.child.id,parentId:f.root.id}]
 assert.equal(await f.read(),true)
 f.child.append('turn/start',{turn:0});assert.equal(await f.read(),true)
 f.child.append('turn/end',{turn:0,reason:{kind:'completed'}});assert.equal(await f.read(),false)
 f.state.inbox=true;assert.equal(await f.read(),true);f.state.inbox=false
 f.child.append('turn/start',{turn:1});f.child.append('turn/end',{turn:1,reason:{kind:'aborted',reason:{kind:'disposed'}}});assert.equal(await f.read(),true)
 f.state.unreadable=true;await assert.rejects(f.read(),/unavailable/)
 f.state.children=[{kind:'diagnostic',reason:'unavailable',id:f.child.id,parentId:f.root.id}];assert.equal(await f.read(),true)
})

test('外部子会话只认同一父会话和activation的结束状态，未登记或状态不明保持阻塞',async()=>{
 const f=fixture();f.state.children=[{kind:'child',mode:'external',activity:'inactive',id:'external-child',parentId:f.root.id}]
 assert.equal(await f.read(),true);assert.equal(await f.read(()=>false),true)
 assert.equal(await f.read((parent,id)=>parent===f.root.id&&id==='external-child'),false)
 assert.equal(f.state.reads,0,'外部执行没有可伪造的本地会话，不通过inspect加载')
})
