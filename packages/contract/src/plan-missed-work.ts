import {isRecord} from './resources.ts'

/** 服务端记录的遗漏摘要。日程窗口之间可能有已执行工作，不能把跨度当成次数。 */
export type PlanMissedWork={
 schedule:{fromAt:string;throughAt:string;windows:number}|null
 events:{fromAt:string;throughAt:string;count:number}|null
}

export function readPlanMissedWork(value:unknown):PlanMissedWork{
 const exact=(v:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))throw Error('遗漏工作摘要格式不正确。');return v}
 const stamp=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
 const row=exact(value,['schedule','events'])
 const range=(v:unknown,key:'windows'|'count')=>{const r=exact(v,['fromAt','throughAt',key]);if(!stamp(r.fromAt)||!stamp(r.throughAt)||r.fromAt>r.throughAt||!Number.isSafeInteger(r[key])||Number(r[key])<1)throw Error('遗漏工作范围格式不正确。');return {fromAt:r.fromAt,throughAt:r.throughAt,n:Number(r[key])}}
 const schedule=row.schedule===null?null:range(row.schedule,'windows'),events=row.events===null?null:range(row.events,'count')
 return {schedule:schedule?{fromAt:schedule.fromAt,throughAt:schedule.throughAt,windows:schedule.n}:null,events:events?{fromAt:events.fromAt,throughAt:events.throughAt,count:events.n}:null}
}
