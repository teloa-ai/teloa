export const employeeProfileSchema = `
  ALTER TABLE team_employees ADD COLUMN profile_revision integer NOT NULL DEFAULT 0;
  CREATE TABLE employee_profile_editions(
    id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),employee_id uuid NOT NULL REFERENCES team_employees,revision integer NOT NULL CHECK(revision>0),
    name text NOT NULL,duties text NOT NULL,scope text NOT NULL,avatar_key text,
    changed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(employee_id,revision));
  CREATE TABLE employee_profile_requests(
    employee_id uuid NOT NULL REFERENCES team_employees,request_id uuid NOT NULL,input_digest text NOT NULL,
    revision integer NOT NULL CHECK(revision>=0),PRIMARY KEY(employee_id,request_id));
  ALTER TABLE team_employees ADD COLUMN role_version_id uuid REFERENCES employee_profile_editions(id);
  ALTER TABLE employee_api_grants ADD COLUMN role_version_id uuid REFERENCES employee_profile_editions(id);
  CREATE VIEW current_employee_profiles AS
    SELECT e.id,e.team_id,e.resource_id,e.identity_id,e.name,e.status,e.profile_revision,p.avatar_key,
      v.definition - 'dependencies' - 'definition' - 'description' AS template,
      CASE WHEN p.revision IS NULL THEN v.definition->'definition'
        ELSE (v.definition->'definition') || jsonb_build_object('duties',p.duties,'scope',p.scope) END AS definition
    FROM team_employees e JOIN team_resources r ON r.id=e.resource_id AND r.team_id=e.team_id
    JOIN team_versions v ON v.id=r.version_id
    LEFT JOIN employee_profile_editions p ON p.employee_id=e.id AND p.revision=e.profile_revision;
  CREATE VIEW employee_work_roles AS
    SELECT p.id,p.team_id,t.workspace_id,jsonb_build_object('id',p.id,'name',p.name,'team',t.name) || p.definition AS role
    FROM current_employee_profiles p JOIN visible_teams t ON t.id=p.team_id WHERE NOT t.is_example;
  ALTER TABLE work_turns ADD COLUMN employee_profile jsonb;
  CREATE TABLE employee_dialogue_roles(execution_id uuid PRIMARY KEY REFERENCES executions,role jsonb NOT NULL);
  INSERT INTO employee_dialogue_roles(execution_id,role)
    SELECT x.id,p.role
    FROM executions x JOIN employee_dialogues d ON d.conversation_id=x.conversation_id
    JOIN employee_work_roles p ON p.id=d.employee_id
    JOIN execution_commands cmd ON cmd.execution_id=x.id AND cmd.payload#>>'{action,kind}'='employeeDialogue'
    WHERE x.state NOT IN ('completed','cancelled','failed');
`
