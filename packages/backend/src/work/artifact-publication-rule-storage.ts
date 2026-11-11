import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {readArtifactPublicationRule,readArtifactPublicationJob,type ArtifactPublicationRule,type ArtifactPublicationJob} from '@teloa/contract'
import {teamNewWorkRejections} from './team-work-lifecycle.ts'
import type {ArtifactProvenance,ArtifactSourceReference} from './artifact-provenance.ts'
import {workRequestChildId} from './conversation-work-task-protection.ts'
import {initializeArtifactPublicationRuleLifecycle} from './artifact-publication-rule-lifecycle.ts'

export function publicationRuleRow(row:Record<string,any>):ArtifactPublicationRule{return readArtifactPublicationRule(row.snapshot)}
export function publicationJobRow(row:Record<string,any>):ArtifactPublicationJob{return readArtifactPublicationJob({id:row.id,ruleId:row.rule_id,ruleVersion:row.rule_version,ruleName:publicationRuleRow(row).name,source:{artifactId:row.artifact_id,version:row.artifact_version},state:row.state,attempts:row.attempts,publicationId:row.publication_id,error:row.error,createdAt:row.created_at.toISOString(),updatedAt:row.updated_at.toISOString()})}
export const publicationJobSelect='select j.*,v.snapshot from teloa_artifact_publication_jobs j join teloa_artifact_publication_rule_versions v on v.owner_id=j.owner_id and v.rule_id=j.rule_id and v.version=j.rule_version'

