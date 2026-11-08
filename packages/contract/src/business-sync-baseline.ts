import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'

export type BusinessSyncBaselineChange={mappingId:string;action:'create'|'restart'|'retain'|'retire';generation:number;nextGeneration:number;observedRecords:number;hasCursor:boolean;automatic:'pause';ruleRevision:number}
/** 游标与账号证据留在服务端；摘要固定预览时的进度和启停状态。 */
export type BusinessSyncBaselinePlan={hash:string;changes:BusinessSyncBaselineChange[]}
export function readBusinessSyncBaselinePlan(value:unknown):BusinessSyncBaselinePlan{
 const bad=()=>new WorkError('teloa/invalid-input','数据源同步基线计划不完整。')
 const natural=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0
 if(!isRecord(value)||Object.keys(value).length!==2||typeof value.hash!=='string'||!/^[a-f0-9]{64}$/.test(value.hash)||!Array.isArray(value.changes)||value.changes.length>64)throw bad()
 for(const row of value.changes){
  if(!isRecord(row)||Object.keys(row).length!==8||typeof row.mappingId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(row.mappingId)||!['create','restart','retain','retire'].includes(String(row.action))||!natural(row.generation)||!natural(row.nextGeneration)||!natural(row.observedRecords)||typeof row.hasCursor!=='boolean'||row.automatic!=='pause'||!natural(row.ruleRevision))throw bad()
  if(row.nextGeneration!==(row.action==='retain'?row.generation:row.generation+1)||row.action==='create'&&row.generation!==0)throw bad()
 }
 if(new Set(value.changes.map(row=>row.mappingId)).size!==value.changes.length)throw bad()
 return value as BusinessSyncBaselinePlan
}
