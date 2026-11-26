export const dailyPrivateMemorySchema = `
  CREATE VIEW daily_memory_candidates AS
    SELECT c.id,c.workspace_id,c.owner_id,c.title,c.is_primary_assistant AS primary_chat,
           c.archived_at IS NOT NULL AS archived
      FROM conversation_directory_titles c
      WHERE NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=c.id)
        AND NOT EXISTS(SELECT 1 FROM work_tasks t WHERE t.conversation_id=c.id);
  CREATE TABLE daily_memory_settings(
    workspace_id uuid PRIMARY KEY REFERENCES workspaces,
    revision integer NOT NULL CHECK(revision>0), enabled boolean NOT NULL,
    local_time time NOT NULL, timezone text NOT NULL);
  CREATE TABLE daily_memory_choices(
    workspace_id uuid NOT NULL REFERENCES daily_memory_settings,
    conversation_id uuid NOT NULL REFERENCES conversations,
    grant_id uuid NOT NULL DEFAULT gen_random_uuid(),
    selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(workspace_id,conversation_id));
  CREATE TABLE daily_memory_setting_receipts(
    workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
    signature text NOT NULL,revision integer NOT NULL CHECK(revision>=0),
    PRIMARY KEY(workspace_id,request_id));`
