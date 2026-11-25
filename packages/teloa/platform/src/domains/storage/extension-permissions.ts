export const extensionPermissionsSchema = `
CREATE TABLE team_extension_permissions (
  workspace_id uuid NOT NULL REFERENCES workspaces,
  owner_id uuid NOT NULL REFERENCES deployment_users,
  request_id uuid NOT NULL,
  proof text NOT NULL CHECK (length(proof) = 64),
  team_id uuid NOT NULL REFERENCES teams,
  resource_id uuid NOT NULL REFERENCES team_resources,
  version_id uuid NOT NULL REFERENCES team_versions,
  artifact_digest text NOT NULL CHECK (artifact_digest ~ '^[a-f0-9]{64}$'),
  environment_id uuid NOT NULL,
  node_id uuid NOT NULL REFERENCES node_bindings,
  revision integer NOT NULL CHECK (revision > 0),
  level text NOT NULL CHECK (level IN ('none','prepare','run')),
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (workspace_id,owner_id,request_id),
  UNIQUE (resource_id,version_id,environment_id,node_id,revision)
);`
