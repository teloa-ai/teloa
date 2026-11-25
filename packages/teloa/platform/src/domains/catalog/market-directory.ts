import { createPublicKey, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PoolClient } from 'pg'
import {
  marketDirectorySnapshot,
  type CatalogEntry,
  type MarketDirectory,
  type MarketDirectorySnapshot,
  type MarketPublication,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import { HttpError } from '../http/index.ts'

export const officialMarketUrl = 'https://market.teloa.ai/v2/index.json'
const versions = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' })
export function verifyCatalogBytes(bytes: Buffer, signature: Buffer, pem: string) {
  const key = createPublicKey(pem)
  const encoded = signature.length === 64 ? null : signature.toString('ascii').trim()
  const sig = encoded === null ? signature : Buffer.from(encoded, 'base64')
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    sig.length !== 64 ||
    (encoded !== null && sig.toString('base64') !== encoded) ||
    !verify(null, bytes, key, sig)
  )
    throw new HttpError(422, 'catalog_signature_invalid')
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
function checked(value: unknown) {
  const result = marketDirectorySnapshot.safeParse(value)
  if (!result.success) throw new HttpError(422, 'invalid_market_directory')
  return result.data
}
export function projectMarketDirectory(value: unknown, digest: string) {
  if (
    !object(value) ||
    !['teloa.market-index/v1', 'teloa.market-index/v2'].includes(String(value.format)) ||
    !Array.isArray(value.entries) ||
    value.entries.length > 5000
  )
    throw new HttpError(422, 'invalid_market_directory')
  const entries = value.entries.map((e: unknown) => {
    if (
      !object(e) ||
      e.format !== 'teloa.market-catalog-entry/v1' ||
      typeof e.kind !== 'string' ||
      !Object.hasOwn(e, e.kind) ||
      !object(e.review)
    )
      throw new HttpError(422, 'invalid_market_entry')
    const info = e[e.kind]
    if (!object(info)) throw new HttpError(422, 'invalid_market_entry')
    const capabilities =
      (e.kind === 'solution' || e.kind === 'dashboard') && object(info.capabilities)
        ? info.capabilities
        : null
    return {
      id: e.id,
      version: e.version,
      digest: sha256(canonicalJson(e)),
      kind: e.kind,
      title: info.title,
      summary: info.summary,
      ...(object(e.license) && typeof e.license.spdx === 'string'
        ? { license: e.license.spdx }
        : {}),
      ...(capabilities
        ? {
            capabilities: {
              now: capabilities.now ?? [],
              needs: capabilities.needs ?? [],
              permissions: capabilities.permissions ?? [],
            },
          }
        : {}),
      ...(e.taxonomy === undefined ? {} : { taxonomy: e.taxonomy }),
      review: {
        status: e.review.status,
        ...(e.review.reviewer === undefined ? {} : { reviewer: e.review.reviewer }),
        ...(e.review.reviewedAt === undefined ? {} : { reviewedAt: e.review.reviewedAt }),
      },
    }
  })
  return checked({ catalogVersion: value.catalogVersion, digest, entries })
}
export const publicationKey = (v: MarketPublication) => [v.id, v.version, v.digest].join('/')
export function adaptedPackages(teams: CatalogEntry[]) {
  return new Map(
    teams
      .filter((t) => !t.archived && t.adaptedFrom)
      .map((t) => [publicationKey(t.adaptedFrom!), t]),
  )
}
export class OfficialMarketDirectory {
  private readonly db: Database
  private readonly root: string
  constructor(db: Database, root: string) {
    this.db = db
    this.root = root
  }
  private bundled: { digest: string; value: MarketDirectorySnapshot } | undefined
  private async release(digest: string | undefined) {
    if (!digest) return null
    if (this.bundled?.digest === digest) return this.bundled.value
    const value = checked(
      JSON.parse(await readFile(join(this.root, 'market-directory.json'), 'utf8')),
    )
    if (sha256(canonicalJson(value)) !== digest)
      throw new HttpError(422, 'market_snapshot_mismatch')
    this.bundled = { digest, value }
    return value
  }
  async current(
    bundledDigest: string | undefined,
    reader: Pick<PoolClient, 'query'> = this.db.pool,
  ) {
    const baseline = await this.release(bundledDigest)
    const result = await reader.query<{ directory: MarketDirectorySnapshot }>(
      'SELECT directory FROM official_market_directory WHERE singleton',
    )
    const saved = result.rows[0]?.directory
    if (!saved) return baseline
    if (!baseline || versions.compare(saved.catalogVersion, baseline.catalogVersion) > 0)
      return saved
    return baseline
  }
  async accept(update: MarketDirectorySnapshot, bundledDigest: string | undefined) {
    const baseline = await this.release(bundledDigest)
    await this.db.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(1834771601,3)')
      const prior = await client.query<{ directory: MarketDirectorySnapshot }>(
        'SELECT directory FROM official_market_directory WHERE singleton FOR UPDATE',
      )
      for (const other of [baseline, prior.rows[0]?.directory]) {
        if (!other) continue
        const order = versions.compare(update.catalogVersion, other.catalogVersion)
        if (order < 0 || (order === 0 && other.digest !== update.digest))
          throw new HttpError(409, 'catalog_revision_conflict')
      }
      await client.query(
        'INSERT INTO official_market_directory(singleton,directory) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET directory=EXCLUDED.directory',
        [update],
      )
    })
  }
  async list(
    bundledDigest: string | undefined,
    teams: CatalogEntry[],
  ): Promise<MarketDirectory | null> {
    const directory = await this.current(bundledDigest)
    if (!directory) return null
    const adapted = adaptedPackages(teams)
    return {
      catalogVersion: directory.catalogVersion,
      entries: directory.entries.map((entry) => ({
        ...entry,
        compatibility: adapted.has(publicationKey(entry)) ? 'adapted' : 'browse-only',
      })),
    }
  }
}
