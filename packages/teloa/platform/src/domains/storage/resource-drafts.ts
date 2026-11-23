export const resourceDraftSchema = `
  CREATE TABLE team_resource_drafts(
    id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
    target_team uuid REFERENCES teams,origin text NOT NULL,title text NOT NULL,document text NOT NULL,source jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1,status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','adopted','discarded')),
    preparation_id uuid UNIQUE REFERENCES team_preparations,adopted_team uuid REFERENCES teams,
    position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK((status='adopted')=(preparation_id IS NOT NULL)),CHECK((status='adopted')=(adopted_team IS NOT NULL)));
  CREATE INDEX resource_draft_directory ON team_resource_drafts(workspace_id,owner_id,position DESC);
  CREATE TABLE team_draft_requests(
    workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,draft_id uuid NOT NULL REFERENCES team_resource_drafts,
    signature text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));
  CREATE TABLE team_resource_draft_editions(
    draft_id uuid NOT NULL REFERENCES team_resource_drafts,revision integer NOT NULL,title text NOT NULL,
    source jsonb NOT NULL,document text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(draft_id,revision));
  CREATE TABLE team_draft_questions(
    id uuid PRIMARY KEY,draft_id uuid NOT NULL REFERENCES team_resource_drafts,basis integer NOT NULL,
    conversation_id uuid NOT NULL UNIQUE REFERENCES conversations,environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
    request_id uuid NOT NULL,instruction text NOT NULL,signature text NOT NULL,position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(draft_id,request_id));
  CREATE INDEX resource_draft_question_history ON team_draft_questions(draft_id,position DESC);
  CREATE VIEW private_question_runs AS
    SELECT conversation_id,approval_id AS request_id,'delegation_inactive' AS inactive_reason FROM delegated_tool_reviews
    UNION ALL SELECT conversation_id,id,'resource_draft_changed' FROM team_draft_questions;
  CREATE VIEW active_private_questions AS
    SELECT conversation_id,approval_id AS request_id,assistant_environment AS environment_id FROM active_review_inputs
    UNION ALL SELECT q.conversation_id,q.id,q.environment_id FROM team_draft_questions q
       JOIN team_resource_drafts d ON d.id=q.draft_id AND d.status='draft' AND d.revision=q.basis;`
