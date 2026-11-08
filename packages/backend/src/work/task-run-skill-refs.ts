import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {readEnabledSkillInstallation,readInstalledSkillInstallation,readStoredSkillInstallation} from '../market/skill-installations.ts'
import {readManagedRunSkill,type ManagedRunSkillFile,type RunSkill} from './task-run-skills.ts'

const hex=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const digest=(ownerId:string,runId:string,installationId:string,name:string,bundleHash:string,files:readonly ManagedRunSkillFile[])=>createHash('sha256').update(JSON.stringify([ownerId,runId,installationId,name,bundleHash,files])).digest('hex')
const corrupt=()=>new WorkError('teloa/storage-corrupt','执行技能安装引用损坏，已停止读取。')

export async function initializeTaskRunSkillRefs(pool:Pool){await pool.query(`create table if not exists teloa_task_run_skill_refs(
 owner_id text not null,run_id uuid not null references teloa_task_runs(id),installation_id uuid not null references teloa_skill_installations(id),
 name text not null,bundle_hash text not null check(bundle_hash ~ '^[a-f0-9]{64}$'),files jsonb not null check(jsonb_typeof(files)='array'),
 ref_digest text not null check(ref_digest ~ '^[a-f0-9]{64}$'),primary key(run_id,name)
)`)}

function assertInstallation(skill:RunSkill,installation:Awaited<ReturnType<typeof readInstalledSkillInstallation>>){
 if(!skill.managed||installation.id!==skill.managed.installationId||installation.bundleHash!==skill.managed.bundleHash||installation.native.name!==skill.name||installation.native.bodyHash!==skill.sha256)throw corrupt()
}

export async function writeTaskRunSkillRefs(db:PoolClient,ownerId:string,runId:string,skills:readonly RunSkill[]){
 for(const skill of skills){
  if(!skill.managed)continue
  const installation=await readEnabledSkillInstallation(db,ownerId,skill.managed.installationId);assertInstallation(skill,installation)
  const refDigest=digest(ownerId,runId,installation.id,skill.name,skill.managed.bundleHash,skill.managed.files)
  await db.query('insert into teloa_task_run_skill_refs(owner_id,run_id,installation_id,name,bundle_hash,files,ref_digest) values($1,$2,$3,$4,$5,$6,$7)',[ownerId,runId,installation.id,skill.name,skill.managed.bundleHash,JSON.stringify(skill.managed.files),refDigest])
 }
}

export async function verifyTaskRunSkillRefs(db:PoolClient,ownerId:string,runId:string,skills:readonly RunSkill[]){
 await verifyTaskRunsSkillRefs(db,ownerId,[{id:runId,skills}])
}

/** 同一安装可被多项在途工作共享：批量核对引用，每个不可变安装只读取一次。 */
export async function verifyTaskRunsSkillRefs(db:PoolClient,ownerId:string,runs:readonly {id:string;skills:readonly RunSkill[]}[]){
 if(!runs.length)return
 const expected=new Map(runs.map(run=>[run.id,new Map(run.skills.filter(skill=>skill.managed).map(skill=>[skill.name,skill]))]))
 if(expected.size!==runs.length)throw corrupt()
 const rows=(await db.query('select owner_id,run_id,installation_id,name,bundle_hash,files,ref_digest from teloa_task_run_skill_refs where run_id=any($1::uuid[]) order by run_id,name',[runs.map(run=>run.id)])).rows
 if(rows.length!==[...expected.values()].reduce((n,skills)=>n+skills.size,0))throw corrupt()
 const ids=[...new Set(runs.flatMap(run=>run.skills.flatMap(skill=>skill.managed?[skill.managed.installationId]:[])))]
 const installations=new Map<string,Awaited<ReturnType<typeof readInstalledSkillInstallation>>>()
 if(ids.length)for(const row of (await db.query('select * from teloa_skill_installations where id=any($1::uuid[])',[ids])).rows){
  const installation=readStoredSkillInstallation(row,ownerId)
  if(installation.state!=='installed')throw new WorkError('teloa/conflict','技能安装尚未完成，不能固定到执行。')
  installations.set(installation.id,installation)
 }
 for(const row of rows){
  const skills=typeof row.run_id==='string'?expected.get(row.run_id):undefined,skill=typeof row.name==='string'?skills?.get(row.name):undefined
  if(!skill||row.owner_id!==ownerId||typeof row.installation_id!=='string'||!hex(row.bundle_hash)||!hex(row.ref_digest))throw corrupt()
  let fixed;try{fixed=readManagedRunSkill({installationId:row.installation_id,bundleHash:row.bundle_hash,files:row.files})}catch{throw corrupt()}
  if(JSON.stringify(fixed)!==JSON.stringify(skill.managed)||row.ref_digest!==digest(ownerId,row.run_id,fixed.installationId,skill.name,fixed.bundleHash,fixed.files))throw corrupt()
  const installation=installations.get(fixed.installationId);if(!installation)throw corrupt()
  assertInstallation(skill,installation);skills!.delete(skill.name)
 }
 if([...expected.values()].some(skills=>skills.size))throw corrupt()
}
