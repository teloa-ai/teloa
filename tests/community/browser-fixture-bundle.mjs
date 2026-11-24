import { resolve } from 'node:path'
import { build } from 'vite'

export async function buildBrowserFixture(entry, name) {
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: resolve(entry),
        name,
        formats: ['iife'],
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  })
  const { output } = Array.isArray(bundle) ? bundle[0] : bundle
  return {
    code: output.find((r) => r.type === 'chunk').code,
    css: output
      .filter((r) => r.type === 'asset' && r.fileName.endsWith('.css'))
      .map((r) => r.source)
      .join('\n'),
  }
}
