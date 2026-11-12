import {WorkError,type TeamConfigurationPlan} from '@teloa/contract'
import {readPlanIndustrySelection} from './plan-industry-selection.ts'
import {isDeepStrictEqual as same} from 'node:util'
import {readStoredPlan} from './plans.ts'
import {readIndustryPlanRecord} from './industry-plans.ts'

const sourceUuid=(field:string)=>`case when s.source_snapshot->>'${field}' ~ '^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$' then (s.source_snapshot->>'${field}')::uuid end`

/** 按计划自身的固定业务范围归属；移除员工范围不会令旧计划定义和历史消失。 */
export const teamConfigurationPlansProjection=`coalesce((select jsonb_agg(jsonb_build_object('plan',to_jsonb(p),'source',to_jsonb(s),
 'sourceLoad',jsonb_build_object('id',l.id,'ownerId',l.owner_id,'scope',l.scope,
  'contentId',coalesce(fixed."definitionSource"->>'contentId',l.content_id::text),'contentHash',coalesce(fixed."definitionSource"->>'contentHash',l.content_hash)),
 'sourceItem',jsonb_build_object('id',i.instance_id,'loadId',i.load_id,'localId',i.local_id,'version',i.version,'kind',i.kind)))
 from teloa_plans p join teloa_roles r on r.id=p.role_id and r.owner_id=p.owner_id
 left join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
 left join teloa_industry_loads l on l.id=${sourceUuid('loadId')}
 left join teloa_industry_load_items i on i.instance_id=${sourceUuid('itemInstanceId')}
 left join lateral jsonb_to_recordset(l.source_snapshot->'resources') fixed("localId" text,"definitionSource" jsonb) on fixed."localId"=i.local_id
 where p.owner_id=$1 and p.scope=$2 and r.definition->>'kind'='employee'),'[]'::jsonb)`

export function readTeamConfigurationPlansProjection(value:unknown,owner:string,scope:string):TeamConfigurationPlan[]{
 if(!Array.isArray(value))throw new WorkError('teloa/storage-corrupt','团队自动化记录不完整。')
 return value.flatMap(entry=>{
  const p=entry.plan,plan=readStoredPlan({...p,created_at:new Date(p.created_at),updated_at:new Date(p.updated_at),archived_at:p.archived_at===null?null:new Date(p.archived_at)})
  if(plan.ownerId!==owner||plan.scope!==scope||plan.roleId===null)throw new WorkError('teloa/storage-corrupt','团队自动化所属范围不一致。')
  const policy=plan.completionPolicy??{kind:'manual' as const},completion=policy.kind==='manual'?policy:{kind:policy.kind,verifier:policy.verifier,verifierVersion:policy.verifierVersion}
  let packageSource:TeamConfigurationPlan['packageSource']=null
  if(entry.source){
   const s=entry.source,source=readIndustryPlanRecord({...s,created_at:new Date(s.created_at),plan_request_id:p.request_id,plan_request_spec:p.request_spec,plan_source:p.source,plan_current_definition:p.definition,plan_notification_policy:p.notification_policy,plan_config_version:p.config_version})
   if(source.ownerId!==owner||source.planId!==plan.id||source.scope!==scope)throw new WorkError('teloa/storage-corrupt','团队自动化固定来源不一致。')
   const l=entry.sourceLoad,i=entry.sourceItem
   if(l.id!==source.loadId||l.ownerId!==owner||l.scope!==scope||l.contentId!==source.contentId||l.contentHash!==source.contentHash||i.id!==source.itemInstanceId||i.loadId!==source.loadId||i.localId!==source.itemLocalId||i.version!==source.planVersion||i.kind!=='plan')throw new WorkError('teloa/storage-corrupt','团队自动化原包身份不一致。')
   packageSource={loadId:source.loadId,itemInstanceId:source.itemInstanceId,snapshotDigest:s.snapshot_digest}
  }
  const selection=readPlanIndustrySelection(p)
  if(selection){if(!packageSource||selection.snapshotDigest!==packageSource.snapshotDigest)throw new WorkError('teloa/storage-corrupt','计划采用与原来源摘要不一致。');packageSource=selection}
  if(plan.configurationRestoration){const target=plan.configurationRestoration.configuration;if(target&&!same(target.packageSource,packageSource))throw new WorkError('teloa/storage-corrupt','恢复配置与计划当前采用不一致。');return target?[target]:[]}
  const w=plan.workDefinition
  return [{planId:plan.id,fields:{title:plan.title,goal:plan.goal,scope:plan.scope,dataScope:plan.dataScope,delivery:plan.delivery,roleId:plan.roleId,trigger:plan.trigger,notificationPolicy:plan.notificationPolicy??null,groupId:plan.groupId??null,completion},source:plan.source,work:w?{triggers:w.triggers,budget:w.budget,overlap:w.overlap,missed:w.missed,safeRecovery:w.safeRecovery}:null,packageSource}]
 })
}
