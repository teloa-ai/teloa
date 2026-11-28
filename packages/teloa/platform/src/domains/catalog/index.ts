import { readReleaseMarketContents } from './package-contents.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  officialCatalogSchema,
  bundledExample,
  type MarketPublication,
  type ExamplePackageRef,
  type CatalogEntry as Entry,
  type PreparationInput,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import { HttpError } from '../http/index.ts'
import { confirmedEdition, directoryPackage } from '../skill-library/index.ts'
import { parseTeamDocument, type ParsedPackage } from './manifest.ts'
import { registerMarketCategories } from './categories.ts'
import {
  OfficialMarketDirectory,
  adaptedPackages,
  officialMarketUrl,
  projectMarketDirectory,
  publicationKey,
  verifyCatalogBytes,
} from './market-directory.ts'
export { parseTeamDocument, validateHandoffRules } from './manifest.ts'
export { inspectPortableExport } from './share-inspection.ts'
export { verifyCatalogBytes } from './market-directory.ts'
export type { ParsedPackage, ResourceVersion } from './manifest.ts'

export type CatalogOptions = { directory?: string; indexUrl?: string; publicKey?: string }
const identity = (v: Pick<Entry, 'key' | 'source' | 'version'>) =>
  [v.source, v.key, v.version].join('/')
