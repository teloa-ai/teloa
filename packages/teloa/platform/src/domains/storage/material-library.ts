export const materialLibrarySchema = `
  CREATE TABLE material_library_directories (
    workspace_id uuid NOT NULL REFERENCES workspaces, owner_id uuid NOT NULL REFERENCES deployment_users,
    revision integer NOT NULL DEFAULT 0, PRIMARY KEY(workspace_id,owner_id));
  CREATE TABLE material_library_folders (
    id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces, owner_id uuid NOT NULL REFERENCES deployment_users,
    parent uuid, name text NOT NULL, UNIQUE(workspace_id,owner_id,id),
    FOREIGN KEY(workspace_id,owner_id,parent) REFERENCES material_library_folders(workspace_id,owner_id,id),
    CHECK(parent IS DISTINCT FROM id));
  CREATE INDEX material_library_children ON material_library_folders(workspace_id,owner_id,parent);
  CREATE TABLE material_library_items (
    workspace_id uuid NOT NULL REFERENCES workspaces, owner_id uuid NOT NULL REFERENCES deployment_users,
    document_id uuid NOT NULL REFERENCES material_documents, folder uuid, favorite boolean NOT NULL DEFAULT false,
    last_visit bigint, visited_at timestamptz, PRIMARY KEY(workspace_id,owner_id,document_id),
    FOREIGN KEY(workspace_id,owner_id,folder) REFERENCES material_library_folders(workspace_id,owner_id,id));
  CREATE INDEX material_library_recent ON material_library_items(workspace_id,owner_id,last_visit DESC) WHERE last_visit IS NOT NULL;
  CREATE INDEX material_library_filed ON material_library_items(folder) WHERE folder IS NOT NULL;
  CREATE TABLE material_library_requests (
    workspace_id uuid NOT NULL, owner_id uuid NOT NULL, request_id uuid NOT NULL, digest text NOT NULL, receipt jsonb NOT NULL,
    PRIMARY KEY(workspace_id,owner_id,request_id), FOREIGN KEY(workspace_id,owner_id) REFERENCES material_library_directories);
  CREATE TABLE material_library_visits (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces,
    owner_id uuid NOT NULL REFERENCES deployment_users, request_id uuid NOT NULL, document_id uuid NOT NULL, version integer NOT NULL,
    visited_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(workspace_id,owner_id,request_id),
    FOREIGN KEY(document_id,version) REFERENCES material_versions);
`
