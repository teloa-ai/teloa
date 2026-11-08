import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'

export type SkillAdoptionItem={loadId:string;itemInstanceId:string}
export type SkillAdoptionChoice=SkillAdoptionItem&{targetInstallationId:string}
export type SkillAdoptionSource={kind:'select';changes:SkillAdoptionChoice[]}|{kind:'restore';requestId:string}
export type SkillAdoptionVersion={installationId:string;nativeName:string;resourceId:string;resourceVersion:string;installationVersion:number;bundleHash:string;trustHash:string|null;publisher:string|null;availability:'enabled'|'disabled';availabilityVersion:number}
export type SkillAdoptionState=SkillAdoptionItem&{scope:string;teamTitle:string;title:string;revision:string;current:SkillAdoptionVersion;employees:{id:string;name:string;version:number}[]}
export type SkillAdoptionEffect=SkillAdoptionState&{target:SkillAdoptionVersion}
export type SkillAdoptionPreview={ownerId:string;source:SkillAdoptionSource;changes:SkillAdoptionEffect[];impactDigest:string}
export type SkillAdoptionCommand={requestId:string;source:SkillAdoptionSource;expectedImpactDigest:string}
export type SkillAdoptionReceipt={ownerId:string;requestId:string;preview:SkillAdoptionPreview;results:(SkillAdoptionItem&{revision:string})[];createdAt:string}

const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const text=(v:unknown,max=1000):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
const invalid=()=>new WorkError('teloa/invalid-input','团队技能采用请求或记录不完整。')
function exact(v:unknown,keys:readonly string[]):Record<string,unknown>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(key=>!Object.hasOwn(v,key)))throw invalid();return v}
export const skillAdoptionKey=(v:SkillAdoptionItem)=>v.loadId+':'+v.itemInstanceId
export const skillAdoptionCanonical=(v:unknown):string=>JSON.stringify(v,(_key,item)=>isRecord(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:a>b?1:0)):item)
function item(v:Record<string,unknown>):SkillAdoptionItem{if(!uuid(v.loadId)||!uuid(v.itemInstanceId))throw invalid();return {loadId:v.loadId,itemInstanceId:v.itemInstanceId}}
function items<T extends SkillAdoptionItem>(values:unknown,read:(v:unknown)=>T):T[]{
 if(!Array.isArray(values)||!values.length||values.length>100)throw invalid()
 const rows=values.map(read).sort((a,b)=>skillAdoptionKey(a).localeCompare(skillAdoptionKey(b)))
 if(new Set(rows.map(skillAdoptionKey)).size!==rows.length)throw invalid()
 return rows
}
export function readSkillAdoptionSource(value:unknown):SkillAdoptionSource{
 if(!isRecord(value))throw invalid()
 if(value.kind==='restore'){const row=exact(value,['kind','requestId']);if(!uuid(row.requestId))throw invalid();return {kind:'restore',requestId:row.requestId}}
 const row=exact(value,['kind','changes']);if(row.kind!=='select')throw invalid()
 return {kind:'select',changes:items(row.changes,value=>{const change=exact(value,['loadId','itemInstanceId','targetInstallationId']);if(!uuid(change.targetInstallationId))throw invalid();return {...item(change),targetInstallationId:change.targetInstallationId}})}
}
export function readSkillAdoptionCommand(value:unknown):SkillAdoptionCommand{
 const row=exact(value,['requestId','source','expectedImpactDigest']);if(!uuid(row.requestId)||!hash(row.expectedImpactDigest))throw invalid()
 return {requestId:row.requestId,source:readSkillAdoptionSource(row.source),expectedImpactDigest:row.expectedImpactDigest}
}
export function readSkillAdoptionVersion(value:unknown):SkillAdoptionVersion{
 const row=exact(value,['installationId','nativeName','resourceId','resourceVersion','installationVersion','bundleHash','trustHash','publisher','availability','availabilityVersion'])
 if(!uuid(row.installationId)||typeof row.nativeName!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.nativeName)||!text(row.resourceId,120)||!text(row.resourceVersion,80)||!positive(row.installationVersion)||!hash(row.bundleHash)||row.trustHash!==null&&!hash(row.trustHash)||row.publisher!==null&&!text(row.publisher)||row.availability!=='enabled'&&row.availability!=='disabled'||!positive(row.availabilityVersion))throw invalid()
 return row as SkillAdoptionVersion
}
function stateFields(row:Record<string,unknown>):SkillAdoptionState{
 const identity=item(row)
 if(!isBusinessScopeKey(row.scope)||!text(row.teamTitle)||!text(row.title)||!uuid(row.revision)||!Array.isArray(row.employees)||row.employees.length>1000)throw invalid()
 const employees=row.employees.map(value=>{const employee=exact(value,['id','name','version']);if(!uuid(employee.id)||!text(employee.name)||!positive(employee.version))throw invalid();return {id:employee.id,name:employee.name,version:employee.version}})
 if(new Set(employees.map(e=>e.id)).size!==employees.length)throw invalid()
 return {...identity,scope:row.scope,teamTitle:row.teamTitle,title:row.title,revision:row.revision,current:readSkillAdoptionVersion(row.current),employees}
}
const stateKeys=['loadId','itemInstanceId','scope','teamTitle','title','revision','current','employees'] as const
export function readSkillAdoptionState(value:unknown):SkillAdoptionState{return stateFields(exact(value,stateKeys))}
export function readSkillAdoptionPreview(value:unknown):SkillAdoptionPreview{
 const row=exact(value,['ownerId','source','changes','impactDigest']);if(!text(row.ownerId,128)||!hash(row.impactDigest))throw invalid()
 const source=readSkillAdoptionSource(row.source),changes=items(row.changes,value=>{const effect=exact(value,[...stateKeys,'target']),state=stateFields(effect),target=readSkillAdoptionVersion(effect.target);if(state.current.nativeName!==target.nativeName||state.current.installationId===target.installationId)throw invalid();return {...state,target}})
 if(source.kind==='select'&&skillAdoptionCanonical(source.changes)!==skillAdoptionCanonical(changes.map(change=>({loadId:change.loadId,itemInstanceId:change.itemInstanceId,targetInstallationId:change.target.installationId}))))throw invalid()
 return {ownerId:row.ownerId,source,changes,impactDigest:row.impactDigest}
}
export function readSkillAdoptionReceipt(value:unknown):SkillAdoptionReceipt{
 const row=exact(value,['ownerId','requestId','preview','results','createdAt']);if(!text(row.ownerId,128)||!uuid(row.requestId)||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt))||new Date(row.createdAt).toISOString()!==row.createdAt)throw invalid()
 const preview=readSkillAdoptionPreview(row.preview),results=items(row.results,value=>{const result=exact(value,['loadId','itemInstanceId','revision']);if(!uuid(result.revision))throw invalid();return {...item(result),revision:result.revision}})
 if(preview.ownerId!==row.ownerId||results.length!==preview.changes.length||results.some((r,index)=>skillAdoptionKey(r)!==skillAdoptionKey(preview.changes[index]!)||r.revision===preview.changes[index]!.revision)||new Set(results.map(r=>r.revision)).size!==results.length)throw invalid()
 return {ownerId:row.ownerId,requestId:row.requestId,preview,results,createdAt:row.createdAt}
}
