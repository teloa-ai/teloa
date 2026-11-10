import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {watchIndustryUnloads,type IndustryUnloadMonitorTimer} from '../src/client/industry-unload-monitor.ts'
import type {IndustryLoadRecord} from '../src/client/industry-load-api.ts'

const stamp='2026-11-11T00:00:00.000Z'
const load=():IndustryLoadRecord=>({id:randomUUID(),ownerId:'owner',contentId:randomUUID(),contentHash:'a'.repeat(64),templateId:'example',templateTitle:'团队',templateVersion:'1.0.0',domain:'general',scope:'review',description:'核对',targetVersion:1,space:{id:randomUUID(),name:'工作',version:1,scope:'review'},items:[],relations:[],entrypoints:[],createdAt:stamp,mappingHash:'b'.repeat(64),status:'active',pendingUnload:{requestId:randomUUID(),startedAt:stamp,checkedAt:stamp,blockers:[{kind:'task',id:randomUUID()}]}})
const withoutPending=(row:IndustryLoadRecord):IndustryLoadRecord=>{const {pendingUnload,...rest}=row;return rest}
function fixture(rows:IndustryLoadRecord[]){
 let current=rows,revision=0,visible=true,reads:string[]=[],applied=0,completed:IndustryLoadRecord[][]=[],errors:unknown[]=[],read=async(id:string)=>current.find(row=>row.id===id)!
 const timers:Array<()=>Promise<void>>=[],timer:IndustryUnloadMonitorTimer=run=>{timers.push(run);return ()=>{const index=timers.indexOf(run);if(index>=0)timers.splice(index,1)}}
 const stop=watchIndustryUnloads({current:()=>current,revision:()=>revision,visible:()=>visible,read:async id=>{reads.push(id);return read(id)},apply:row=>{applied++;revision++;current=current.map(prior=>prior.id===row.id?row:prior)},completed:async rows=>{completed.push(rows)},report:error=>{errors.push(error)}},timer)
 return {stop,rows:()=>current,reads:()=>reads,applied:()=>applied,completed:()=>completed,errors:()=>errors,timers,
  tick:()=>{assert.equal(timers.length,1);return timers.shift()!()},read:(fn:typeof read)=>{read=fn},visible:(value:boolean)=>{visible=value},change:(rows:IndustryLoadRecord[])=>{revision++;current=rows}}
}

test('仅按条读取待归档进度：单轮有界、轮转覆盖、未变化不渲染、隐藏页面不请求',async()=>{
 const rows=Array.from({length:10},load),active=withoutPending(load()),archived={...withoutPending(load()),status:'unloaded' as const,unloadedAt:stamp},f=fixture([...rows,active,archived])
 f.read(async id=>{const row=rows.find(row=>row.id===id)!;return {...row,pendingUnload:{...row.pendingUnload!,checkedAt:'2026-11-11T00:00:05.000Z'}}})
 await f.tick();assert.equal(f.reads().length,8);assert.equal(f.applied(),0)
 await f.tick();assert.equal(f.reads().length,16);assert.equal(new Set(f.reads()).size,10)
 assert.ok(!f.reads().includes(active.id)&&!f.reads().includes(archived.id))
 f.visible(false);await f.tick();assert.equal(f.reads().length,16)
 f.visible(true);await f.tick();assert.equal(f.reads().length,24)
 f.stop();assert.equal(f.timers.length,0)
})

test('慢响应不重叠；取消、手动刷新或页面离开后丢弃迟到进度',async()=>{
 for(const mode of ['cancel','refresh','leave']){
  const row=load(),f=fixture([row]);let resolve!:(row:IndustryLoadRecord)=>void
  f.read(()=>new Promise(done=>{resolve=done}));const checking=f.tick()
  assert.equal(f.reads().length,1);assert.equal(f.timers.length,0)
  if(mode==='leave')f.stop()
  else if(mode==='cancel')f.change([withoutPending(row)])
  else f.change([row])
  resolve({...withoutPending(row),status:'unloaded',unloadedAt:stamp});await checking
  assert.equal(f.applied(),0);assert.equal(f.completed().length,0)
  assert.equal(f.rows()[0]!.status,'active');f.stop()
 }
})

test('完成只刷新一次关联目录；单条读取失败保留已有事实并继续其他项',async()=>{
 const one=load(),two=load(),f=fixture([one,two]),finished={...withoutPending(two),status:'unloaded' as const,unloadedAt:stamp}
 f.read(async id=>{if(id===one.id)throw Error('读取失败');return finished})
 await f.tick();assert.deepEqual(f.rows(),[one,finished]);assert.equal(f.errors().length,1);assert.deepEqual(f.completed(),[[finished]])
 f.read(async()=>withoutPending(one));await f.tick()
 assert.equal(f.rows()[0]!.pendingUnload,undefined);assert.equal(f.completed().length,1,'取消等待不触发卸载目录刷新')
 await f.tick();assert.equal(f.reads().length,3);f.stop()
})

test('旧核对时刻不能覆盖新进度，换请求按真实读取合并',async()=>{
 const row=load(),f=fixture([row])
 f.read(async()=>({...row,pendingUnload:{...row.pendingUnload!,checkedAt:'2026-11-10T23:59:59.000Z'}}))
 await f.tick();assert.equal(f.applied(),0)
 const next={...row,pendingUnload:{...row.pendingUnload!,requestId:randomUUID()}}
 f.read(async()=>next);await f.tick();assert.deepEqual(f.rows(),[next]);assert.equal(f.completed().length,0);f.stop()
})
