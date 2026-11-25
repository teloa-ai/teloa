export const skillProgramArtifactsSchema = `
CREATE TABLE team_skill_program_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES team_resources,
  version_id uuid NOT NULL REFERENCES team_versions,
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
  bytes integer NOT NULL CHECK(bytes > 0),
  verified_at timestamptz,
  UNIQUE(resource_id,version_id)
);
CREATE TABLE team_skill_program_permissions (
  workspace_id uuid NOT NULL REFERENCES workspaces,
  request_id uuid NOT NULL,
  artifact_id uuid NOT NULL REFERENCES team_skill_program_artifacts,
  revision integer NOT NULL CHECK(revision > 0),
  granted boolean NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(workspace_id,request_id),
  UNIQUE(artifact_id,revision)
);`
