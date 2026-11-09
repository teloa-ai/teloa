import {artifactInput,readArtifactPublicationRule,readArtifactPublicationRuleSave,readArtifactPublicationJob,readArtifactPublicationJobRetry,readArtifactPublicationJobCursor,WorkError,type ArtifactPublicationRuleSave,type ArtifactPublicationJobRetry,type ArtifactPublicationRuleDefinition} from '@teloa/contract'
import type {ArtifactSaveJournal} from './artifact-api.ts'
import {recoveryStorageError} from './recovery-error.ts'
type Pending={kind:'save';input:ArtifactPublicationRuleSave}|{kind:'retry';input:ArtifactPublicationJobRetry}
type Call=(method:string,payload:unknown)=>Promise<unknown>
const schema='teloa.artifact-publication-rules/v1',same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
function checked(value:unknown):Pending{const r=artifactInput(value,['kind','input']);if(r.kind==='save')return {kind:'save',input:readArtifactPublicationRuleSave(r.input)};if(r.kind==='retry')return {kind:'retry',input:readArtifactPublicationJobRetry(r.input)};throw recoveryStorageError()}
export function createArtifactPublicationRuleApi(call:Call,journal?:ArtifactSaveJournal){
 let busy=false
 const read=()=>{const raw=journal?.read();if(!raw)return undefined;try{if(raw.length>20000)throw Error();const r=artifactInput(JSON.parse(raw),['schema','pending']);if(r.schema!==schema)throw Error();return checked(r.pending)}catch{throw recoveryStorageError()}}
 const locked=async<T>(run:()=>T):Promise<T>=>{if(!journal?.exclusive)throw new WorkError('teloa/dependency-unavailable','发布规则请求尚未接入持久恢复，请稍后重试。');return journal.exclusive(run)}
 const finish=(request:Pending)=>locked(()=>{if(same(read(),request))journal!.clear?.()})
 const send=async(request:Pending)=>{
  if(busy)throw new WorkError('teloa/conflict','发布规则请求正在核对。');busy=true
  try{
   const response=await call('artifacts/publication/rules/'+request.kind,request.input)
   const result=request.kind==='save'?readArtifactPublicationRule(response):readArtifactPublicationJob(response)
   if(request.kind==='save'){
    const rule=readArtifactPublicationRule(result),{name,enabled,source,target}=rule
    if(rule.id!==request.input.ruleId||rule.version!==request.input.expectedVersion+1||!same({name,enabled,source,target},request.input.definition))throw new WorkError('teloa/host-unavailable','规则回执与原请求不一致，请核对原请求。')
   }else{const job=readArtifactPublicationJob(result);if(job.id!==request.input.jobId||job.attempts!==request.input.expectedAttempts||job.state!=='pending')throw new WorkError('teloa/host-unavailable','重试回执与原请求不一致。')}
   await finish(request);return result
  }catch(error){if(error&&typeof error==='object'&&'rejected'in error&&error.rejected===true&&'code'in error&&['teloa/invalid-input','teloa/forbidden','teloa/conflict','teloa/version-conflict'].includes(String(error.code)))await finish(request);throw error}finally{busy=false}
 }
 const begin=async(request:Pending)=>{const pending=await locked(()=>{const previous=read();if(previous&&!same(previous,request))throw new WorkError('teloa/conflict','请先核对原规则请求，再进行新的修改。');if(!previous)journal!.write(JSON.stringify({schema,pending:request}));return previous??request});return send(pending)}
 return {
  pending:read,
  recoveryError:()=>{try{read();return undefined}catch(error){return error}},
  recover:async()=>{const request=await locked(()=>read());if(!request)throw new WorkError('teloa/conflict','没有待核对的规则请求。');return send(request)},
  clearCorrupt:async()=>locked(()=>{try{read()}catch{journal!.clear?.()}}),
  save:(ruleId:string,expectedVersion:number,definition:ArtifactPublicationRuleDefinition)=>begin({kind:'save',input:readArtifactPublicationRuleSave({requestId:crypto.randomUUID(),ruleId,expectedVersion,definition})}),
  retry:(jobId:string,expectedAttempts:number)=>begin({kind:'retry',input:readArtifactPublicationJobRetry({requestId:crypto.randomUUID(),jobId,expectedAttempts})}),
  async list(){const value=await call('artifacts/publication/rules/list',{});if(!Array.isArray(value)||value.length>100)throw new WorkError('teloa/host-unavailable','规则目录不完整。');const rows=value.map(readArtifactPublicationRule);if(new Set(rows.map(row=>row.id)).size!==rows.length||new Set(rows.map(row=>row.ownerId)).size>1)throw new WorkError('teloa/host-unavailable','规则目录身份不一致。');return rows},
  async jobs(input:{ruleId?:string;artifactId?:string;cursor?:{id:string;createdAt:string};limit?:number}={}){
   const r=artifactInput(await call('artifacts/publication/rules/jobs',input),['items','nextCursor']);if(!Array.isArray(r.items)||r.items.length>(input.limit??20))throw new WorkError('teloa/host-unavailable','发布执行目录不完整。')
   const items=r.items.map(readArtifactPublicationJob),nextCursor=r.nextCursor===null?null:readArtifactPublicationJobCursor(r.nextCursor)
   if(items.some(job=>input.ruleId&&job.ruleId!==input.ruleId||input.artifactId&&job.source.artifactId!==input.artifactId)||new Set(items.map(job=>job.id)).size!==items.length||nextCursor&&(!items.length||!same(nextCursor,{id:items.at(-1)!.id,createdAt:items.at(-1)!.createdAt})))throw new WorkError('teloa/host-unavailable','发布执行目录与请求不一致。')
   return {items,nextCursor}
  },
 }
}
export type ArtifactPublicationRuleApi=ReturnType<typeof createArtifactPublicationRuleApi>
