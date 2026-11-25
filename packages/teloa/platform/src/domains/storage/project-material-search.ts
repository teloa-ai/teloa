export const projectMaterialSearchSchema = `
  ALTER TABLE project_material_shares ADD COLUMN searchable boolean NOT NULL DEFAULT false,
    ADD COLUMN search_revision integer NOT NULL DEFAULT 0;
  ALTER TABLE dialogue_material_sources ADD COLUMN project_direct boolean NOT NULL DEFAULT false;
  UPDATE dialogue_material_sources SET project_direct=true WHERE project_share_id IS NOT NULL;
  CREATE VIEW project_member_material_editions AS
    SELECT s.id,s.project_id,s.document_id,s.version,s.searchable,p.workspace_id,p.owner_id,
           m.membership_id,e.id AS employee_id,e.team_id
    FROM project_material_shares s JOIN projects p ON p.id=s.project_id
    JOIN project_members m ON m.project_id=p.id JOIN team_employees e ON e.id=m.employee_id
    JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=p.workspace_id AND NOT t.is_example
    JOIN material_documents d ON d.id=s.document_id AND d.workspace_id=p.workspace_id AND d.owner_id=p.owner_id
    WHERE s.removed_at IS NULL AND p.state<>'archived' AND e.status='active';

  CREATE OR REPLACE VIEW visible_dialogue_material_sources AS
    SELECT r.id,r.position,c.id AS conversation_id,c.owner_id,c.workspace_id,m.id AS message_id,m.sequence,
           p.team_id,p.id AS employee_id,r.document_id,r.version,v.title,v.digest,r.passage_start,r.passage_end,
           (r.direct_read OR (share.id IS NOT NULL AND r.project_direct)) AS direct_read,share.id AS project_share,d.project_id
    FROM dialogue_material_sources r JOIN employee_dialogue_inputs issued ON issued.execution_id=r.execution_id
    JOIN executions x ON x.id=r.execution_id JOIN conversations c ON c.id=x.conversation_id AND NOT c.is_side
    JOIN conversation_messages m ON m.id=x.reply_id AND m.conversation_id=c.id AND m.execution_id=x.id AND m.role='assistant'
    JOIN employee_dialogues d ON d.conversation_id=c.id JOIN team_employees p ON p.id=d.employee_id AND p.status='active'
    JOIN visible_teams t ON t.id=p.team_id AND t.workspace_id=c.workspace_id AND NOT t.is_example
    JOIN material_documents doc ON doc.id=r.document_id AND doc.workspace_id=c.workspace_id AND doc.owner_id=c.owner_id
    JOIN material_versions v ON v.document_id=r.document_id AND v.version=r.version
    LEFT JOIN projects project ON project.id=d.project_id AND project.workspace_id=c.workspace_id AND project.owner_id=c.owner_id AND project.state<>'archived'
    LEFT JOIN project_members member ON member.project_id=project.id AND member.employee_id=p.id
    LEFT JOIN project_material_shares share ON share.id=r.project_share_id AND share.project_id=project.id AND share.removed_at IS NULL
      AND (r.project_direct OR share.searchable) AND share.document_id=r.document_id AND share.version=r.version AND member.membership_id=issued.project_membership_id
    LEFT JOIN material_team_uses u ON u.document_id=doc.id AND u.team_id=t.id AND u.active AND (r.direct_read OR u.searchable)
    LEFT JOIN material_employee_grants g ON g.document_id=u.document_id AND g.team_id=u.team_id AND g.employee_id=p.id
      AND g.access IN ('read','edit')
    WHERE (d.project_id IS NULL OR (member.employee_id IS NOT NULL AND
      (issued.project_membership_id IS NULL OR issued.project_membership_id=member.membership_id)))
      AND (share.id IS NOT NULL OR (r.team_issued AND g.employee_id IS NOT NULL AND
        ((v.team_id IS NULL AND (u.version IS NULL OR u.version=v.version)) OR (v.team_id=t.id AND u.local_version=v.version))));
`
