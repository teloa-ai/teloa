import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInstalledEngineFile, within, workspacePackages } from './workspace.mjs'
import { workbenchPdf } from './workbench-pdf.mjs'
import { spreadsheetNotices } from './workbench-spreadsheet.mjs'
import { workbenchCompression } from './workbench-compression.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const packages = workspacePackages(root)
const inputs = new Set()
function collectInputs(context) {
  for (const module of context.getModuleIds()) {
    const path = module.replace(/^\0/, '').split('?')[0]
    if (!isAbsolute(path)) continue
    const actual = realpathSync.native(path)
    const owner = packages.find((pkg) => within(actual, pkg.dir))
    const name = relative(root, actual)
    if (
      (owner && !['protocol', 'workbench'].includes(owner.role)) ||
      isInstalledEngineFile(actual) ||
      within(actual, resolve(root, '.runtime'))
    )
      context.error('Unexpected workbench input: ' + name)
    inputs.add(name)
  }
}
export default {
  worker: {
    format: 'es',
    plugins: () => [
      {
        name: 'teloa-worker-inputs',
        generateBundle() {
          collectInputs(this)
        },
      },
    ],
  },
  plugins: [
    workbenchPdf,
    spreadsheetNotices,
    workbenchCompression,
    {
      name: 'teloa-workbench-inputs',
      generateBundle() {
        collectInputs(this)
        this.emitFile({
          type: 'asset',
          fileName: '.teloa-inputs.json',
          source: JSON.stringify([...inputs].sort(), null, 2),
        })
        const { name, version } = packages.find((pkg) => pkg.role === 'workbench').manifest
        this.emitFile({
          type: 'asset',
          fileName: '.teloa-release.json',
          source: JSON.stringify({ name, version }) + '\n',
        })
      },
    },
  ],
}
