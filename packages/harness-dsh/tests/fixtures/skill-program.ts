import {createHash,randomUUID} from 'node:crypto'
import type {SkillInstallSourceBundle} from '@teloa/backend'
import type {SkillProgramAuthorization} from '../../src/skill-program-runner.ts'
import {prepareSkillProgram} from '../../src/skill-program-source.ts'
export const skillHash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
export function scriptFixture(code:string,applications=[{application:'example.apps/logs',operation:'search'}],extra:Record<string,string>={}){
 const ownerId=randomUUID(),contentId=randomUUID(),installationId=randomUUID()
 const manifest={format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'scripts/main.mjs',applications}]}
 const contents={'SKILL.md':'---\nname: test-script\ndescription: Managed script\n---\nRun the declared script.', 'teloa.skill-program.json':JSON.stringify(manifest),'scripts/main.mjs':code,...extra}
 const files=Object.entries(contents).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,value])=>({path,bytes:Buffer.from(value),hash:skillHash(value)})),bundleHash=skillHash(JSON.stringify(files.map(file=>[file.path,file.hash])))
 const bundle:SkillInstallSourceBundle={ownerId,entryPath:'SKILL.md',source:{kind:'atomic',contentId,contentHash:skillHash('content'),resourceId:'test-script',resourceVersion:'1.0.0'},files,bundleHash}
 const source={skill:'test-script',installationId,bundleHash},prepared=prepareSkillProgram(source,bundle,'main')
 const authority:SkillProgramAuthorization={ownerId,subject:{kind:'employee',id:randomUUID()},runId:randomUUID(),invocationId:'call-'+randomUUID(),programDigest:prepared.digest,permissionVersion:1,availabilityVersion:1,state:'granted'}
 return {bundle,source,prepared,authority,manifest}
}
