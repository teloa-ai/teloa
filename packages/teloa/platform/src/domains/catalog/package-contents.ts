import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { marketPackageContentsIndex, type MarketPublication } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

/** Display a release-reviewed manifest only when all three identifiers still match the live directory. */
export async function readReleaseMarketContents(
  root: string,
  digest: string | undefined,
  entry: MarketPublication,
) {
  if (!digest) return null
  let document: unknown
  try {
    document = JSON.parse(await readFile(join(root, 'market-package-contents.json'), 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new HttpError(422, 'market_contents_digest_mismatch')
    throw error
  }
  const parsed = marketPackageContentsIndex.safeParse(document)
  if (!parsed.success || sha256(canonicalJson(parsed.data)) !== digest)
    throw new HttpError(422, 'market_contents_digest_mismatch')
  return (
    parsed.data.packages.find(
      (p) => p.id === entry.id && p.version === entry.version && p.digest === entry.digest,
    ) ?? null
  )
}
