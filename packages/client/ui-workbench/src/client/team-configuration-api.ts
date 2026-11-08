import {WorkError,isRecord,isBusinessScopeKey,sha256Digest,industryUpdateCanonical,readTeamConfigurationRevision,readTeamConfigurationHistory,readTeamConfigurationComparison,type TeamConfigurationRevision} from '@teloa/contract'
type Call=(endpoint:string,payload:unknown)=>Promise<unknown>
export type TeamConfigurationApi=ReturnType<typeof createTeamConfigurationApi>
const bad=()=>new WorkError('teloa/invalid-host-response','团队资源组合返回的身份或摘要不一致。')
const digest=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
export function createTeamConfigurationApi(call:Call,owner:string){
 const scopeValid=(scope:string)=>{if(!isBusinessScopeKey(scope)||!owner?.trim())throw new WorkError('teloa/invalid-input','需要明确的本人及业务范围。')}
 const revision=async(value:unknown,scope:string):Promise<TeamConfigurationRevision>=>{try{const result=readTeamConfigurationRevision(value),{hash,...body}=result;if(result.ownerId!==owner||result.scope!==scope||hash!==await digest(body)||result.snapshotHash!==await digest(result.snapshot))throw bad();return result}catch{throw bad()}}
 return {
  async current(scope:string){scopeValid(scope);const value=await call('team-configuration/current',{scope});if(!isRecord(value)||Object.keys(value).length!==2||typeof value.matchesCurrent!=='boolean'||value.revision===null&&value.matchesCurrent)throw bad();return {revision:value.revision===null?null:await revision(value.revision,scope),matchesCurrent:value.matchesCurrent}},
  async get(scope:string,version:number){scopeValid(scope);if(!positive(version))throw new WorkError('teloa/invalid-input','需要有效的配置修订号。');const result=await revision(await call('team-configuration/get',{scope,version}),scope);if(result.version!==version)throw bad();return result},
  async compare(scope:string,version:number){
   scopeValid(scope);if(!positive(version))throw new WorkError('teloa/invalid-input','需要有效的配置修订号。')
   const response=await call('team-configuration/compare',{scope,version})
   try{const result=readTeamConfigurationComparison(response),{comparisonHash,...body}=result;await revision(result.target,scope);if(result.target.version!==version||comparisonHash!==await digest(body))throw bad();return result}catch{throw bad()}
  },
  async history(scope:string,options:{before?:number;limit?:number}={}){
   scopeValid(scope);const {before,limit=20}=options;if(!positive(limit)||limit>100||before!==undefined&&!positive(before))throw new WorkError('teloa/invalid-input','配置历史分页参数不正确。')
   const response=await call('team-configuration/history',{scope,limit,...(before===undefined?{}:{before})})
   try{const result=readTeamConfigurationHistory(response);if(result.items.length>limit||result.items.some(item=>item.ownerId!==owner||item.scope!==scope||before!==undefined&&item.version>=before))throw bad();return result}catch{throw bad()}
  },
 }
}
