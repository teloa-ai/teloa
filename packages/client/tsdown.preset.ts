// Teloa 原生 Solaris 浏览器端构建预设：输出零外部依赖的独立浏览器 ESM 产物，不再依赖 window.__ModuleLoader__。
import { readFile } from 'node:fs/promises'
import { basename, dirname, relative, resolve as resolvePath } from 'node:path'
import { transform } from 'lightningcss'
import type { TsdownPlugin, UserConfig } from 'tsdown'

const CSS_VIRTUAL_PREFIX = '\0teloa-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'
const NODE_CRYPTO_STUB_ID = '\0teloa-browser-node-crypto.mjs'

/**
 * 浏览器产物中 `@teloa/contract` 会静态重导出仅服务端使用的 `node:crypto` 校验函数。
 * 在浏览器 ESM 打包阶段将 `node:crypto` 替换为无副作用的浏览器安全桩，避免产物顶部残留 `import "node:crypto"`。
 */
export function browserNodeCryptoStubPlugin(): TsdownPlugin {
  return {
    name: 'teloa-browser-node-crypto-stub',
    resolveId(source: string) {
      if (source === 'node:crypto') return NODE_CRYPTO_STUB_ID
      return null
    },
    load(id: string) {
      if (id !== NODE_CRYPTO_STUB_ID) return null
      return [
        'export function randomUUID() { return globalThis.crypto.randomUUID(); }',
        'export function createHash() { throw Error("node:crypto createHash 仅允许在服务端调用。"); }',
        'export function createPublicKey() { throw Error("node:crypto createPublicKey 仅允许在服务端调用。"); }',
        'export function verify() { throw Error("node:crypto verify 仅允许在服务端调用。"); }',
      ].join('\n')
    },
  }
}

function styleInjectionModule(
  id: string,
  fileId: string,
  css: string,
  classMap: Readonly<Record<string, string>>,
  registrationModule?: string,
): string {
  if (registrationModule) {
    return [
      `import {registerGuestStyle} from ${JSON.stringify(registrationModule)};`,
      `registerGuestStyle(${JSON.stringify(`${id}/${basename(fileId)}`)}, ${JSON.stringify(css)});`,
      `export default ${JSON.stringify(classMap)};`,
    ].join('\n')
  }
  const source = [
    `const css = ${JSON.stringify(css)};`,
    `const tagId = ${JSON.stringify(`${id}/${basename(fileId)}`)};`,
    "if (typeof document !== 'undefined' && document.querySelector('style[data-teloa-css=' + JSON.stringify(tagId) + ']') === null) {",
    "  const tag = document.createElement('style');",
    `  tag.dataset.teloaBundle = ${JSON.stringify(id)};`,
    '  tag.dataset.teloaCss = tagId;',
    '  tag.textContent = css;',
    '  document.head.appendChild(tag);',
    '}',
  ]
  source.push(`export default ${JSON.stringify(classMap)};`)
  return source.join('\n')
}

