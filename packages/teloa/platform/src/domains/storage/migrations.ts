import type { PoolClient } from 'pg'

const migrations = [
  `CREATE TABLE deployment_users (
     id uuid PRIMARY KEY, singleton boolean NOT NULL UNIQUE DEFAULT true CHECK (singleton),
     password_hash text NOT NULL
   );
   CREATE TABLE workspaces (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL UNIQUE REFERENCES deployment_users
   );
   CREATE TABLE teams (
     id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces,
     name text NOT NULL, is_general boolean NOT NULL DEFAULT false
   );
   CREATE UNIQUE INDEX general_team_per_workspace ON teams(workspace_id) WHERE is_general;
   CREATE TABLE setup_grants (
     singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
     token_hash bytea NOT NULL, expires_at timestamptz NOT NULL
   );
   CREATE TABLE web_sessions (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES deployment_users,
     token_hash bytea UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL
   );
   CREATE TABLE conversations (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES deployment_users,
     workspace_id uuid NOT NULL REFERENCES workspaces, created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE TABLE conversation_messages (
     id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES conversations,
     sequence bigint GENERATED ALWAYS AS IDENTITY, role text NOT NULL CHECK(role IN ('user','assistant')),
     body text NOT NULL, execution_id uuid, created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX conversation_message_order ON conversation_messages(conversation_id, sequence);`,
]

export async function migrate(client: PoolClient) {
  // A second platform starting against the same empty database waits for the whole migration.
  await client.query('SELECT pg_advisory_xact_lock(1834771601, 1)')
  await client.query(
    'CREATE TABLE IF NOT EXISTS teloa_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  )
  const { rows } = await client.query<{ version: number }>(
    'SELECT version FROM teloa_migrations ORDER BY version',
  )
  if (rows.some((row, index) => row.version !== index + 1) || rows.length > migrations.length)
    throw new Error('Unsupported Teloa database schema')
  for (let index = rows.length; index < migrations.length; index++) {
    await client.query(migrations[index]!)
    await client.query('INSERT INTO teloa_migrations(version) VALUES ($1)', [index + 1])
  }
}
