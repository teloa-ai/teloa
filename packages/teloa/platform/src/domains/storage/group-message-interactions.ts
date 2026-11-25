export const groupMessageInteractionsSchema = `
ALTER TABLE discussion_messages ADD COLUMN reply_to_id uuid,
  ADD FOREIGN KEY(group_id,reply_to_id) REFERENCES discussion_messages(group_id,id),
  ADD CHECK (id <> reply_to_id);

CREATE TABLE discussion_reactions (
  group_id uuid NOT NULL, message_id uuid NOT NULL, emoji text NOT NULL,
  owner_id uuid REFERENCES deployment_users, employee_id uuid,
  actor_id uuid GENERATED ALWAYS AS (coalesce(owner_id,employee_id)) STORED,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (num_nonnulls(owner_id,employee_id)=1),
  CHECK (emoji IN ('👍','👎','✅','❌','👀','🎉','❤️','🙏','🤔','🚀','⚠️','📌')),
  PRIMARY KEY(message_id,emoji,actor_id),
  FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id),
  FOREIGN KEY(group_id,employee_id) REFERENCES discussion_members(group_id,employee_id)
);

CREATE TABLE discussion_reaction_requests (
  group_id uuid NOT NULL, actor_id uuid NOT NULL, request_id uuid NOT NULL,
  message_id uuid NOT NULL, emoji text NOT NULL, active boolean NOT NULL,
  PRIMARY KEY(group_id,actor_id,request_id),
  FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id)
);`
