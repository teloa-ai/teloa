export const groupReplyDraftSchema = `
CREATE TABLE group_reply_drafts(
  id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
  group_id uuid NOT NULL REFERENCES discussion_groups,source_message_id uuid NOT NULL REFERENCES discussion_messages,
  state text NOT NULL DEFAULT 'draft' CHECK(state IN('draft','returned','sent')),
  body text NOT NULL DEFAULT '',reason text,revision integer NOT NULL DEFAULT 1,
  sent_message_id uuid UNIQUE REFERENCES discussion_messages,position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  CHECK ((state='sent')=(sent_message_id IS NOT NULL)),CHECK((state='returned')=(reason IS NOT NULL)));
CREATE UNIQUE INDEX current_group_reply_draft ON group_reply_drafts(source_message_id,owner_id) WHERE state<>'sent';
CREATE INDEX private_group_reply_history ON group_reply_drafts(owner_id,source_message_id,position DESC);
CREATE TABLE group_reply_editions(draft_id uuid NOT NULL REFERENCES group_reply_drafts,revision integer NOT NULL,
  body text NOT NULL,state text NOT NULL,reason text,PRIMARY KEY(draft_id,revision));
CREATE TABLE group_reply_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,digest text NOT NULL,
  draft_id uuid NOT NULL REFERENCES group_reply_drafts,receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));
CREATE TABLE group_reply_questions(id uuid PRIMARY KEY,draft_id uuid NOT NULL REFERENCES group_reply_drafts,
  basis integer NOT NULL,conversation_id uuid NOT NULL UNIQUE REFERENCES conversations,environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
  request_id uuid NOT NULL,instruction text NOT NULL,digest text NOT NULL,position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,UNIQUE(draft_id,request_id),
  FOREIGN KEY(draft_id,basis) REFERENCES group_reply_editions(draft_id,revision));
CREATE INDEX group_reply_question_history ON group_reply_questions(draft_id,position DESC);
CREATE OR REPLACE VIEW private_question_runs AS
  SELECT conversation_id,approval_id AS request_id,'delegation_inactive' AS inactive_reason FROM delegated_tool_reviews
  UNION ALL SELECT conversation_id,id,'resource_draft_changed' FROM team_draft_questions
  UNION ALL SELECT conversation_id,id,'group_reply_draft_changed' FROM group_reply_questions;
CREATE OR REPLACE VIEW active_private_questions AS
  SELECT conversation_id,approval_id AS request_id,assistant_environment AS environment_id FROM active_review_inputs
  UNION ALL SELECT q.conversation_id,q.id,q.environment_id FROM team_draft_questions q
     JOIN team_resource_drafts d ON d.id=q.draft_id AND d.status='draft' AND d.revision=q.basis
  UNION ALL SELECT q.conversation_id,q.id,q.environment_id FROM group_reply_questions q
     JOIN group_reply_drafts d ON d.id=q.draft_id AND d.state<>'sent' AND d.revision=q.basis
     JOIN discussion_groups g ON g.id=d.group_id AND g.owner_id=d.owner_id AND g.workspace_id=d.workspace_id
     JOIN discussion_messages m ON m.id=d.source_message_id AND m.group_id=g.id;`
