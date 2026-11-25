/** The database owns group membership, file visibility and fixed byte identities. */
export const groupFilesSchema = `
  CREATE TABLE discussion_files (
    id uuid PRIMARY KEY, group_id uuid NOT NULL REFERENCES discussion_groups,
    request_id uuid NOT NULL, name text NOT NULL, source_type text NOT NULL,
    source_bytes integer NOT NULL CHECK (source_bytes>0), source_digest text NOT NULL,
    media_type text, bytes integer CHECK (bytes>0), digest text,
    created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, withdrawn_at timestamptz,
    CHECK (num_nonnulls(media_type,bytes,digest,completed_at) IN (0,4)),
    UNIQUE (group_id,id), UNIQUE(group_id,request_id));
  CREATE INDEX discussion_files_unsealed ON discussion_files(created_at) WHERE completed_at IS NULL;
  CREATE TABLE discussion_file_references (
    group_id uuid NOT NULL, message_id uuid NOT NULL, file_id uuid NOT NULL, position integer NOT NULL CHECK(position>=0),
    PRIMARY KEY(message_id,file_id), UNIQUE(message_id,position),
    FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id),
    FOREIGN KEY(group_id,file_id) REFERENCES discussion_files(group_id,id));
  CREATE INDEX discussion_file_messages ON discussion_file_references(file_id,message_id);
  CREATE TABLE discussion_file_grants (
    group_id uuid NOT NULL, file_id uuid NOT NULL, employee_id uuid NOT NULL, active boolean NOT NULL,
    revision integer NOT NULL CHECK(revision>0), PRIMARY KEY(file_id,employee_id),
    FOREIGN KEY(group_id,file_id) REFERENCES discussion_files(group_id,id),
    FOREIGN KEY(group_id,employee_id) REFERENCES discussion_members(group_id,employee_id));`
