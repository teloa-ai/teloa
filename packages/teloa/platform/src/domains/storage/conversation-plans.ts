/** Link confirmed formal plan instances to the saved reply from which their draft began. */
export const conversationPlansSchema = `
  CREATE TABLE conversation_plan_sources(
    message_id uuid NOT NULL REFERENCES conversation_messages ON DELETE CASCADE,
    plan_id uuid NOT NULL REFERENCES team_resources ON DELETE CASCADE,
    position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    PRIMARY KEY(message_id,plan_id)
  );
  -- Older partial adoptions kept the creating preparation but not the list of requested resources.
  -- A new team selected its entire package. A newly created root with no incoming dependency was also selected explicitly.
  INSERT INTO conversation_plan_sources(message_id,plan_id)
  SELECT DISTINCT m.id,r.id FROM team_resource_drafts d
    JOIN team_resource_draft_editions e ON e.draft_id=d.id AND e.revision=1 AND e.source->>'kind'='assistant-message'
    JOIN conversation_messages m ON m.id=(e.source->>'messageId')::uuid AND m.conversation_id=(e.source->>'conversationId')::uuid
    JOIN conversations c ON c.id=m.conversation_id AND c.owner_id=d.owner_id AND c.workspace_id=d.workspace_id
    JOIN team_resources r ON r.preparation_id=d.preparation_id AND r.team_id=d.adopted_team AND r.kind='plan'
    JOIN team_versions v ON v.id=r.version_id
    WHERE d.status='adopted' AND (d.target_team IS NULL OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(d.document::jsonb->'resources') res, jsonb_array_elements(res->'dependencies') dep
      WHERE (dep->'resource'->>'kind',dep->'resource'->>'source',dep->'resource'->>'key',dep->'resource'->>'version')
        =('plan',r.source,r.resource_key,v.version))); `
