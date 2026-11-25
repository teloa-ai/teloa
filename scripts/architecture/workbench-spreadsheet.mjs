import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(
  new URL('../../packages/teloa/workbench/package.json', import.meta.url),
)

/** Publish each offline parser's notices alongside the spreadsheet bundle. */
export const spreadsheetNotices = {
  name: 'teloa-spreadsheet-licenses',
  generateBundle() {
    const read = (path) => {
      this.addWatchFile(path)
      return readFileSync(path, 'utf8').trimEnd()
    }
    const fortune = new URL(
      '../../packages/teloa/workbench/src/client/files/excel/FortuneSheet.txt',
      import.meta.url,
    )
    const notices = ['FortuneSheet\n\n' + read(fileURLToPath(fortune))]
    for (const name of ['exceljs', 'fast-xml-parser', 'papaparse', 'fflate', 'xlsx']) {
      const entry = require.resolve(name)
      const root =
        name === 'fast-xml-parser'
          ? dirname(dirname(entry))
          : name === 'xlsx'
            ? dirname(entry)
            : dirname(require.resolve(name + '/package.json'))
      const manifest = join(root, 'package.json')
      const { version } = require(manifest)
      const files = readdirSync(root)
        .filter((file) => /^(LICENSE|NOTICE)(\.|$)/u.test(file))
        .sort()
      if (!files.length) this.error('No license notice found for ' + name)
      for (const file of files)
        notices.push(name + ' ' + version + ' ' + file + '\n\n' + read(join(root, file)))
    }
    this.emitFile({
      type: 'asset',
      fileName: 'assets/spreadsheet-licenses.txt',
      source: notices.join('\n\n') + '\n',
    })
  },
}
