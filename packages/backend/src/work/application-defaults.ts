import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'

/** 默认选择可以移除，但版本不能复用；旧页面和在途快照不能因删除后重建遇到同一代次。 */
export async function nextApplicationDefaultVersion(db:PoolClient,owner:string,subject:string,application:string,current:number):Promise<number>{
 return (await advanceApplicationDefaultVersions(db,owner,[{subject,application,current}]))[0]!.version
}
export async function advanceApplicationDefaultVersions(db:PoolClient,owner:string,changes:{subject:string;application:string;current:number}[]):Promise<{subject:string;application:string;version:number}[]>{
 const limit=()=>new WorkError('teloa/conflict','默认连接选择版本已达上限。')
 if(changes.some(c=>c.current>=2147483647))throw limit()
 const rows=(await db.query(`insert into teloa_application_default_versions(owner_id,subject_key,application,version)
  select $1,subject,application,current+1 from jsonb_to_recordset($2::jsonb) c(subject text,application text,current integer)
  on conflict(owner_id,subject_key,application) do update set version=greatest(teloa_application_default_versions.version,excluded.version-1)+1
  where greatest(teloa_application_default_versions.version,excluded.version-1)<2147483647 returning subject_key subject,application,version`,[owner,JSON.stringify(changes)])).rows
 if(rows.length!==changes.length)throw limit();return rows
}
