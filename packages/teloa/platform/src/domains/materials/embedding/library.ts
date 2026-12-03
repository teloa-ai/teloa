import type { Pool, PoolClient } from 'pg'
import type { EmbeddingProviderId, RetrievalModelStatus } from '@teloa/protocol'
import { platformEmbeddingModels } from './host.ts'

type Selection = { id: EmbeddingProviderId; profile: string }
type Passage = { doc: string; version: number; ordinal: number; passage: string }
const eligible = `SELECT u.document_id,coalesce(u.local_version,u.version,d.head) AS version
  FROM material_team_uses u JOIN visible_teams t ON t.id=u.team_id
  JOIN material_documents d ON d.id=u.document_id AND d.workspace_id=t.workspace_id
  WHERE t.workspace_id=$1 AND NOT t.is_example AND u.searchable AND u.active
  UNION SELECT s.document_id,s.version FROM project_material_shares s JOIN projects pr ON pr.id=s.project_id
  JOIN material_documents d ON d.id=s.document_id AND d.workspace_id=pr.workspace_id
  WHERE pr.workspace_id=$1 AND pr.state<>'archived' AND s.removed_at IS NULL AND s.searchable`

export class EmbeddingLibrary {
  private models?: ReturnType<typeof platformEmbeddingModels>
  private readonly controller = new AbortController()
  private readonly builds = new Map<string, { profile: string; done: Promise<void> }>()
  private readonly indexing = new Map<string, string>()
  private readonly failures = new Map<string, string>()
  private readonly timer: NodeJS.Timeout
  private scan: Promise<void> | undefined
  private checked = new Map<string, number>()
  private readonly pool: Pool
  private readonly root: string
  private readonly ollamaEndpoint: string | undefined
  constructor(pool: Pool, root: string, ollamaEndpoint?: string) {
    this.pool = pool
    this.root = root
    this.ollamaEndpoint = ollamaEndpoint
    // Also pick up new editions when no settings page or search request is open.
    this.timer = setInterval(() => {
      this.scan ??= this.scanSelected().finally(() => {
        this.scan = undefined
      })
    }, 30_000).unref()
  }
  private async scanSelected() {
    try {
      const { rows } = await this.pool.query<Selection & { workspace: string }>(
        'SELECT workspace_id AS workspace,provider AS id,profile_hash AS profile FROM workspace_embedding_models',
      )
      for (const row of rows) this.schedule(row.workspace, row)
    } catch {
      // The next scan retries after temporary database unavailability.
    }
  }
  provider(id: EmbeddingProviderId) {
    this.models ??= platformEmbeddingModels(
      this.root,
      this.ollamaEndpoint ? { endpoint: this.ollamaEndpoint } : undefined,
    )
    return this.models[id]
  }
  async selected(workspace: string, db: Pool | PoolClient = this.pool) {
    return (
      await db.query<Selection>(
        'SELECT provider AS id, profile_hash AS profile FROM workspace_embedding_models WHERE workspace_id=$1',
        [workspace],
      )
    ).rows[0]
  }
  async status(workspace: string, id?: EmbeddingProviderId): Promise<RetrievalModelStatus> {
    const selected = await this.selected(workspace)
    const row = this.provider(id ?? selected?.id ?? 'qwen3-embedding-0.6b').snapshotRow()
    return {
      enabled: true,
      provider: row,
      ...(selected ? { selectedProviderId: selected.id } : {}),
      building: !!selected && selected.profile === this.indexing.get(workspace),
      guidance:
        selected && selected.profile === this.failures.get(workspace)
          ? 'embedding_index_failed'
          : null,
    }
  }
  private available(selection: Selection) {
    const model = this.provider(selection.id),
      row = model.snapshotRow()
    return row.profileHash === selection.profile &&
      ['ready', 'standby'].includes(row.preparation.phase)
      ? model
      : undefined
  }
  async query(workspace: string, term: string, db: PoolClient) {
    const selection = await this.selected(workspace, db)
    if (!selection) return
    const model = this.available(selection)
    if (!model) return
    this.schedule(workspace, selection)
    try {
      const result = await model.embed({ kind: 'query', texts: [term] }, this.controller.signal)
      if (result.profileHash === selection.profile)
        return { vector: Array.from(result.vectors[0]!), profile: selection.profile }
    } catch {
      // Keyword lookup still reads the current authorized editions when local inference is unavailable.
    }
  }
  schedule(workspace: string, selection: Selection, force = false) {
    if (this.controller.signal.aborted) return
    const active = this.builds.get(workspace)
    if (active) {
      if (force && active.profile !== selection.profile)
        void active.done.then(() => this.schedule(workspace, selection, true))
      return
    }
    if (!force && (this.checked.get(workspace) ?? 0) > Date.now()) return
    const model = this.available(selection)
    if (!model) return
    const job = this.build(workspace, selection, model)
      .then(
        () => {
          this.failures.delete(workspace)
        },
        () => {
          this.failures.set(workspace, selection.profile)
        },
      )
      .finally(() => {
        this.indexing.delete(workspace)
        this.builds.delete(workspace)
        this.checked.set(workspace, Date.now() + 2500)
      })
    this.builds.set(workspace, { profile: selection.profile, done: job })
  }
  private async build(
    workspace: string,
    selection: Selection,
    model: ReturnType<EmbeddingLibrary['provider']>,
  ) {
    const args = [workspace, selection.profile]
    while (!this.controller.signal.aborted) {
      const rows = (
        await this.pool.query<Passage>(
          `WITH eligible AS (${eligible})
        SELECT p.document_id AS doc,p.version,p.ordinal,p.passage FROM eligible a
        JOIN material_search_passages p USING(document_id,version)
        JOIN workspace_embedding_models m ON m.workspace_id=$1 AND m.profile_hash=$2
        LEFT JOIN material_passage_embeddings e ON e.document_id=p.document_id AND e.version=p.version
          AND e.ordinal=p.ordinal AND e.profile_hash=$2 WHERE e.ordinal IS NULL
        ORDER BY p.document_id,p.version,p.ordinal LIMIT 16`,
          args,
        )
      ).rows
      if (!rows.length) return
      this.indexing.set(workspace, selection.profile)
      const result = await model.embed(
        { kind: 'passage', texts: rows.map((r) => r.passage) },
        this.controller.signal,
      )
      if (result.profileHash !== selection.profile) return
      const batch = rows.map((row, i) => ({ ...row, vector: Array.from(result.vectors[i]!) }))
      await this.pool.query(
        `WITH eligible AS (${eligible})
        INSERT INTO material_passage_embeddings(document_id,version,ordinal,profile_hash,embedding)
        SELECT p.document_id,p.version,p.ordinal,$2,b.vector FROM jsonb_to_recordset($3::jsonb)
          AS b(doc uuid,version integer,ordinal integer,passage text,vector real[])
        JOIN material_search_passages p ON (p.document_id,p.version,p.ordinal,p.passage)=(b.doc,b.version,b.ordinal,b.passage)
        JOIN eligible a ON (a.document_id,a.version)=(p.document_id,p.version)
        JOIN workspace_embedding_models m ON m.workspace_id=$1 AND m.profile_hash=$2
        ON CONFLICT DO NOTHING`,
        [...args, JSON.stringify(batch)],
      )
    }
  }
  async close() {
    clearInterval(this.timer)
    this.controller.abort()
    await Promise.allSettled([
      this.scan,
      ...Array.from(this.builds.values(), (b) => b.done),
      ...Object.values(this.models ?? {}).map((m) => m.dispose()),
    ])
  }
}
