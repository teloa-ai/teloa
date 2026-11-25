export const applicationOAuthSchema = `
ALTER TABLE platform_credentials DROP CONSTRAINT platform_credentials_purpose_check,
 ADD CONSTRAINT platform_credentials_purpose_check CHECK(purpose IN ('binding','caller-webhook','speech-recognition','application-oauth'));
CREATE TABLE team_application_oauth (
  team_id uuid NOT NULL REFERENCES teams,
  application_id uuid NOT NULL REFERENCES team_resources,
  connection_id uuid NOT NULL REFERENCES team_accounts,
  identity_id uuid NOT NULL REFERENCES team_accounts,
  revision integer NOT NULL CHECK(revision > 0),
  state text NOT NULL CHECK(state IN ('active','refreshing','login-required','revoked')),
  subject text NOT NULL,
  endpoint text NOT NULL,
  config jsonb NOT NULL,
  server jsonb NOT NULL,
  credential_id uuid NOT NULL UNIQUE REFERENCES platform_credentials,
  expires_at timestamptz NOT NULL,
  refresh_claim uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(team_id,application_id,connection_id,identity_id),
  CHECK((state='refreshing')=(refresh_claim IS NOT NULL))
);`