function parseJson(input: string): unknown {
  try {
    return JSON.parse(input)
  } catch {
    throw new HttpError(422, 'invalid_catalog')
  }
}
function parseIndex(input: string) {
  const result = officialCatalogSchema.safeParse(parseJson(input))
  if (!result.success || new Set(result.data.teams.map(identity)).size !== result.data.teams.length)
    throw new HttpError(422, 'invalid_catalog')
  const refs = result.data.teams
    .filter((e) => !e.archived && e.adaptedFrom)
    .map((e) => publicationKey(e.adaptedFrom!))
  if (new Set(refs).size !== refs.length) throw new HttpError(422, 'ambiguous_market_adaptation')
  return result.data
}
async function fetchBytes(url: URL, limit: number) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  }).catch(() => {
    throw new HttpError(503, 'catalog_offline')
  })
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
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(503, 'catalog_offline')
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(parts, length)
}
export class TeamCatalog {
  readonly root: string
  private readonly db: Database
  private readonly options: CatalogOptions
  private readonly market: OfficialMarketDirectory
  constructor(db: Database, options: CatalogOptions) {
    this.db = db
    this.options = options
    this.root =
      options.directory ??
      fileURLToPath(new URL('../../../../../../team-packages/', import.meta.url))
    this.market = new OfficialMarketDirectory(db, this.root)
  }
  private async bundled() {
    return parseIndex(await readFile(join(this.root, 'index.json'), 'utf8'))
  }
  async verificationKey() {
    return this.options.publicKey ?? readFile(join(this.root, 'catalog-public.pem'), 'utf8')
  }
  private async active(
    bundled: ReturnType<typeof parseIndex>,
    reader: Pick<PoolClient, 'query'> = this.db.pool,
  ) {
    const latest = await reader.query<{ document: string }>(
      'SELECT document FROM official_team_catalog WHERE singleton AND revision>=$1',
      [bundled.revision],
    )
    if (!latest.rowCount) return bundled
    return parseIndex(latest.rows[0]!.document)
  }
  async refresh() {
    const url = new URL(this.options.indexUrl ?? officialMarketUrl)
    const signatureUrl = new URL(url)
    signatureUrl.pathname += '.sig'
    const [bytes, signature, publicKey] = await Promise.all([
      fetchBytes(url, 5 * 1024 * 1024),
      fetchBytes(signatureUrl, 512),
      this.verificationKey(),
    ])
    verifyCatalogBytes(bytes, signature, publicKey)
    let document
    try {
      document = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new HttpError(422, 'invalid_catalog')
    }
    const raw = parseJson(document)
    const bundled = await this.bundled()
    if (
      raw &&
      typeof raw === 'object' &&
      'format' in raw &&
      (raw.format === 'teloa.market-index/v2' || raw.format === 'teloa.market-index/v1')
    ) {
      await this.market.accept(
        projectMarketDirectory(raw, sha256(bytes)),
        bundled.marketSnapshotDigest,
      )
      return this.list()
    }
    const update = parseIndex(document)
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
    const bundled = await this.bundled()
    const index = await this.active(bundled)
    return {
      revision: index.revision,
      teams: index.teams.filter((entry) => !entry.archived),
      market: await this.market.list(bundled.marketSnapshotDigest, index.teams),
    }
  }
  async publicationContents(id: string, version: string, digest: string) {
    const bundled = await this.bundled()
    const directory = await this.market.current(bundled.marketSnapshotDigest)
    const entry = directory?.entries.find((e) => e.id === id && e.version === version)
    if (!entry) throw new HttpError(404, 'catalog_entry_missing')
    if (entry.digest !== digest) throw new HttpError(409, 'market_entry_changed')
    const contents = await readReleaseMarketContents(this.root, bundled.marketContentsDigest, entry)
    return { contents }
  }
  async examples() {
    const catalog = await this.bundled()
    return catalog.teams
      .filter((e) => e.exampleDigest && !e.archived)
      .map(({ source, key, version, digest, title }) => ({
        package: { source, key, version, digest },
        title,
      }))
  }
  async example(ref: ExamplePackageRef) {
    const entry = (await this.bundled()).teams.find(
      (e) => identity(e) === identity(ref) && e.digest === ref.digest && e.exampleDigest,
    )
    if (!entry?.exampleDigest) throw new HttpError(404, 'bundled_example_missing')
    const directory = join(this.root, 'teams', identity(entry))
    const [doc, sample] = await Promise.all([
      readFile(join(directory, 'team.json'), 'utf8'),
      readFile(join(directory, 'example.json'), 'utf8'),
    ])
    if (sha256(doc) !== ref.digest || sha256(sample) !== entry.exampleDigest)
      throw new HttpError(422, 'example_digest_mismatch')
    const parsed = parseTeamDocument(doc)
    let raw: unknown
    try {
      raw = JSON.parse(sample)
    } catch {
      throw new HttpError(422, 'invalid_bundled_example')
    }
    const example = bundledExample.safeParse(raw)
    if (
      !example.success ||
      identity(parsed.manifest) !== identity(ref) ||
      canonicalJson(example.data.package) !== canonicalJson(ref)
    )
      throw new HttpError(422, 'invalid_bundled_example')
    return {
      parsed,
      example: example.data,
      exampleDigest: entry.exampleDigest,
      origin: 'official' as const,
      review: entry.review,
    }
  }
  private async marketPackage(
    input: MarketPublication,
    bundledDigest: string | undefined,
    teams: Entry[],
    reader: Pick<PoolClient, 'query'> = this.db.pool,
  ) {
    const directory = await this.market.current(bundledDigest, reader)
    const listed = directory?.entries.find((e) => e.id === input.id && e.version === input.version)
    if (!listed) throw new HttpError(404, 'catalog_entry_missing')
    if (listed.digest !== input.digest) throw new HttpError(409, 'market_entry_changed')
    const entry = adaptedPackages(teams).get(publicationKey(listed))
    if (!entry) throw new HttpError(409, 'market_version_not_adapted')
    return entry
  }
  async confirmMarketVersion(client: PoolClient, input: MarketPublication, digest: string) {
    await client.query('SELECT pg_advisory_xact_lock_shared(1834771601,2)')
    await client.query('SELECT pg_advisory_xact_lock_shared(1834771601,3)')
    const bundled = await this.bundled(),
      active = await this.active(bundled, client)
    const entry = await this.marketPackage(
      input,
      bundled.marketSnapshotDigest,
      active.teams,
      client,
    )
    if (entry.digest !== digest) throw new HttpError(409, 'package_preview_changed')
  }
  async resolve(
    input: PreparationInput['source'],
    workspace?: string,
  ): Promise<{ parsed: ParsedPackage; review: Entry['review']; origin: 'official' | 'file' }> {
    if (input.kind === 'local-skill') {
      if (!workspace) throw new HttpError(403, 'workspace_owner_required')
      const edition = await confirmedEdition(this.db.pool, workspace, input.id, input.digest)
      return {
        parsed: parseTeamDocument(JSON.stringify(directoryPackage(edition))),
        review: 'unreviewed',
        origin: 'file',
      }
    }
    const bundled = await this.bundled()
    const fromRelease = input.kind === 'official' && input.bundled
    const catalog = fromRelease ? bundled : await this.active(bundled)
    if (input.kind === 'file') {
      const parsed = parseTeamDocument(input.document)
      const match = catalog.teams.find(
        (e) => identity(e) === identity(parsed.manifest) && e.digest === parsed.digest,
      )
      return { parsed, review: match?.review ?? 'unreviewed', origin: 'file' }
    }
    const entry =
      input.kind === 'market'
        ? await this.marketPackage(input, bundled.marketSnapshotDigest, catalog.teams)
        : catalog.teams.find((e) => identity(e) === identity(input))
    if (!entry) throw new HttpError(404, 'catalog_entry_missing')
    if (input.kind === 'official' && input.digest && input.digest !== entry.digest)
      throw new HttpError(409, 'package_preview_changed')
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
        if (fromRelease || !this.options.indexUrl) throw new HttpError(503, 'team_package_offline')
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
    registerMarketCategories(ctx)
    ctx.http.route(ctx, 'GET', '/api/catalog/teams', async ({ request }) => {
      await ctx.identity.require(request)
      return catalog.list()
    })
    ctx.http.route(
      ctx,
      'GET',
      '/api/catalog/publications/:id/versions/:version/contents',
      async ({ request, params, url }) => {
        await ctx.identity.require(request)
        return catalog.publicationContents(
          params.id!,
          params.version!,
          url.searchParams.get('digest') ?? '',
        )
      },
    )
    ctx.http.route(ctx, 'POST', '/api/catalog/refresh', async ({ request }) => {
      await ctx.identity.require(request)
      return catalog.refresh()
    })
  },
}
