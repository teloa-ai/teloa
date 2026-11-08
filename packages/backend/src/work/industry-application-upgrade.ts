import type {PoolClient} from 'pg'
import {WorkError,applicationKey,readIndustryApplicationUpgradePreview,type IndustryApplicationUpgradeItem,type IndustryUpdateChoices} from '@teloa/contract'
import {ApplicationAdoptionSources,applicationAdoptionHash,packageApplicationStates,type ApplicationAdoptionMarket} from './application-adoption-state.ts'
import type {IndustryLoadRecord} from './industry-loads.ts'
export async function previewIndustryApplicationUpgrade(db:PoolClient,owner:string,current:IndustryLoadRecord,candidate:{id:string;hash:string},choices:IndustryUpdateChoices,market:ApplicationAdoptionMarket,resources:readonly {localId:string;kind:string;available:boolean}[]){
 const present=(await db.query("select to_regclass('teloa_application_adoptions') is not null present")).rows[0]?.present
 const sources=new ApplicationAdoptionSources(db,owner,market),states=present&&current.items.some(i=>i.kind==='application'&&i.status!=='skipped')?await packageApplicationStates(db,owner,[current.id],market,{sources}):[],byItem=new Map(current.items.map(i=>[i.instanceId,i])),next=new Map(resources.map(i=>[i.localId,i])),items:IndustryApplicationUpgradeItem[]=[]
 for(const state of states){const item=byItem.get(state.itemInstanceId)!;if(!item)throw new WorkError('teloa/storage-corrupt','应用采用不属于当前包。');const choice=choices.resources[item.localId]??'keep',after=next.get(item.localId),action=!after||!after.available||choice==='skip'||choice==='detach'?'skip':choice
  if(action==='skip'){items.push({localId:item.localId,itemInstanceId:item.instanceId,title:item.title,packageVersion:item.version,revision:state.revision,current:state.current,target:null,action});continue}
  if(after!.kind!=='application')throw new WorkError('teloa/conflict','应用资源类型已变化，请先迁移。')
  const original=await sources.original({content_id:candidate.id,content_hash:candidate.hash,local_id:item.localId})
  if(action==='keep'&&applicationKey(original.definition)!==applicationKey(state.current.definition))throw new WorkError('teloa/conflict','应用身份已变化，不能把保留版本当作另一应用的采用。')
  items.push({localId:item.localId,itemInstanceId:item.instanceId,title:item.title,packageVersion:item.version,revision:state.revision,current:state.current,target:action==='keep'?state.current:original,action})
 }
 items.sort((a,b)=>a.localId.localeCompare(b.localId))
 return readIndustryApplicationUpgradePreview({loadId:current.id,candidateContentId:candidate.id,items,digest:applicationAdoptionHash({owner,loadId:current.id,mappingHash:current.mappingHash,candidate,choices,items})})
}
export const industryApplicationUpgradeDigest=(owner:string,loadId:string,successorId:string,preview:unknown)=>applicationAdoptionHash({owner,loadId,successorId,preview})
