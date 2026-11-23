import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { TeamResource } from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'
import { indexPassages } from './retrieval.ts'

type Installed = {
  resource: string
  team: string
  workspace: string
  owner: string
  edition: string
  definition: Extract<TeamResource, { kind: 'material' }>
}

/** A package already contains an immutable verified body. Its library version points to that body. */
export async function indexInstalledMaterials(client: PoolClient, teamId?: string) {
  const { rows } = await client.query<Installed>(
    `SELECT r.id AS resource,r.team_id AS team,w.id AS workspace,w.owner_id AS owner,v.id AS edition,v.definition
    FROM team_resources r JOIN visible_teams t ON t.id=r.team_id AND NOT t.is_example JOIN workspaces w ON w.id=t.workspace_id JOIN team_versions v ON v.id=r.version_id
    WHERE r.kind='material' AND ($1::uuid IS NULL OR t.id=$1) AND NOT EXISTS(SELECT 1 FROM material_package_uses u WHERE u.resource_id=r.id)
    ORDER BY w.id,r.source,r.resource_key,v.version,r.id`,
    [teamId ?? null],
  )
  for (const item of rows) {
    const r = item.definition
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,351))', [
      item.workspace + '/' + r.source + '/' + r.key,
    ])
    let doc = (
      await client.query<{ id: string }>(
        'SELECT document_id AS id FROM material_package_sources WHERE workspace_id=$1 AND source=$2 AND resource_key=$3 FOR SHARE',
        [item.workspace, r.source, r.key],
      )
    ).rows[0]?.id
    if (!doc) {
      doc = randomUUID()
      await client.query(
        'INSERT INTO material_documents(id,workspace_id,owner_id,source,public_key,head)VALUES($1,$2,$3,$4,$5,1)',
        [
          doc,
          item.workspace,
          item.owner,
          { kind: 'package', source: r.source, key: r.key },
          randomUUID(),
        ],
      )
      await client.query(
        'INSERT INTO material_package_sources(workspace_id,source,resource_key,document_id)VALUES($1,$2,$3,$4)',
        [item.workspace, r.source, r.key, doc],
      )
    }
    await client.query('SELECT id FROM material_documents WHERE id=$1 FOR UPDATE', [doc])
    let version = (
      await client.query<{ version: number }>(
        'SELECT version FROM material_versions WHERE document_id=$1 AND package_version_id=$2',
        [doc, item.edition],
      )
    ).rows[0]?.version
    if (!version) {
      const body = r.definition.body
      const saved = await client.query<{ version: number }>(
        `INSERT INTO material_versions(document_id,version,title,format,package_version_id,digest,bytes)
        SELECT $1,COALESCE(MAX(version),0)+1,$2,$3,$4,$5,$6 FROM material_versions WHERE document_id=$1 RETURNING version`,
        [doc, r.title, r.definition.format, item.edition, sha256(body), Buffer.byteLength(body)],
      )
      version = saved.rows[0]!.version
      await indexPassages(client, doc, version, body)
    }
    const added = await client.query(
      'INSERT INTO material_package_uses(resource_id,document_id,version)VALUES($1,$2,$3)ON CONFLICT DO NOTHING RETURNING resource_id',
      [item.resource, doc, version],
    )
    if (added.rowCount)
      await client.query(
        'INSERT INTO material_team_uses(team_id,document_id,version,active,searchable,revision)VALUES($1,$2,$3,true,false,1) ON CONFLICT DO NOTHING',
        [item.team, doc, version],
      )
  }
}
