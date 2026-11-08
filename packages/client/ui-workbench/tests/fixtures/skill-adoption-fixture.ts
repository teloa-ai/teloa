import {WorkError,sha256Digest,readSkillAdoptionSource,skillAdoptionCanonical,skillAdoptionKey,type SkillAdoptionCommand,type SkillAdoptionPreview,type SkillAdoptionSource,type SkillAdoptionState,type SkillAdoptionVersion,type SkillAdoptionReceipt} from '@teloa/contract'
import type {SkillInstallationRecord} from '../../src/client/skill-install-api.ts'

export const adoptionDigest=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(skillAdoptionCanonical(value)))),b=>b.toString(16).padStart(2,'0')).join('')
export function skillAdoptionFixture(count=2){
 const uuid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),ownerId='local:adoption',at='2026-11-08T00:00:00.000Z'
 const installation=(n:number):SkillInstallationRecord=>({id:uuid(n),ownerId,source:{kind:'atomic',contentId:uuid(n+100),contentHash:'a'.repeat(64),resourceId:'review',resourceVersion:n+'.0.0'},bundleHash:String(n).repeat(64),native:{name:'review',description:'核对方法',modelInvocable:true,userInvocable:true,bodyHash:'b'.repeat(64)},state:'installed',version:2,createdAt:at,updatedAt:at})
 const current=installation(1),target=installation(2),third=installation(3),records=[current,target,third]
 const version=(r:SkillInstallationRecord):SkillAdoptionVersion=>({installationId:r.id,nativeName:r.native.name,resourceId:r.source.resourceId,resourceVersion:r.source.resourceVersion,installationVersion:r.version,bundleHash:r.bundleHash,trustHash:null,publisher:null,availability:'enabled',availabilityVersion:1})
 const fixture={calls:[] as {endpoint:string;payload:unknown}[],commands:[] as SkillAdoptionCommand[],receipts:new Map<string,SkillAdoptionReceipt>(),rows:Array.from({length:count},(_,index):SkillAdoptionState=>({loadId:uuid(index+1000),itemInstanceId:uuid(index+2000),scope:'team-'+index,teamTitle:'研究团队 '+(index+1),title:'核对技能',revision:uuid(index+3000),current:version(current),employees:[]})),loseOnce:false,holdPreview:false,release:undefined as (()=>void)|undefined,changed:0}
 const source:SkillAdoptionSource={kind:'select',changes:fixture.rows.map(r=>({loadId:r.loadId,itemInstanceId:r.itemInstanceId,targetInstallationId:target.id}))}
 const preview=async(input:SkillAdoptionSource):Promise<SkillAdoptionPreview>=>{
  const normalized=readSkillAdoptionSource(input),old=normalized.kind==='restore'?fixture.receipts.get(normalized.requestId):undefined
  const changes=normalized.kind==='select'?normalized.changes:old!.preview.changes.map(r=>({loadId:r.loadId,itemInstanceId:r.itemInstanceId,targetInstallationId:r.current.installationId}))
  const body={ownerId,source:normalized,changes:changes.map(change=>{const row=fixture.rows.find(r=>skillAdoptionKey(r)===skillAdoptionKey(change))!;return {...structuredClone(row),target:version(records.find(r=>r.id===change.targetInstallationId)!)}})}
  return {...body,impactDigest:await adoptionDigest(body)}
 }
 const call=async(endpoint:string,payload:any):Promise<unknown>=>{
  fixture.calls.push({endpoint,payload:structuredClone(payload)})
  if(endpoint==='skill-adoptions/directory')return {items:structuredClone(fixture.rows)}
  if(endpoint==='skill-adoptions/history')return {items:[...fixture.receipts.values()].reverse().filter(r=>r.preview.changes.some(c=>c.current.installationId===payload.targetInstallationId||c.target.installationId===payload.targetInstallationId))}
  if(endpoint==='skill-adoptions/preview'){const result=await preview(payload.source);if(fixture.holdPreview)return new Promise(resolve=>{fixture.release=()=>{fixture.holdPreview=false;resolve(result)}});return result}
  if(endpoint==='skill-adoptions/change'){
   const command=payload as SkillAdoptionCommand;fixture.commands.push(structuredClone(command));const existing=fixture.receipts.get(command.requestId);if(existing)return structuredClone(existing)
   const result=await preview(command.source);if(result.impactDigest!==command.expectedImpactDigest)throw new WorkError('teloa/version-conflict','采用状态已变化')
   const results=result.changes.map(c=>({loadId:c.loadId,itemInstanceId:c.itemInstanceId,revision:crypto.randomUUID()})),receipt:SkillAdoptionReceipt={ownerId,requestId:command.requestId,preview:result,results,createdAt:at}
   fixture.rows=fixture.rows.map(row=>{const change=result.changes.find(c=>skillAdoptionKey(c)===skillAdoptionKey(row)),revision=results.find(c=>skillAdoptionKey(c)===skillAdoptionKey(row));return change?{...row,current:change.target,revision:revision!.revision}:row})
   fixture.receipts.set(command.requestId,receipt);if(fixture.loseOnce){fixture.loseOnce=false;throw Error('response lost')}return structuredClone(receipt)
  }
  throw Error('Unexpected endpoint '+endpoint)
 }
 return {ownerId,current,target,third,source,fixture,call,preview}
}
