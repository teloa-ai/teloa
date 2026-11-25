import { readFile, stat } from 'node:fs/promises'
import { marketPackageContentsIndex } from '../packages/teloa/protocol/lib/index.js'
import { canonicalJson, sha256 } from '../packages/teloa/protocol/lib/node/index.js'
import { verifyCatalogBytes } from '../packages/teloa/platform/lib/domains/catalog/market-directory.js'

// The public index authenticates the displayed edition. A separately pinned release authenticates its files.
const [indexPath, signaturePath, releasePath, expectedRelease] = process.argv.slice(2)
if (!indexPath || !signaturePath || !releasePath || !/^[0-9a-f]{64}$/.test(expectedRelease ?? ''))
  throw new Error(
    'Expected a signed index, detached signature, release snapshot and pinned release index SHA-256',
  )

async function readBounded(path, limit) {
  if ((await stat(path)).size > limit) throw new Error('Catalog input exceeds its size limit')
  const bytes = await readFile(path)
  if (bytes.length > limit) throw new Error('Catalog input exceeds its size limit')
  return bytes
}
const json = (bytes) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const [bytes, sig, releaseBytes, key] = await Promise.all([
  readBounded(indexPath, 5 * 1024 * 1024),
  readBounded(signaturePath, 512),
  readBounded(releasePath, 32 * 1024 * 1024),
  readFile(new URL('../team-packages/catalog-public.pem', import.meta.url), 'utf8'),
])
verifyCatalogBytes(bytes, sig, key)
const { index, files } = json(releaseBytes)
const published = json(bytes)
if (
  sha256(JSON.stringify(index)) !== expectedRelease ||
  index.format !== 'teloa.market-catalog/v1' ||
  index.catalogVersion !== published.catalogVersion
)
  throw new Error('Release index does not match the pinned publication')
const editions = new Map(published.entries.map((e) => [e.id + '@' + e.version, e]))

function readPackage(entry, artifact) {
  const manifest = new Map()
  const ordered = [...artifact.files].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )
  if (sha256(JSON.stringify(ordered.map((f) => [f.path, f.sha256, f.size]))) !== artifact.treeHash)
    throw new Error('Package tree digest mismatch')
  for (const f of ordered) {
    const encoded = files[entry.id + '/' + entry.version + '/' + f.path]
    if (typeof encoded !== 'string' || manifest.has(f.path))
      throw new Error('Missing or duplicate artifact file')
    const data = Buffer.from(encoded, 'base64')
    if (data.length !== f.size || data.toString('base64') !== encoded || sha256(data) !== f.sha256)
      throw new Error('Artifact file digest mismatch')
    manifest.set(f.path, data)
  }
  const source = manifest.get('teloa.json')
  const data = json(source)
  if (
    data.id !== entry[entry.kind].packageId ||
    data.version !== entry.version ||
    data.scope !== entry[entry.kind].scope
  )
    throw new Error('Manifest identity mismatch')
  const resources = data.resources.map((r) => {
    const display = { id: r.id, kind: r.kind, title: r.title }
    if (r.localized?.title?.locales) display.translations = r.localized.title.locales
    if (r.kind === 'mcp') {
      const connection = manifest.get(r.source?.path)
      const definition = connection && json(connection)
      const tools =
        definition &&
        published.entries.find(
          (e) => e.kind === 'connector' && e.connector.serverName === definition.serverName,
        )?.connector.tools
      display.readOnly = !!(
        tools &&
        definition.tools?.length &&
        definition.tools.every((name) =>
          tools.some((tool) => tool.name === name && tool.readOnly === true),
        )
      )
    }
    return display
  })
  return {
    id: entry.id,
    version: entry.version,
    digest: sha256(canonicalJson(entry)),
    packageId: data.id,
    treeDigest: artifact.treeHash,
    manifestDigest: sha256(source),
    resources,
  }
}
const packages = []
for (const { artifact, ...entry } of index.entries) {
  if (entry.kind !== 'solution' && entry.kind !== 'dashboard') continue
  const signed = editions.get(entry.id + '@' + entry.version)
  if (!signed || canonicalJson(signed) !== canonicalJson(entry))
    throw new Error('Published edition differs from the release metadata')
  packages.push(readPackage(entry, artifact))
}
const output = marketPackageContentsIndex.parse({
  format: 'teloa.market-package-contents/v1',
  sourceIndexDigest: expectedRelease,
  packages,
})
console.error(
  'Verified %d package manifests, release digest %s',
  output.packages.length,
  sha256(canonicalJson(output)),
)
process.stdout.write(JSON.stringify(output, null, 2) + '\n')
