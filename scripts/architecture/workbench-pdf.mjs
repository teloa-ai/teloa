import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(
  new URL('../../packages/teloa/workbench/package.json', import.meta.url),
)
const resources = { cMapUrl: 'cmaps', standardFontDataUrl: 'standard_fonts', wasmUrl: 'wasm' }
const id = '\0teloa-pdf-assets'

/** Keep offline fonts, mappings, image decoders and notices paired with the workbench PDF worker. */
export const workbenchPdf = {
  name: 'teloa-workbench-pdf-assets',
  resolveId(source) {
    if (source === 'virtual:teloa-pdf-assets') return id
  },
  load(module) {
    if (module !== id) return
    const root = dirname(require.resolve('pdfjs-dist/package.json'))
    const version = require('pdfjs-dist/package.json').version
    const licenseFile = 'assets/pdfjs-dist-' + version + '-licenses.txt'
    const notices = ['LICENSE']
    const assets = {}
    for (const [kind, directory] of Object.entries(resources)) {
      const entries = {}
      for (const file of readdirSync(join(root, directory)).sort()) {
        const path = join(root, directory, file)
        this.addWatchFile(path)
        if (file.startsWith('LICENSE')) notices.push(directory + '/' + file)
        else entries[file] = readFileSync(path).toString('base64')
      }
      assets[kind] = entries
    }
    this.emitFile({
      type: 'asset',
      fileName: licenseFile,
      source: notices
        .map((path) => path + '\n\n' + readFileSync(join(root, path), 'utf8'))
        .join('\n\n'),
    })
    return (
      '/*! PDF.js and bundled resources: /' +
      licenseFile +
      ' */\nexport default ' +
      JSON.stringify(assets)
    )
  },
}
