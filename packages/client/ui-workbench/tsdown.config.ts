import { aboutContactBuildProfile } from './about-contact-profile.ts'
import { readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  nodeLibraryBundle,
  standaloneAppBundle,
  standaloneBrowserChunk,
  standaloneClientBundle,
} from '../tsdown.preset.ts'
import { renderSolarisWebShellHtml } from './src/web-shell.ts'

const manifest = JSON.parse(readFileSync(new URL('../../cli/package.json', import.meta.url), 'utf8'))
const harnessPkg = JSON.parse(
  readFileSync(new URL('../../harness-solaris/package.json', import.meta.url), 'utf8'),
)
const solarisVersion = String(harnessPkg.dependencies?.['solaris-agent'] ?? '2.0.1')
const contacts = aboutContactBuildProfile(process.env.TELOA_CONTACT_PROFILE ?? 'community')

const app = standaloneAppBundle('@teloa/client-ui-workbench', 'src/client/app.tsx', 'app')
app.alias = contacts.alias
app.define = {
  ...app.define,
  'import.meta.url': 'undefined',
  __TELOA_VERSION__: JSON.stringify(manifest.version),
  __SOLARIS_VERSION__: JSON.stringify(solarisVersion),
}
const appOutput = app.outputOptions
if (appOutput && typeof appOutput !== 'function') {
  appOutput.banner = `// teloa-contact-profile:${contacts.profile}\n`
}
app.onSuccess = () => {
  const libDir = fileURLToPath(new URL('./lib/', import.meta.url))
  mkdirSync(libDir, { recursive: true })
  writeFileSync(new URL('./lib/index.html', import.meta.url), renderSolarisWebShellHtml(), 'utf8')
}

const vegaRequire = createRequire(
  realpathSync(fileURLToPath(new URL('./node_modules/vega/package.json', import.meta.url))),
)
const browserBuild = (name: string) => vegaRequire.resolve(name).replace(/\.node\.js$/, '.browser.js')
const chart = standaloneBrowserChunk(
  '@teloa/client-ui-workbench',
  'chart',
  'src/client/business-chart-vega.ts',
)
chart.alias = {
  'vega-canvas': browserBuild('vega-canvas'),
  'vega-loader': browserBuild('vega-loader'),
}

export default [
  nodeLibraryBundle('lib/types/index.js'),
  app,
  chart,
  standaloneClientBundle(
    '@teloa/client-ui-workbench',
    'src/client/guest.tsx',
    'src/client/guest-styles.ts',
  ),
]
