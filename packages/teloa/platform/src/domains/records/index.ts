import { registerRecordConversations } from './conversation-references.ts'
export { checkConversationRecord } from './conversation-references.ts'
import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  localRecordWrite,
  type LocalRecordWrite,
  type LocalRecordReceipt,
  type RecordChangeLine,
  type BusinessFields,
  presentedResource,
  sourcePage,
  type BusinessFact,
  type SourceInstanceInput,
  type SourcePage,
} from '@teloa/protocol'
import { sha256, canonicalJson } from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import type { BusinessSources } from '../sources/index.ts'
import { requireTeam, type TeamScope } from '../teams/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamResources } from '../resources/index.ts'
import { lockFactStream, writeLocalRecord, type RecordEmployeeOrigin } from './local-writes.ts'
import { recordToolTurn } from '../work-queue/index.ts'
import { applyReading, checkedRecordFields } from './apply-reading.ts'
import { checkRecordReferences, readRecordReferences } from './references.ts'
export { recordConditions } from './conditions.ts'
export { recordTriggerHistory, type TriggerHistory } from './trigger-history.ts'
import type { RecordVisibility } from '../record-visibility/index.ts'

const factColumns = `SELECT f.id,f.position,t.workspace_id AS "workspaceId",f.team_id AS "teamId",r.source_id AS "sourceId",f.rule_id AS "ruleId",
 r.record_type_id AS "recordTypeId",v.record_type_version AS "recordTypeVersionId",v.source_version AS "sourceVersionId",
 r.id AS "recordId",v.id AS "recordVersionId",r.external_key AS "externalId",f.source_revision AS "sourceRevision",v.version,
 CASE WHEN f.adopted_change IS NOT NULL THEN jsonb_build_object('kind','owner','id',f.author_user_id,'adoptedChangeId',f.adopted_change)
  WHEN f.author_user_id IS NOT NULL THEN jsonb_build_object('kind','owner','id',f.author_user_id)
  WHEN f.author_employee_id IS NOT NULL THEN jsonb_build_object('kind','employee','id',f.author_employee_id,'taskId',f.actor_task,'turnId',f.actor_turn) END AS author,
 f.occurred_at AS "occurredAt",f.observed_at AS "observedAt",v.withdrawn,f.disposition,v.fields`
const factTables =
  ' FROM business_source_facts f JOIN business_record_versions v ON v.id=f.version_id JOIN business_record_index r ON r.id=f.record_id JOIN teams t ON t.id=f.team_id '
