import { readFile } from 'node:fs/promises'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { sha256 } from '@teloa/protocol/node'
import { verifyCatalogBytes } from '../catalog/index.ts'

const digest = z.string().regex(/^[0-9a-f]{64}$/)
const entry = z.strictObject({
  id: z.uuid(),
  applicationDigest: digest,
  actionDigest: digest,
  tool: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
  endpoint: z.url().refine((s) => {
    const u = new URL(s)
    return (
      ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && !u.hash && !u.search
    )
  }),
  effect: z.enum(['internal-draft', 'reversible-annotation']),
  basis: z.string().trim().min(1).max(1000),
  validUntil: z.iso.datetime({ offset: true }),
})
const catalog = z.strictObject({
  format: z.literal('teloa.reviewed-application-tools/v1'),
  revision: z.int().positive(),
  entries: z.array(entry).max(1000),
})
export async function readAssessments(file: string, publicKey: string) {
  const [bytes, signature] = await Promise.all([readFile(file), readFile(file + '.sig')])
  if (bytes.length > 2 * 1024 * 1024 || signature.length > 512)
    throw new Error('Invalid reviewed tool catalog size')
  verifyCatalogBytes(bytes, signature, publicKey)
  const doc = catalog.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  if (
    new Set(doc.entries.map((e) => e.id)).size !== doc.entries.length ||
    new Set(
      doc.entries.map((e) =>
        JSON.stringify([e.applicationDigest, e.actionDigest, e.tool, e.endpoint]),
      ),
    ).size !== doc.entries.length
  )
    throw new Error('Duplicate reviewed tool')
  return { doc, digest: sha256(bytes) }
}
export async function installAssessments(
  c: PoolClient,
  { doc, digest }: Awaited<ReturnType<typeof readAssessments>>,
) {
  await c.query('SELECT pg_advisory_xact_lock(1834771601,144)')
  const prior = (
    await c.query<{ revision: number; digest: string }>(
      'SELECT revision,digest FROM reviewed_tool_catalog',
    )
  ).rows[0]
  if (
    prior &&
    (prior.revision > doc.revision || (prior.revision === doc.revision && prior.digest !== digest))
  )
    throw new Error('Reviewed tool catalog revision conflict')
  if (prior?.digest === digest) return
  await c.query(
    'UPDATE reviewed_application_tools SET withdrawn_at=clock_timestamp() WHERE withdrawn_at IS NULL AND NOT (id=ANY($1::uuid[]))',
    [doc.entries.map((e) => e.id)],
  )
  for (const e of doc.entries) {
    const result = await c.query(
      `INSERT INTO reviewed_application_tools(id,application_digest,action_digest,tool,endpoint,basis,effect,valid_until)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO UPDATE SET valid_until=EXCLUDED.valid_until
      WHERE reviewed_application_tools.withdrawn_at IS NULL AND reviewed_application_tools.valid_until>clock_timestamp() AND
        (reviewed_application_tools.application_digest,reviewed_application_tools.action_digest,reviewed_application_tools.tool,reviewed_application_tools.endpoint,reviewed_application_tools.basis,reviewed_application_tools.effect)=
        (EXCLUDED.application_digest,EXCLUDED.action_digest,EXCLUDED.tool,EXCLUDED.endpoint,EXCLUDED.basis,EXCLUDED.effect) RETURNING id`,
      [
        e.id,
        e.applicationDigest,
        e.actionDigest,
        e.tool,
        e.endpoint,
        e.basis,
        e.effect,
        e.validUntil,
      ],
    )
    if (!result.rowCount)
      throw new Error('A changed or withdrawn tool assessment requires a new ID')
  }
  await c.query(
    `INSERT INTO reviewed_tool_catalog(singleton,revision,digest) VALUES(true,$1,$2)
    ON CONFLICT(singleton) DO UPDATE SET revision=EXCLUDED.revision,digest=EXCLUDED.digest`,
    [doc.revision, digest],
  )
}
