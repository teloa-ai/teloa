import {isRecord} from './resources.ts'

/** 停止原配置的后续触发，不改变已产生工作的配置与控制世代。 */
export type PlanTriggerRetirement={requestId:string;at:string;planVersion:number;configVersion:number}&({reason:'package-upgrade';loadId:string;successorLoadId:string}|{reason:'configuration-restore';loadId?:never;successorLoadId?:never;configurationVersion:number;configurationHash:string})
export function readPlanTriggerRetirement(value:unknown):PlanTriggerRetirement{
 const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
 const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
 if(!isRecord(value)||Object.keys(value).length!==7||!uuid(value.requestId)||typeof value.at!=='string'||!Number.isFinite(Date.parse(value.at))||new Date(value.at).toISOString()!==value.at||!positive(value.planVersion)||!positive(value.configVersion)||value.planVersion<value.configVersion)throw Error('计划停止新触发的记录不完整。')
 const common={requestId:value.requestId,at:value.at,planVersion:value.planVersion,configVersion:value.configVersion}
 if(value.reason==='configuration-restore'&&positive(value.configurationVersion)&&typeof value.configurationHash==='string'&&/^[a-f0-9]{64}$/.test(value.configurationHash))return {reason:value.reason,configurationVersion:value.configurationVersion,configurationHash:value.configurationHash,...common}
 if(value.reason!=='package-upgrade'||!uuid(value.loadId)||!uuid(value.successorLoadId)||value.loadId===value.successorLoadId)throw Error('计划停止新触发的记录不完整。')
 return {reason:value.reason,loadId:value.loadId,successorLoadId:value.successorLoadId,...common}
}