type FactRow = Omit<BusinessFact, 'observedAt' | 'occurredAt'> & {
  occurredAt: Date | null
  observedAt: Date
}
const present = (row: FactRow): BusinessFact => ({
  ...row,
  observedAt: row.observedAt.toISOString(),
  occurredAt: row.occurredAt?.toISOString() ?? null,
})
export class BusinessRecords {
  readonly lockStream = lockFactStream
  private readonly db: Database
  private readonly sources: BusinessSources
  private readonly visibility: RecordVisibility
  constructor(
    db: Database,
    sources: BusinessSources,
    visibility: RecordVisibility,
    private readonly resources: TeamResources,
    private readonly published: (
      client: PoolClient,
      owner: TeamScope,
      team: string,
      ids: string[],
    ) => Promise<void>,
  ) {
    this.db = db
    this.sources = sources
    this.visibility = visibility
  }
  async writeLocal(owner: TeamScope, team: string, type: string, input: LocalRecordWrite) {
    return this.db.transaction((client) => this.persistLocal(client, owner, team, type, input))
  }
  async enterForTask(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    type: string,
    turnId: string,
    entry: { entryKey: string; definitionVersionId: string; fields: LocalRecordWrite['fields'] },
  ) {
    const { employeeId, taskId, grants } = await recordToolTurn(
      client,
      owner.workspace.id,
      team,
      turnId,
    )
    const allowed = await this.visibility.allowedEntryGrants(client, team, employeeId, grants)
    if (!allowed.some((grant) => grant.recordTypeId === type))
      throw new HttpError(403, 'record_entry_not_granted')
    const key = (
      await client.query<{ request_id: string }>(
        'INSERT INTO business_employee_entry_keys(task_id,entry_key,request_id) VALUES($1,$2,$3) ON CONFLICT(task_id,entry_key) DO UPDATE SET entry_key=EXCLUDED.entry_key RETURNING request_id',
        [taskId, entry.entryKey, randomUUID()],
      )
    ).rows[0]!
    return this.persistLocal(
      client,
      owner,
      team,
      type,
      {
        requestId: key.request_id,
        definitionVersionId: entry.definitionVersionId,
        target: { kind: 'create' },
        fields: entry.fields,
      },
      { employeeId, taskId, turnId },
    )
  }
  private async persistLocal(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    type: string,
    input: LocalRecordWrite,
    employee?: RecordEmployeeOrigin,
  ) {
    const { receipt, changed } = await writeLocalRecord(
      client,
      this.resources,
      this.visibility,
      owner,
      team,
      type,
      input,
      employee,
    )
    if (changed) {
      await this.published(client, owner, team, [receipt.factId])
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    }
    return receipt
  }
  async previewLocalEdits(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    allowed: Set<string>,
    edits: { factId: string; fields: BusinessFields }[],
    employee: string,
  ) {
    const types = await this.resources.adopted(client, team)
    const seen = new Set<string>()
    const lines: RecordChangeLine[] = []
    let previewBytes = 0
    for (const edit of edits) {
      const fact = await this.fact(client, owner, team, edit.factId)
      if (fact.sourceId !== null || !allowed.has(fact.recordTypeId))
        throw new HttpError(404, 'record_not_visible')
      if (seen.has(fact.recordId)) throw new HttpError(422, 'duplicate_record_change')
      seen.add(fact.recordId)
      const type = types.find((t) => t.id === fact.recordTypeId)
      if (!type || type.versionId !== fact.recordTypeVersionId)
        throw new HttpError(409, 'record_definition_changed')
      const view = presentedResource(type.resource, type.settings)
      if (view.kind !== 'record-type') throw new HttpError(409, 'record_definition_changed')
      const after = checkedRecordFields(
        { fields: { ...fact.fields, ...edit.fields }, withdrawn: false },
        view.definition,
      )
      await checkRecordReferences(client, team, view, edit.fields, {
        owner,
        employee,
        visibility: this.visibility,
      })
      if (canonicalJson(after) === canonicalJson(fact.fields))
        throw new HttpError(422, 'record_change_empty')
      const line: RecordChangeLine = {
        factId: fact.id,
        recordId: fact.recordId,
        recordVersionId: fact.recordVersionId,
        version: fact.version,
        recordTypeId: type.id,
        definitionVersionId: type.versionId,
        typeTitle: view.title,
        labels: Object.fromEntries(view.definition.fields.map((f) => [f.key, f.title])),
        before: fact.fields,
        after,
      }
      previewBytes += Buffer.byteLength(JSON.stringify(line))
      if (previewBytes > 2 * 1024 * 1024)
        throw new HttpError(413, 'record_change_preview_too_large')
      lines.push(line)
    }
    return lines
  }
  async adoptLocalEdits(client: PoolClient, owner: TeamScope, team: string, changeId: string) {
    const stored = (
      await client.query<{ edits: RecordChangeLine[] }>(
        `SELECT e.edits FROM business_changes c JOIN business_change_editions e ON e.change_id=c.id AND e.revision=c.revision
       WHERE c.id=$1 AND c.team_id=$2 AND c.decided_by=$3 AND c.state='adopted' AND c.results IS NULL FOR SHARE OF c`,
        [changeId, team, owner.userId],
      )
    ).rows[0]
    if (!stored) throw new HttpError(409, 'record_change_decision_required')
    const lines = stored.edits
    const receipts: LocalRecordReceipt[] = [],
      facts: string[] = []
    for (const line of lines) {
      const { receipt, changed } = await writeLocalRecord(
        client,
        this.resources,
        this.visibility,
        owner,
        team,
        line.recordTypeId,
        {
          requestId: randomUUID(),
          definitionVersionId: line.definitionVersionId,
          target: {
            kind: 'revise',
            recordId: line.recordId,
            expectedVersionId: line.recordVersionId,
          },
          fields: line.after,
        },
        { adoptedChangeId: changeId },
      )
      receipts.push(receipt)
      if (changed) facts.push(receipt.factId)
    }
    if (facts.length) {
      await this.published(client, owner, team, facts)
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
    }
    return receipts
  }
  async fact(client: PoolClient, owner: TeamScope, team: string, id: string) {
    await requireTeam(client, owner, team)
    const row = (
      await client.query<FactRow>(
        factColumns + factTables + ' WHERE f.team_id=$1 AND f.id::text=$2',
        [team, id],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'source_fact_not_found')
    return present(row)
  }
  async sourceFact(
    owner: TeamScope,
    team: string,
    source: string,
    id: string,
    employee: string | null = null,
  ) {
    return this.db.transaction(async (client) => {
      const value = await this.fact(client, owner, team, id)
      if (value.sourceId !== source) throw new HttpError(404, 'source_fact_not_found')
      await this.visibility.require(
        client,
        owner,
        team,
        employee,
        value.recordTypeId,
        value.sourceId,
      )
      return value
    })
  }
  async record(
    owner: TeamScope,
    team: string,
    id: string,
    before: string | null = null,
    limit = 50,
    employee: string | null = null,
  ) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (before !== null &&
        (!/^(0|[1-9]\d{0,18})$/.test(before) || BigInt(before) > 9223372036854775807n))
    )
      throw new HttpError(400, 'invalid_history_page')
    return this.db.transaction(async (client) => {
      await requireTeam(client, owner, team)
      const record = (
        await client.query<{
          current_fact_id: string
          source_id: string | null
          record_type_id: string
        }>(
          'SELECT current_fact_id,source_id,record_type_id FROM business_record_index WHERE team_id=$1 AND id::text=$2 FOR SHARE',
          [team, id],
        )
      ).rows[0]
      if (!record) throw new HttpError(404, 'record_not_found')
      await this.visibility.require(
        client,
        owner,
        team,
        employee,
        record.record_type_id,
        record.source_id,
      )
      const rows = (
        await client.query<FactRow>(
          factColumns +
            factTables +
            ' WHERE f.record_id=$1 AND ($2::bigint IS NULL OR f.position<$2) ORDER BY f.position DESC LIMIT $3',
          [id, before, limit + 1],
        )
      ).rows
      const history = rows.slice(0, limit).map(present)
      return {
        current: await this.fact(client, owner, team, record.current_fact_id),
        history,
        nextBefore: rows.length > limit ? history.at(-1)!.position : null,
      }
    })
  }
  async version(
    owner: TeamScope,
    team: string,
    id: string,
    version: string,
    employee: string | null,
    fact: string | null,
  ) {
    return (await this.versionView(owner, team, id, version, employee, fact)).fact
  }
  async versionView(
    owner: TeamScope,
    team: string,
    id: string,
    version: string,
    employee: string | null,
    fact: string | null,
  ) {
    return this.db.transaction(async (client) => {
      await requireTeam(client, owner, team)
      const value = (
        await client.query<FactRow & { isCurrent: boolean }>(
          factColumns +
            ',r.current_fact_id=f.id AS "isCurrent"' +
            factTables +
            ' WHERE r.team_id=$1 AND r.id::text=$2 AND v.id::text=$3 AND ($4::text IS NULL OR f.id::text=$4) ORDER BY f.position DESC LIMIT 1',
          [team, id, version, fact],
        )
      ).rows[0]
      if (!value) throw new HttpError(404, 'record_version_missing')
      await this.visibility.require(
        client,
        owner,
        team,
        employee,
        value.recordTypeId,
        value.sourceId,
      )
      const { isCurrent, ...row } = value
      return { fact: present(row), isCurrent }
    })
  }
  async commitPage(
    owner: TeamScope,
    team: string,
    source: string,
    ruleId: string,
    origin: SourceInstanceInput['target'],
    body: SourcePage,
  ) {
    return this.db.transaction((client) =>
      this.commitInTransaction(client, owner, team, source, ruleId, origin, body),
    )
  }
  async commitInTransaction(
    client: PoolClient,
    owner: TeamScope,
    team: string,
    source: string,
    ruleId: string,
    origin: SourceInstanceInput['target'] | { kind: 'example' },
    body: SourcePage,
  ) {
    const input = sourcePage.safeParse(body)
    if (!input.success) throw new HttpError(422, 'invalid_source_page')
    const page = input.data,
      digest = sha256(canonicalJson(page))
    const rule = await this.sources.rule(client, owner, team, source, ruleId, true)
    if (
      rule.isExample !== (origin.kind === 'example') ||
      rule.nodeId !== (origin.kind === 'node' ? origin.nodeId : null)
    )
      throw new HttpError(403, 'collector_target_mismatch')
    if (!rule.isExample)
      await this.sources.verifyBindings(
        client,
        owner,
        team,
        rule.connectionId,
        rule.collectorId,
        rule.nodeId,
      )
    const prior = (
      await client.query<{
        id: string
        input_digest: string
        fact_ids: string[]
        next_cursor: string | null
      }>(
        'SELECT id,input_digest,fact_ids,next_cursor FROM business_sync_batches WHERE rule_id=$1 AND batch_key=$2',
        [ruleId, page.batchKey],
      )
    ).rows[0]
    if (prior) {
      if (prior.input_digest !== digest) throw new HttpError(409, 'source_batch_changed')
      return {
        id: prior.id,
        sourceId: source,
        ruleId,
        factIds: prior.fact_ids,
        cursor: prior.next_cursor,
      }
    }
    if (rule.cursor !== page.cursor) throw new HttpError(409, 'source_cursor_changed')
    const { record } = await this.sources.definitions(client, rule)
    await client.query(
      'INSERT INTO business_fact_positions(team_id) VALUES($1) ON CONFLICT(team_id) DO UPDATE SET team_id=EXCLUDED.team_id',
      [team],
    )
    const factIds = new Set<string>()
    for (const reading of page.readings)
      factIds.add(await applyReading(client, rule, record, reading))
    const id = randomUUID()
    await client.query(
      `WITH position AS (UPDATE business_fact_positions SET last_position=last_position+1 WHERE team_id=$10 RETURNING last_position)
         INSERT INTO business_sync_batches(id,rule_id,batch_key,input_digest,from_cursor,next_cursor,coverage,gaps,fact_ids,closed_position)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,last_position FROM position`,
      [
        id,
        ruleId,
        page.batchKey,
        digest,
        page.cursor,
        page.nextCursor,
        page.coverage,
        JSON.stringify(page.gaps),
        [...factIds],
        team,
      ],
    )
    await client.query(
      'UPDATE business_sync_rules SET cursor_value=$1,last_success=clock_timestamp(),last_error=NULL WHERE id=$2',
      [page.nextCursor, ruleId],
    )
    if (factIds.size) await this.published(client, owner, team, [...factIds])
    return { id, sourceId: source, ruleId, factIds: [...factIds], cursor: page.nextCursor }
  }
}
declare module 'cordis' {
  interface Events {
    'business-facts-published': (
      client: PoolClient,
      owner: TeamScope,
      team: string,
      ids: string[],
    ) => Promise<void>
  }
  interface Context {
    businessRecords: BusinessRecords
  }
}
export const recordsPlugin = {
  inject: ['database', 'businessSources', 'identity', 'http', 'recordVisibility', 'teamResources'],
  apply(ctx: Context) {
    const records = new BusinessRecords(
      ctx.database,
      ctx.businessSources,
      ctx.recordVisibility,
      ctx.teamResources,
      async (client, owner, team, ids) => {
        await ctx.serial('business-facts-published', client, owner, team, ids)
      },
    )
    ctx.set('businessRecords', records)
    registerRecordConversations(ctx)
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/record-types/:type/references',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        const team = params.team!,
          employee = url.searchParams.get('asEmployee')
        return ctx.database.transaction(async (c) => {
          await ctx.recordVisibility.actor(c, owner, team, employee)
          return {
            items: await readRecordReferences(
              c,
              team,
              params.type!,
              employee,
              url.searchParams.getAll('fact'),
            ),
          }
        })
      },
    )
    ctx.http.route(
      ctx,
      'POST',
      '/api/teams/:team/record-types/:type/local-records',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_write_required')
        const input = localRecordWrite.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_local_record')
        return records.writeLocal(owner, params.team!, params.type!, input.data)
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/sources/:source/facts/:fact',
      async ({ request, params, url }) =>
        records.sourceFact(
          await ctx.identity.require(request),
          params.team!,
          params.source!,
          params.fact!,
          url.searchParams.get('asEmployee'),
        ),
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/records/:record',
      async ({ request, params, url }) =>
        records.record(
          await ctx.identity.require(request),
          params.team!,
          params.record!,
          url.searchParams.get('before'),
          Number(url.searchParams.get('limit') ?? 50),
          url.searchParams.get('asEmployee'),
        ),
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/records/:record/versions/:version',
      async ({ request, params, url }) => {
        const view = await records.versionView(
          await ctx.identity.require(request),
          params.team!,
          params.record!,
          params.version!,
          url.searchParams.get('asEmployee'),
          url.searchParams.get('fact'),
        )
        return url.searchParams.get('includeCurrent') === 'yes' ? view : view.fact
      },
    )
  },
}
