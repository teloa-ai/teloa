import type {IndustryLoadRecord} from './industry-load-api.js'

type Ports={
 current:()=>readonly IndustryLoadRecord[]
 revision:()=>number
 visible:()=>boolean
 read:(loadId:string)=>Promise<IndustryLoadRecord>
 apply:(row:IndustryLoadRecord)=>void
 completed:(rows:IndustryLoadRecord[])=>Promise<void>
 report:(error:unknown)=>void
}
export type IndustryUnloadMonitorTimer=(run:()=>Promise<void>)=>()=>void
const schedule:IndustryUnloadMonitorTimer=run=>{const timer=setTimeout(()=>{void run()},5000);return ()=>clearTimeout(timer)}
const displayed=(row:IndustryLoadRecord)=>{const {pendingUnload,...record}=row;if(!pendingUnload)return JSON.stringify(record);const {checkedAt,...progress}=pendingUnload;return JSON.stringify({...record,pendingUnload:progress})}

/** 可见页面只轮询待归档加载，单次最多八项；保留目录，不设置全页 loading，不发起新的卸载。 */
export function watchIndustryUnloads(ports:Ports,timer:IndustryUnloadMonitorTimer=schedule):()=>void{
 let stopped=false,cursor=0,cancel=()=>{}
 const report=(error:unknown)=>{try{ports.report(error)}catch{/* 观察失败不停止下一轮读取。 */}}
 const run=async()=>{
  try{
   if(stopped||!ports.visible())return
   const pending=ports.current().filter(row=>row.status==='active'&&row.pendingUnload),completed:IndustryLoadRecord[]=[]
   if(!pending.length)return
   const count=Math.min(8,pending.length),start=cursor%pending.length;cursor=(start+count)%pending.length
   for(let index=0;index<count;index++){
    if(stopped||!ports.visible())break
    const before=pending[(start+index)%pending.length]!,revision=ports.revision()
    if(!ports.current().includes(before))continue
    try{
     const row=await ports.read(before.id)
     if(stopped||revision!==ports.revision()||!ports.current().includes(before))continue
     if(row.id!==before.id)throw Error('归档进度与目标加载不一致。')
     if(row.pendingUnload?.requestId===before.pendingUnload!.requestId&&row.pendingUnload.checkedAt<before.pendingUnload!.checkedAt)continue
     // 最近核对时刻不在页面呈现；只有这个时刻推进时，不使资源、员工和工作目录重新渲染。
     if(displayed(row)!==displayed(before))ports.apply(row)
     if(row.status==='unloaded')completed.push(row)
    }catch(error){if(!stopped&&revision===ports.revision()&&ports.current().includes(before))report(error)}
   }
   if(!stopped&&completed.length)await ports.completed(completed)
  }catch(error){if(!stopped)report(error)}
  finally{if(!stopped)cancel=timer(run)}
 }
 cancel=timer(run)
 return ()=>{stopped=true;cancel()}
}
