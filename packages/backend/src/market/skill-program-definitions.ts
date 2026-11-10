import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,readSkillProgramBundle,readSkillProgramDefinition,skillProgramManifestPath,skillProgramDigest,type SkillProgramDefinition} from '@teloa/contract'
import type {SkillInstallSourceBundle} from './skill-install-source.ts'
import type {SkillInstallation} from './skill-installations.ts'

export const skillProgramRecordHash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
export const corruptSkillProgram=()=>new WorkError('teloa/storage-corrupt','技能程序定义或许可记录不完整，已停止读取。')
export function validateSkillProgramBundle(bundle:SkillInstallSourceBundle):void{if(bundle.files.some(file=>file.path===skillProgramManifestPath))readSkillProgramBundle(bundle.bundleHash,bundle.files)}
export function installedSkillProgramDefinition(installation:Pick<SkillInstallation,'id'|'ownerId'|'bundleHash'|'native'|'source'>,bundle:SkillInstallSourceBundle):SkillProgramDefinition|null{
 if(installation.ownerId!==bundle.ownerId||installation.bundleHash!==bundle.bundleHash)throw corruptSkillProgram()
 if(!bundle.files.some(file=>file.path===skillProgramManifestPath))return null
 const {manifest}=readSkillProgramBundle(bundle.bundleHash,bundle.files),source={skill:installation.native.name,installationId:installation.id,bundleHash:bundle.bundleHash}
 return readSkillProgramDefinition({source,digest:skillProgramDigest(source),manifest})
}
export function readStoredSkillProgramDefinition(row:Record<string,unknown>,installation:SkillInstallation):SkillProgramDefinition{
 try{
  const value=readSkillProgramDefinition(row.definition)
  if(row.owner_id!==installation.ownerId||row.installation_id!==installation.id||value.source.installationId!==installation.id||value.source.skill!==installation.native.name||value.source.bundleHash!==installation.bundleHash||row.record_hash!==skillProgramRecordHash([installation.ownerId,value]))throw Error()
  return value
 }catch{throw corruptSkillProgram()}
}
export async function storeInstalledSkillProgram(db:PoolClient,installation:SkillInstallation,bundle:SkillInstallSourceBundle):Promise<void>{
 const value=installedSkillProgramDefinition(installation,bundle)
 const prior=(await db.query('select * from teloa_skill_program_definitions where owner_id=$1 and installation_id=$2',[installation.ownerId,installation.id])).rows[0]
 if(prior){if(!value||!isDeepStrictEqual(readStoredSkillProgramDefinition(prior,installation),value))throw corruptSkillProgram();return}
 if(value)await db.query('insert into teloa_skill_program_definitions(owner_id,installation_id,definition,record_hash) values($1,$2,$3,$4)',[installation.ownerId,installation.id,JSON.stringify(value),skillProgramRecordHash([installation.ownerId,value])])
}
