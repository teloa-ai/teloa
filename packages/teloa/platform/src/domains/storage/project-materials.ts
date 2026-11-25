export const projectMaterialSchema = `
  CREATE TABLE project_material_shares (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES projects,
    document_id uuid NOT NULL, version integer NOT NULL, removed_at timestamptz,
    FOREIGN KEY(document_id,version) REFERENCES material_versions);
  CREATE UNIQUE INDEX current_project_material ON project_material_shares(project_id,document_id,version) WHERE removed_at IS NULL;
  CREATE INDEX material_usage_project ON project_material_shares(document_id,version,project_id) WHERE removed_at IS NULL;
`
