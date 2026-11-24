/** A local write carries its real author. Only external observations have a connector and sync rule. */
export const localBusinessRecordsSchema = `
  ALTER TABLE business_record_index ALTER COLUMN source_id DROP NOT NULL,
    ALTER COLUMN external_key DROP NOT NULL,
    ADD CHECK ((source_id IS NULL) = (external_key IS NULL));
  ALTER TABLE business_record_versions ALTER COLUMN source_version DROP NOT NULL;
  ALTER TABLE business_source_facts ALTER COLUMN rule_id DROP NOT NULL,
    ALTER COLUMN source_revision DROP NOT NULL,
    ADD CHECK ((rule_id IS NULL) = (source_revision IS NULL)),
    ADD COLUMN author_user_id uuid REFERENCES deployment_users,
    ADD CONSTRAINT business_fact_origin CHECK ((rule_id IS NOT NULL) <> (author_user_id IS NOT NULL));
  CREATE TABLE business_local_writes (
    team_id uuid NOT NULL REFERENCES teams, request_id uuid NOT NULL, signature text NOT NULL,
    fact_id uuid NOT NULL REFERENCES business_source_facts, PRIMARY KEY(team_id,request_id)
  );`
