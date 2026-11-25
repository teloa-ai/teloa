// The first three parameters identify the workspace, owner and optional employee.
export const publicationAudience = `p.workspace_id=$1 AND p.owner_id=$2 AND (
  $3::uuid IS NULL OR (p.withdrawn_at IS NULL AND EXISTS (
    SELECT 1 FROM team_employees e JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=p.workspace_id
    WHERE e.id=$3 AND e.status='active' AND (t.id=p.team_id OR EXISTS (
      SELECT 1 FROM project_members m WHERE m.project_id=p.project_id AND m.employee_id=e.id
    ))
  ))
)`

/** Public read projection for references to an already published report or file. */
export const availablePublishedArtifacts =
  `SELECT p.id,p.title,p.version,p.digest,p.target_name,p.source_key,p.team_id,p.project_id,p.source->>'kind' AS kind
  FROM artifact_publications p WHERE ` +
  publicationAudience +
  ` AND p.withdrawn_at IS NULL AND p.source->>'kind' IN ('report','file')`
