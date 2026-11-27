import { gzipSync } from 'node:zlib'

/** Publish smaller wire representations of the final public bundles. */
export const workbenchCompression = {
  name: 'teloa-workbench-compression',
  enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_options, bundle) {
      for (const item of Object.values(bundle)) {
        const match = /^assets\/([^/]+\.(?:css|js))$/.exec(item.fileName)
        if (!match) continue
        const source = Buffer.from(item.type === 'chunk' ? item.code : item.source)
        const compressed = gzipSync(source)
        if (compressed.length >= source.length) continue
        // A release built on another OS must have the same public asset fingerprint.
        compressed[9] = 255
        this.emitFile({
          type: 'asset',
          fileName: 'assets/encoded/' + match[1] + '.gz',
          source: compressed,
        })
      }
    },
  },
}
