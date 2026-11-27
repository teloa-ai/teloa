import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { get } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

// The browser's fetch transparently inflates responses. Check the delivered bytes on the wire.
function raw(url, encoding) {
  const headers = encoding === undefined ? {} : { 'accept-encoding': encoding }
  return new Promise((resolve, reject) => {
    get(url, { headers }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks),
        }),
      )
    }).on('error', reject)
  })
}

test('the workbench serves the same release assets to gzip and identity clients', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const directory = resolve('packages/teloa/workbench/dist')
  f.ctx.plugin(workbenchPlugin, { directory })
  await f.ctx.lifecycle.flush()
  const html = await raw(f.base, 'gzip')
  assert.equal(html.status, 200)
  assert.equal(html.headers['content-encoding'], undefined)
  const entry = html.body.toString().match(/src="(\/assets\/[^"]+\.js)"/)[1]
  const url = f.base + entry
  const compressed = await raw(url, 'br, gzip')
  assert.equal(compressed.status, 200)
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.equal(compressed.headers.vary, 'Accept-Encoding')
  assert.equal(compressed.headers['content-type'], 'text/javascript')
  assert.match(compressed.headers['cache-control'], /immutable/)
  assert.equal(Number(compressed.headers['content-length']), compressed.body.length)
  const original = await readFile(join(directory, entry))
  assert.ok(compressed.body.length < original.length)
  assert.deepEqual(gunzipSync(compressed.body), original)
  for (const encoding of [undefined, '', 'br', 'gzip;q=0, *;q=1', 'gzip;q=0.5, identity;q=1']) {
    const response = await raw(url, encoding)
    assert.equal(response.status, 200)
    assert.equal(response.headers['content-encoding'], undefined)
    assert.equal(response.headers.vary, 'Accept-Encoding')
    assert.deepEqual(response.body, original)
  }
  assert.equal((await raw(url, '*;q=0.8, identity;q=0')).headers['content-encoding'], 'gzip')
  assert.equal((await raw(url, 'gzip;q=0, identity;q=0')).status, 406)
  assert.equal((await raw(f.base + '/assets/missing.js', '*;q=0')).status, 404)
  assert.equal(
    (await raw(f.base + '/assets/encoded' + entry.slice('/assets'.length) + '.gz')).status,
    404,
  )
  const variants = await readdir(join(directory, 'assets/encoded'))
  assert.ok(variants.some((name) => name.endsWith('.css.gz')))
  for (const name of variants) {
    assert.match(name, /\.(js|css)\.gz$/)
    const file = join(directory, 'assets', name.slice(0, -3))
    assert.deepEqual(
      gunzipSync(await readFile(join(directory, 'assets/encoded', name))),
      await readFile(file),
      name,
    )
  }
  for (const name of await readdir(join(directory, 'assets'))) {
    if (!/\.(js|css)$/.test(name) || variants.includes(name + '.gz')) continue
    const url = f.base + '/assets/' + name
    const response = await raw(url, 'gzip')
    assert.equal(response.status, 200)
    assert.equal(response.headers['content-encoding'], undefined)
    assert.deepEqual(response.body, await readFile(join(directory, 'assets', name)))
    assert.equal((await raw(url, 'gzip, identity;q=0')).status, 406)
  }
  const session = await raw(f.base + '/api/session', 'gzip')
  assert.equal(session.status, 200)
  assert.equal(session.headers['cache-control'], 'no-store')
  assert.equal(session.headers['content-encoding'], undefined)
})
