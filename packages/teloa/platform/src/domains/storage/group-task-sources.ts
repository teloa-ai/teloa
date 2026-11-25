export const groupTaskSourcesSchema = `
ALTER TABLE work_briefs DROP CONSTRAINT work_brief_kind,
  ADD CONSTRAINT work_brief_kind CHECK((kind='project' AND project_id IS NOT NULL) OR kind='handoff' OR
    (kind IN ('external','conversation','group') AND project_id IS NULL));

CREATE TABLE discussion_task_sources (
  task_id uuid PRIMARY KEY REFERENCES work_assignments,
  workspace_id uuid NOT NULL REFERENCES workspaces,
  group_id uuid NOT NULL, message_id uuid NOT NULL,
  request_id uuid NOT NULL, digest text NOT NULL,
  UNIQUE(workspace_id,request_id),
  FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id)
);
CREATE INDEX discussion_tasks_by_message ON discussion_task_sources(group_id,message_id,task_id);`
