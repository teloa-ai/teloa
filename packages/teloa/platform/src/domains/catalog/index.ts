import type { Context } from 'cordis'
import { createPublicKey, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  officialCatalogSchema,
  type CatalogEntry as Entry,
  type PreparationInput,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import { HttpError } from '../http/index.ts'
import { parseTeamDocument, type ParsedPackage } from './manifest.ts'
export { parseTeamDocument } from './manifest.ts'
export type { ParsedPackage, ResourceVersion } from './manifest.ts'

export type CatalogOptions = { directory?: string; indexUrl?: string; publicKey?: string }
const identity = (v: Pick<Entry, 'key' | 'source' | 'version'>) =>
  [v.source, v.key, v.version].join('/')
function parseIndex(input: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch {
    throw new HttpError(422, 'invalid_catalog')
  }
  const result = officialCatalogSchema.safeParse(parsed)
  if (!result.success || new Set(result.data.teams.map(identity)).size !== result.data.teams.length)
    throw new HttpError(422, 'invalid_catalog')
  return result.data
}
async function fetchBytes(url: URL, limit: number) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' })
  if (!response.ok || !response.body) throw new HttpError(503, 'catalog_offline')
  const reader = response.body.getReader(),
    parts: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      length += next.value.length
      if (length > limit) {
        await reader.cancel()
        throw new HttpError(413, 'catalog_too_large')
      }
      parts.push(next.value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(parts, length)
}
export class TeamCatalog {
  readonly root: string
  private readonly db: Database
  private readonly options: CatalogOptions
  constructor(db: Database, options: CatalogOptions) {
    this.db = db
    this.options = options
    this.root =
      options.directory ??
      fileURLToPath(new URL('../../../../../../team-packages/', import.meta.url))
  }
  private async bundled() {
    return parseIndex(await readFile(join(this.root, 'index.json'), 'utf8'))
  }
  private async active() {
    const bundled = await this.bundled()
    const latest = await this.db.pool.query<{ document: string }>(
      'SELECT document FROM official_team_catalog WHERE singleton AND revision>=$1',
      [bundled.revision],
    )
    if (!latest.rowCount) return bundled
    return parseIndex(latest.rows[0]!.document)
  }
  async refresh() {
    const address = this.options.indexUrl
    if (!address) throw new HttpError(409, 'catalog_update_not_configured')
    const url = new URL(address)
    const signatureUrl = new URL(url)
    signatureUrl.pathname += '.sig'
    const [bytes, signature, publicKey] = await Promise.all([
      fetchBytes(url, 4 * 1024 * 1024),
      fetchBytes(signatureUrl, 512),
      this.options.publicKey ?? readFile(join(this.root, 'catalog-public.pem'), 'utf8'),
    ])
    const key = createPublicKey(publicKey)
    const signed =
      signature.length === 64
        ? signature
        : Buffer.from(signature.toString('ascii').trim(), 'base64')
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      signed.length !== 64 ||
      !verify(null, bytes, key, signed)
    )
      throw new HttpError(422, 'catalog_signature_invalid')
    const document = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const update = parseIndex(document),
      bundled = await this.bundled()
    await this.db.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(1834771601,2)')
      const seen = await client.query<{ revision: number; digest: string }>(
        'SELECT revision,digest FROM official_team_catalog WHERE singleton FOR UPDATE',
      )
      const row = seen.rows[0],
        digest = sha256(bytes)
      if (
        update.revision < bundled.revision ||
        (update.revision === bundled.revision &&
          canonicalJson(update) !== canonicalJson(bundled)) ||
        (row &&
          (update.revision < row.revision ||
            (update.revision === row.revision && digest !== row.digest)))
      )
        throw new HttpError(409, 'catalog_revision_conflict')
      await client.query(
        'INSERT INTO official_team_catalog(singleton,revision,digest,document) VALUES(true,$1,$2,$3) ON CONFLICT(singleton) DO UPDATE SET revision=EXCLUDED.revision,digest=EXCLUDED.digest,document=EXCLUDED.document',
        [update.revision, digest, document],
      )
    })
    return this.list()
  }
  async list() {
    const index = await this.active()
    return { revision: index.revision, teams: index.teams.filter((entry) => !entry.archived) }
  }
  async resolve(
    input: PreparationInput['source'],
  ): Promise<{ parsed: ParsedPackage; review: Entry['review']; origin: 'official' | 'file' }> {
    const catalog = await this.active()
    if (input.kind === 'file') {
      const parsed = parseTeamDocument(input.document)
      const match = catalog.teams.find(
        (e) => identity(e) === identity(parsed.manifest) && e.digest === parsed.digest,
      )
      return { parsed, review: match?.review ?? 'unreviewed', origin: 'file' }
    }
    const entry = catalog.teams.find((e) => identity(e) === identity(input))
    if (!entry) throw new HttpError(404, 'catalog_entry_missing')
    const cached = await this.db.pool.query<{ document: string }>(
      'SELECT document FROM team_package_cache WHERE digest=$1',
      [entry.digest],
    )
    let document = cached.rows[0]?.document
    if (document === undefined) {
      const path = 'teams/' + identity(entry) + '/team.json'
      try {
        document = await readFile(join(this.root, path), 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        if (!this.options.indexUrl) throw new HttpError(503, 'team_package_offline')
        document = new TextDecoder('utf-8', { fatal: true }).decode(
          await fetchBytes(new URL(path, new URL('.', this.options.indexUrl)), 900000),
        )
      }
      if (sha256(document) !== entry.digest) throw new HttpError(422, 'package_digest_mismatch')
      await this.db.pool.query(
        'INSERT INTO team_package_cache(digest,document) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [entry.digest, document],
      )
    }
    const parsed = parseTeamDocument(document)
    if (parsed.digest !== entry.digest || identity(parsed.manifest) !== identity(entry))
      throw new HttpError(422, 'package_identity_mismatch')
    return { parsed, review: entry.review, origin: 'official' }
  }
}
declare module 'cordis' {
  interface Context {
    teamCatalog: TeamCatalog
  }
}
export const catalogPlugin = {
  inject: ['database', 'identity', 'http'],
  apply(ctx: Context, options: CatalogOptions) {
    const catalog = new TeamCatalog(ctx.database, options)
    ctx.set('teamCatalog', catalog)
    ctx.http.route(ctx, 'GET', '/api/catalog/teams', async ({ request }) => {
      await ctx.identity.require(request)
      return catalog.list()
    })
    ctx.http.route(ctx, 'POST', '/api/catalog/refresh', async ({ request }) => {
      await ctx.identity.require(request)
      return catalog.refresh()
    })
  },
}
