import type {Pool} from 'pg'

/** 新格式定义和运行许可分别保存；不扫描或回填安装前的文件。 */
export async function initializeSkillPrograms(pool:Pool):Promise<void>{
 await pool.query(`
  create table if not exists teloa_skill_program_definitions(
   owner_id text not null,installation_id uuid not null,definition jsonb not null check(jsonb_typeof(definition)='object'),record_hash text not null check(record_hash ~ '^[a-f0-9]{64}$'),
   primary key(owner_id,installation_id),foreign key(installation_id,owner_id) references teloa_skill_installations(id,owner_id) on delete cascade
  );
  create table if not exists teloa_skill_program_permissions(
   owner_id text not null,installation_id uuid not null,version integer not null check(version>0),value jsonb not null check(jsonb_typeof(value)='object'),record_hash text not null check(record_hash ~ '^[a-f0-9]{64}$'),
   primary key(owner_id,installation_id),foreign key(owner_id,installation_id) references teloa_skill_program_definitions(owner_id,installation_id) on delete cascade
  );
  create table if not exists teloa_skill_program_permission_requests(
   owner_id text not null,request_id uuid not null,installation_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),
   result jsonb not null check(jsonb_typeof(result)='object'),created_at timestamptz not null,record_hash text not null check(record_hash ~ '^[a-f0-9]{64}$'),primary key(owner_id,request_id)
  );
  create or replace function teloa_skill_program_immutable() returns trigger language plpgsql as $$begin raise exception 'immutable skill program record';end$$;
  drop trigger if exists teloa_skill_program_definition_immutable on teloa_skill_program_definitions;
  create trigger teloa_skill_program_definition_immutable before update on teloa_skill_program_definitions for each row execute function teloa_skill_program_immutable();
  drop trigger if exists teloa_skill_program_receipt_immutable on teloa_skill_program_permission_requests;
  create trigger teloa_skill_program_receipt_immutable before update on teloa_skill_program_permission_requests for each row execute function teloa_skill_program_immutable()
 `)
}
