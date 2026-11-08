import type {Pool} from 'pg'

export async function initializeSkillAdoptions(pool:Pool):Promise<void>{
 await pool.query(`
  alter table teloa_skill_install_usages add column if not exists adoption_revision uuid not null default gen_random_uuid();
  create table if not exists teloa_skill_adoption_requests(
   owner_id text not null,request_id uuid not null,request_spec jsonb not null,receipt jsonb not null,
   receipt_digest text not null check(receipt_digest ~ '^[a-f0-9]{64}$'),created_at timestamptz not null,
   primary key(owner_id,request_id)
  );
  create table if not exists teloa_skill_adoption_history_refs(
   owner_id text not null,request_id uuid not null,installation_id uuid not null,
   primary key(owner_id,request_id,installation_id),
   foreign key(owner_id,request_id) references teloa_skill_adoption_requests(owner_id,request_id),
   foreign key(installation_id,owner_id) references teloa_skill_installations(id,owner_id)
  );
  create index if not exists teloa_skill_adoption_history_installation on teloa_skill_adoption_history_refs(owner_id,installation_id);
 `)
}
