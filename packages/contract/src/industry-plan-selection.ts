import {isRecord} from './resources.ts'
export type IndustryPlanSelection={loadId:string;itemInstanceId:string}
/** 列表中的当前采用位置，原始创建来源单独保留。 */
export function readIndustryPlanSelection(value:unknown):IndustryPlanSelection{
 const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
 if(!isRecord(value)||Object.keys(value).length!==2||!uuid(value.loadId)||!uuid(value.itemInstanceId))throw Error('计划当前采用位置不完整。')
 return {loadId:value.loadId,itemInstanceId:value.itemInstanceId}
}
