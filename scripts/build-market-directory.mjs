import { readFile, stat } from 'node:fs/promises'
import { canonicalJson, sha256 } from '../packages/teloa/protocol/lib/node/index.js'
import {
  projectMarketDirectory,
  verifyCatalogBytes,
} from '../packages/teloa/platform/lib/domains/catalog/market-directory.js'

// The release pins the displayed fields. The signed publisher index also contains installation recipes.
const [indexPath, signaturePath] = process.argv.slice(2)
if (!indexPath || !signaturePath)
  throw new Error('Expected a market index file and its detached signature')
if ((await stat(indexPath)).size > 5 * 1024 * 1024 || (await stat(signaturePath)).size > 512)
  throw new Error('Market index or signature exceeds its size limit')
const [bytes, signature, pem] = await Promise.all([
  readFile(indexPath),
  readFile(signaturePath),
  readFile(new URL('../team-packages/catalog-public.pem', import.meta.url), 'utf8'),
])
verifyCatalogBytes(bytes, signature, pem)
const directory = projectMarketDirectory(
  JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
  sha256(bytes),
)
console.error(
  'Verified market directory %s (%d entries). Release digest %s',
  directory.catalogVersion,
  directory.entries.length,
  sha256(canonicalJson(directory)),
)
process.stdout.write(JSON.stringify(directory, null, 2) + '\n')