/** 与成果版本一起提交；只登记此时已启用的规则，旧成果不会因新建规则而自动发布。 */
export async function enqueueArtifactPublicationRules(db:PoolClient,owner:string,source:ArtifactSourceReference,provenance:ArtifactProvenance,sessions:readonly string[],now:string){
 if(!sessions.length||!provenance.projects.length)return
 const rows=(await db.query(`select v.snapshot from teloa_artifact_publication_rules h join teloa_artifact_publication_rule_versions v using(owner_id,rule_id,version)
  where h.owner_id=$1 and v.snapshot->>'enabled'='true' and v.snapshot->'source'->>'projectId'=any($2::text[]) order by h.rule_id for share of h`,[owner,[...new Set(provenance.projects.map(p=>p.projectId))]])).rows
 const rules=rows.map(publicationRuleRow),rejections=await teamNewWorkRejections(db,owner,rules.flatMap(rule=>[rule.source.scope,rule.target.scope]))
 for(const rule of rules){const id=workRequestChildId(source.artifactId,'publication-rule:'+source.version,rule.id+':'+rule.version)
  // 停止触发新发布不妨碍原工作保存成果；清除和暂时锁冲突则不能新增任何引用。
  const reason=rejections.get(rule.source.scope)??rejections.get(rule.target.scope),error=reason?{code:reason.code,message:reason.message}:null
  await db.query(`insert into teloa_artifact_publication_jobs(owner_id,id,rule_id,rule_version,artifact_id,artifact_version,session_ids,state,attempts,publication_id,error,created_at,updated_at)
   values($1,$2,$3,$4,$5,$6,$7,$9,0,null,$10,$8,$8) on conflict(owner_id,id) do nothing`,[owner,id,rule.id,rule.version,source.artifactId,source.version,[...new Set(sessions)],now,error?'cancelled':'pending',error?JSON.stringify(error):null])
 }
}
export async function initializeArtifactPublicationRules(pool:Pool){await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists teloa_artifact_publication_rule_versions(owner_id text not null,rule_id uuid not null,version integer not null check(version>0),snapshot jsonb not null,primary key(owner_id,rule_id,version));
 create table if not exists teloa_artifact_publication_rules(owner_id text not null,rule_id uuid not null,version integer not null,primary key(owner_id,rule_id),foreign key(owner_id,rule_id,version) references teloa_artifact_publication_rule_versions(owner_id,rule_id,version));
 create table if not exists teloa_artifact_publication_rule_commands(owner_id text not null,request_id uuid not null,input jsonb not null,result jsonb not null,primary key(owner_id,request_id));
 create table if not exists teloa_artifact_publication_jobs(owner_id text not null,id uuid not null,rule_id uuid not null,rule_version integer not null,artifact_id uuid not null,artifact_version integer not null,session_ids text[] not null,state text not null check(state in ('pending','failed','completed','cancelled')),attempts integer not null check(attempts>=0),publication_id uuid,error jsonb,created_at timestamptz not null,updated_at timestamptz not null,
  primary key(owner_id,id),unique(owner_id,rule_id,rule_version,artifact_id,artifact_version),foreign key(owner_id,rule_id,rule_version) references teloa_artifact_publication_rule_versions(owner_id,rule_id,version),foreign key(owner_id,artifact_id,artifact_version) references teloa_artifact_versions(owner_id,artifact_id,number),foreign key(owner_id,publication_id) references teloa_artifact_publications(owner_id,artifact_id),check((state='completed')=(publication_id is not null)),check((state in ('failed','cancelled'))=(error is not null)));
 create index if not exists teloa_artifact_publication_jobs_pending on teloa_artifact_publication_jobs(owner_id,created_at,id) where state='pending';
 create index if not exists teloa_artifact_publication_jobs_owner_history on teloa_artifact_publication_jobs(owner_id,created_at desc,id desc);
 create index if not exists teloa_artifact_publication_jobs_history on teloa_artifact_publication_jobs(owner_id,rule_id,created_at desc,id desc);
 create index if not exists teloa_artifact_publication_jobs_artifact_history on teloa_artifact_publication_jobs(owner_id,artifact_id,created_at desc,id desc);
 create or replace function teloa_protect_artifact_publication_rule_history() returns trigger language plpgsql as $$ begin
  if TG_OP='DELETE' and teloa_team_purge_row_admitted(TG_TABLE_NAME,to_jsonb(old),
   case TG_TABLE_NAME when 'teloa_artifact_publication_rules' then jsonb_build_object('owner_id',old.owner_id,'rule_id',to_jsonb(old)->'rule_id')
    when 'teloa_artifact_publication_rule_versions' then jsonb_build_object('owner_id',old.owner_id,'rule_id',to_jsonb(old)->'rule_id','version',to_jsonb(old)->'version')
    when 'teloa_artifact_publication_rule_commands' then jsonb_build_object('owner_id',old.owner_id,'request_id',to_jsonb(old)->'request_id') end) then return old;end if;
  raise exception 'publication rule history is immutable'; end $$;
 drop trigger if exists teloa_artifact_publication_rule_head_delete on teloa_artifact_publication_rules;
 create trigger teloa_artifact_publication_rule_head_delete before delete on teloa_artifact_publication_rules for each row execute function teloa_protect_artifact_publication_rule_history();
 drop trigger if exists teloa_artifact_publication_rule_history_immutable on teloa_artifact_publication_rule_versions;
 create trigger teloa_artifact_publication_rule_history_immutable before update or delete on teloa_artifact_publication_rule_versions for each row execute function teloa_protect_artifact_publication_rule_history();
 drop trigger if exists teloa_artifact_publication_rule_commands_immutable on teloa_artifact_publication_rule_commands;
 create trigger teloa_artifact_publication_rule_commands_immutable before update or delete on teloa_artifact_publication_rule_commands for each row execute function teloa_protect_artifact_publication_rule_history();
 create or replace function teloa_protect_artifact_publication_job() returns trigger language plpgsql as $$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','id'])}
  if TG_OP='DELETE' or old.state='completed' or new.owner_id<>old.owner_id or new.id<>old.id or new.rule_id<>old.rule_id or new.rule_version<>old.rule_version or new.artifact_id<>old.artifact_id or new.artifact_version<>old.artifact_version or new.session_ids<>old.session_ids or new.created_at<>old.created_at then raise exception 'publication execution identity and completed receipts are immutable'; end if;return new;
 end $$;
 drop trigger if exists teloa_artifact_publication_job_identity on teloa_artifact_publication_jobs;
 create trigger teloa_artifact_publication_job_identity before update or delete on teloa_artifact_publication_jobs for each row execute function teloa_protect_artifact_publication_job();
`);await initializeArtifactPublicationRuleLifecycle(pool)}
