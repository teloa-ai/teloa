export const speechRecognitionSchema = `
ALTER TABLE platform_credentials DROP CONSTRAINT platform_credentials_purpose_check,
  ADD CONSTRAINT platform_credentials_purpose_check CHECK(purpose IN ('binding','caller-webhook','speech-recognition'));
CREATE TABLE workspace_speech_recognition (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces,
  provider text NOT NULL DEFAULT 'sensevoice-local' CHECK(provider IN ('sensevoice-local','minimax')),
  credential_id uuid UNIQUE REFERENCES platform_credentials,
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  CHECK(provider<>'minimax' OR credential_id IS NOT NULL)
);`
