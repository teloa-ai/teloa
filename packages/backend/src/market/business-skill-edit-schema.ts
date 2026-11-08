import type {Pool} from 'pg'

export async function initializeBusinessSkillEdits(pool:Pool){
 await pool.query(`create table if not exists teloa_business_skill_edits(
  owner_id text not null,request_id uuid not null,scope text not null check(scope<>'general'),
  source_installation_id uuid not null references teloa_skill_installations(id),
  request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),basis jsonb not null check(jsonb_typeof(basis)='object'),branch_id text not null check(branch_id ~ '^derived-[a-f0-9]{32}$'),revision integer not null check(revision>0),
  target_installation_id uuid references teloa_skill_installations(id),adoption_command jsonb check(adoption_command is null or jsonb_typeof(adoption_command)='object'),
  phase text not null check(phase in ('prepared','saved','applied')),record_hash text not null check(record_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null,updated_at timestamptz not null,
  primary key(owner_id,request_id),unique(owner_id,scope,branch_id,revision),
  check((phase='prepared')=(target_installation_id is null)),check(phase<>'applied' or adoption_command is not null)
 );create index if not exists teloa_business_skill_edit_target on teloa_business_skill_edits(owner_id,scope,target_installation_id)`)
}
