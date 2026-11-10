import {WorkError,industryUpdateCanonical,sha256Digest,readTeamPurgeImpactRequest,readTeamPurgeImpact} from '@teloa/contract'
export function createTeamPurgeImpactApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,owner:string){return {
 async inspect(scope:string){
  const request=readTeamPurgeImpactRequest({scope}),raw=await call('team-work/purge/impact',request)
  try{const value=readTeamPurgeImpact(raw),{impactHash,...body}=value,digest=Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(body)))),byte=>byte.toString(16).padStart(2,'0')).join('');if(value.ownerId!==owner||value.scope!==scope||impactHash!==digest)throw Error();return value}catch{throw new WorkError('teloa/invalid-host-response','清除影响回包与当前业务不一致。')}
 },
}}
export type TeamPurgeImpactApi=ReturnType<typeof createTeamPurgeImpactApi>