export function cssModulesInlinePlugin(
  id: string,
  assetRoot: string,
  registrationModule?: string,
): TsdownPlugin {
  const files = new Map<string, string>()
  const virtualFile = (prefix: string, file: string, suffix = '') => {
    const key = prefix + relative(assetRoot, file).split('\\').join('/') + suffix
    files.set(key, file)
    return key
  }
  return {
    name: 'teloa-css-modules-inline',
    resolveId(source: string, importer: string | undefined) {
      if (/\.(svg|jpe?g|webp|png)$/i.test(source)) {
        return virtualFile('\0teloa-image:', resolvePath(dirname(importer || ''), source))
      }
      if (!source.endsWith('.module.css')) return null
      const abs = importer !== undefined ? resolvePath(dirname(importer), source) : source
      return virtualFile(CSS_VIRTUAL_PREFIX, abs, CSS_VIRTUAL_SUFFIX)
    },
    async load(virtualId: string) {
      if (virtualId.startsWith('\0teloa-image:')) {
        const fileId = files.get(virtualId)
        if (!fileId) throw Error('图片虚拟模块没有登记来源。')
        const asset = await readFile(fileId)
        const mimeType = fileId.endsWith('.svg')
          ? 'image/svg+xml'
          : fileId.endsWith('.webp')
            ? 'image/webp'
            : fileId.endsWith('.png')
              ? 'image/png'
              : 'image/jpeg'
        return 'export default ' + JSON.stringify(`data:${mimeType};base64,${asset.toString('base64')}`)
      }
      if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const fileId = files.get(virtualId)
      if (!fileId) throw Error('样式虚拟模块没有登记来源。')
      this.addWatchFile(fileId)
      const source = await readFile(fileId)
      const { code, exports: cssExports } = transform({
        filename: relative(assetRoot, fileId).split('\\').join('/'),
        code: source,
        cssModules: { pattern: '[hash]_[local]' },
        minify: true,
      })
      const classMap: Record<string, string> = {}
      for (const [local, exp] of Object.entries(cssExports ?? {})) classMap[local] = exp.name
      return styleInjectionModule(id, fileId, code.toString(), classMap, registrationModule)
    },
  }
}

/** 公共访客入口：React、CSS 和品牌图全部内联到单个独立浏览器 ESM（支持宿主 CSP nonce）。 */
export function standaloneClientBundle(
  packageId: string,
  entry: string,
  styleRuntime: string,
): UserConfig {
  return {
    entry: { guest: entry },
    outDir: 'lib',
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    clean: false,
    minify: true,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    deps: { neverBundle: () => false, alwaysBundle: () => true },
    plugins: [
      browserNodeCryptoStubPlugin(),
      cssModulesInlinePlugin(`${packageId}/guest`, dirname(resolvePath(entry)), resolvePath(styleRuntime)),
    ],
    inputOptions: { resolve: { mainFields: ['module', 'browser', 'main'] } },
    outputOptions: { entryFileNames: 'guest.js', codeSplitting: false },
  }
}

/** 独立 Solaris 浏览器工作台入口（lib/app.js），React、CSS 和品牌图全部打包成原生 ESM。 */
export function standaloneAppBundle(
  packageId: string,
  entry: string,
  outputName = 'app',
): UserConfig {
  return {
    entry: { [outputName]: entry },
    outDir: 'lib',
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    clean: false,
    minify: true,
    sourcemap: true,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    deps: { neverBundle: () => false, alwaysBundle: () => true },
    plugins: [browserNodeCryptoStubPlugin(), cssModulesInlinePlugin(packageId, dirname(resolvePath(entry)))],
    inputOptions: { resolve: { mainFields: ['module', 'browser', 'main'] } },
    outputOptions: { entryFileNames: `${outputName}.js`, codeSplitting: false },
  }
}

/** 按需动态加载的独立浏览器 ESM 分块（如 lib/chart.js）。 */
export function standaloneBrowserChunk(
  packageId: string,
  name: string,
  entry: string,
): UserConfig {
  return {
    entry: { [name]: entry },
    outDir: 'lib',
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    clean: false,
    minify: true,
    sourcemap: true,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    deps: { neverBundle: () => false, alwaysBundle: () => true },
    plugins: [
      browserNodeCryptoStubPlugin(),
      cssModulesInlinePlugin(`${packageId}/${name}`, dirname(resolvePath(entry))),
    ],
    inputOptions: { resolve: { mainFields: ['module', 'browser', 'main'] } },
    outputOptions: { entryFileNames: `${name}.js`, codeSplitting: false },
  }
}

/** Node 侧入口（导出 HTML Shell 与品牌静态资源）。 */
export function nodeLibraryBundle(entry = 'lib/types/index.js'): UserConfig {
  return {
    entry: [entry],
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  }
}
