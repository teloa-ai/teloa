export const dialogueMaterialSourceSchema = `
  CREATE TABLE dialogue_material_sources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    execution_id uuid NOT NULL REFERENCES employee_dialogue_inputs,
    document_id uuid NOT NULL, version integer NOT NULL,
    passage_start integer NOT NULL CHECK(passage_start >= 0),
    passage_end integer NOT NULL CHECK(passage_end > passage_start AND passage_end <= passage_start + 4096),
    direct_read boolean NOT NULL,
    UNIQUE(execution_id,document_id,version,passage_start,passage_end),
    FOREIGN KEY(document_id,version) REFERENCES material_versions
  );

  CREATE VIEW visible_dialogue_material_sources AS
    SELECT r.id, r.position, c.id AS conversation_id, c.owner_id, c.workspace_id,
           m.id AS message_id, m.sequence, p.team_id, p.id AS employee_id,
           r.document_id, r.version, v.title, v.digest, r.passage_start, r.passage_end, r.direct_read
    FROM dialogue_material_sources r
    JOIN executions x ON x.id=r.execution_id
    JOIN conversations c ON c.id=x.conversation_id AND NOT c.is_side
    JOIN conversation_messages m ON m.id=x.reply_id AND m.conversation_id=c.id
      AND m.execution_id=x.id AND m.role='assistant'
    JOIN employee_dialogues d ON d.conversation_id=c.id
    JOIN team_employees p ON p.id=d.employee_id AND p.status='active'
    JOIN visible_teams t ON t.id=p.team_id AND t.workspace_id=c.workspace_id AND NOT t.is_example
    JOIN material_documents doc ON doc.id=r.document_id AND doc.workspace_id=c.workspace_id AND doc.owner_id=c.owner_id
    JOIN material_team_uses u ON u.document_id=doc.id AND u.team_id=t.id AND u.active AND (r.direct_read OR u.searchable)
    JOIN material_employee_grants g ON g.document_id=doc.id AND g.team_id=t.id AND g.employee_id=p.id
      AND g.access IN ('read','edit')
    JOIN material_versions v ON v.document_id=r.document_id AND v.version=r.version
      AND ((v.team_id IS NULL AND (u.version IS NULL OR u.version=v.version))
        OR (v.team_id=t.id AND u.local_version=v.version))
    WHERE d.project_id IS NULL OR EXISTS (
      SELECT 1 FROM project_members member JOIN projects project ON project.id=member.project_id
      WHERE project.id=d.project_id AND project.workspace_id=c.workspace_id AND project.owner_id=c.owner_id
        AND project.state<>'archived' AND member.employee_id=p.id
    );
`
