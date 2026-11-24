export const conversationAttachmentsSchema = `
  CREATE TABLE conversation_attachment_uploads (
    id uuid PRIMARY KEY, file_id uuid NOT NULL UNIQUE, conversation_id uuid NOT NULL REFERENCES conversations,
    request_id uuid NOT NULL, name text NOT NULL, media_type text NOT NULL, bytes integer NOT NULL CHECK (bytes>=0),
    digest text NOT NULL, complete boolean NOT NULL DEFAULT false, parts_clean boolean NOT NULL DEFAULT false, touched_at timestamptz NOT NULL DEFAULT now(),
    message_id uuid REFERENCES conversation_messages, position integer CHECK (position>=0),
    CHECK ((message_id IS NULL) = (position IS NULL)), CHECK (message_id IS NULL OR complete),
    UNIQUE (conversation_id,request_id), UNIQUE (message_id,position));
  CREATE INDEX conversation_unclaimed_attachments ON conversation_attachment_uploads(touched_at) WHERE message_id IS NULL;
  CREATE TABLE conversation_attachment_parts (
    upload_id uuid NOT NULL REFERENCES conversation_attachment_uploads ON DELETE CASCADE, number integer NOT NULL,
    bytes integer NOT NULL CHECK(bytes>0), digest text NOT NULL, PRIMARY KEY(upload_id,number));`
