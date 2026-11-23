import { plans, tasks } from '../queries.ts'

// SQL parameters 1 and 2 always name the authenticated workspace and its owner. The same
// conversation and work projections back the original directories and their object pages.
export const objects = `
  WITH owner_teams AS (
    SELECT t.* FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
     WHERE w.id=$1 AND w.owner_id=$2 AND t.archived_at IS NULL
  ), objects(kind,id,title,description,"teamId",version,source,variant,extra) AS (
    SELECT 'conversation',c.id::text,coalesce(c.title,''),coalesce(person.name,''),
      NULL::text,NULL::text,NULL::text,CASE WHEN c.is_primary_assistant THEN 'primary' ELSE 'conversation' END,''
      FROM conversation_directory_titles c LEFT JOIN employee_dialogues ed ON ed.conversation_id=c.id
      LEFT JOIN team_employees person ON person.id=ed.employee_id
      WHERE c.workspace_id=$1 AND c.owner_id=$2 AND c.archived_at IS NULL
    UNION ALL SELECT 'group',g.id::text,g.name,'',NULL,NULL,NULL,'group','' FROM discussion_groups g
      WHERE g.workspace_id=$1 AND g.owner_id=$2
    UNION ALL SELECT 'task',id::text,title,"teamName","teamId"::text,NULL,NULL,state,
      concat_ws(' ',goal,"employeeName") FROM (${tasks}) task WHERE workspace=$1 AND owner=$2
    UNION ALL SELECT 'plan',id::text,title,"teamName","teamId"::text,NULL,NULL,state,
      concat_ws(' ',description,"employeeName") FROM (${plans}) plan WHERE workspace=$1 AND owner=$2
    UNION ALL SELECT 'role',e.id::text,e.name,t.name,t.id::text,NULL,NULL,e.status,
      coalesce(v.definition->'definition'->>'duties','') FROM team_employees e
      JOIN owner_teams t ON t.id=e.team_id JOIN team_resources r ON r.id=e.resource_id JOIN team_versions v ON v.id=r.version_id
    UNION ALL SELECT 'business',t.id::text,t.name,'',t.id::text,NULL,NULL,'team','' FROM owner_teams t
    UNION ALL SELECT 'knowledge',d.id::text,v.title,'',NULL,v.version::text,NULL,'original',''
      FROM material_documents d JOIN material_versions v ON v.document_id=d.id AND v.version=d.head
      WHERE d.workspace_id=$1 AND d.owner_id=$2 AND v.format='markdown'
    UNION ALL SELECT 'knowledge',d.id::text,v.title,t.name,t.id::text,v.version::text,NULL,'team',''
      FROM material_team_uses u JOIN owner_teams t ON t.id=u.team_id JOIN material_documents d ON d.id=u.document_id
      JOIN material_versions v ON v.document_id=d.id AND v.version=coalesce(u.local_version,u.version,d.head)
      WHERE d.workspace_id=$1 AND d.owner_id=$2 AND u.active AND u.searchable AND v.format='markdown'
    UNION ALL SELECT kind,id,title,description,"teamId",version,source,variant,''
      FROM jsonb_to_recordset($3::jsonb) AS attached(kind text,id text,title text,description text,"teamId" text,version text,source text,variant text)
  )`
