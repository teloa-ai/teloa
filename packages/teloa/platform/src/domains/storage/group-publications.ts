export const groupPublicationSchema = `
  CREATE TABLE discussion_published_artifacts (
    message_id uuid NOT NULL REFERENCES discussion_messages(id) ON DELETE CASCADE,
    publication_id uuid NOT NULL REFERENCES artifact_publications(id),
    ordinal integer NOT NULL CHECK (ordinal >= 0 AND ordinal < 12),
    PRIMARY KEY(message_id, publication_id), UNIQUE(message_id, ordinal)
  );
  CREATE INDEX discussion_published_artifact_refs ON discussion_published_artifacts(publication_id, message_id);
`
