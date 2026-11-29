import { existsSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import {
  forbiddenLayer,
  isEngine,
  isInstalledEngineFile,
  within,
  workspacePackages,
} from './workspace.mjs'

function domain(path, pkg) {
  const parts = relative(pkg.dir, path).split('/')
  return parts[0] === 'src' && parts[1] === 'domains' ? parts[2] : undefined
}

function publicFiles(pkg) {
  const exports = pkg.manifest.exports
  function paths(value) {
    if (typeof value === 'string') return [resolve(pkg.dir, value)]
    return value ? Object.values(value).flatMap(paths) : []
  }
  return paths(exports)
}

function compilerOptions(filename, root) {
  const config =
    ts.findConfigFile(dirname(filename), ts.sys.fileExists) ??
    (existsSync(join(root, 'tsconfig.base.json')) ? join(root, 'tsconfig.base.json') : undefined)
  if (!config) return { moduleResolution: ts.ModuleResolutionKind.Bundler }
  const raw = ts.readConfigFile(config, ts.sys.readFile)
  if (raw.error) throw new Error(ts.flattenDiagnosticMessageText(raw.error.messageText, '\n'))
  return ts.parseJsonConfigFileContent(
    raw.config,
    { ...ts.sys, readDirectory: () => [] },
    dirname(config),
  ).options
}

const root = fileURLToPath(new URL('../../', import.meta.url))
let cachedProject
function project() {
  if (!cachedProject) {
    const packages = workspacePackages(root)
    cachedProject = {
      packages,
      byName: new Map(packages.map((pkg) => [pkg.manifest.name, pkg])),
      configs: new Map(),
    }
  }
  return cachedProject
}

function importProblem(filename, specifier) {
  const { packages, byName, configs } = project()
  const owner = packages.find((pkg) => within(filename, pkg.dir))
  if (!owner || owner.role === 'legacy') return
  const name = specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/')
  const named = byName.get(name)
  if (
    owner.role === 'platform' &&
    named?.role === 'sdk' &&
    !['@teloa/sdk/contract', '@teloa/sdk/openapi.json'].includes(specifier)
  )
    return '平台只使用对外接口的公开契约'
  if (isEngine(name) && owner.role !== 'node-dsh-adapter') return 'DSH 仅能从 Node 适配器导入'
  if (named && forbiddenLayer(owner.role, named.role)) return forbiddenLayer(owner.role, named.role)

  const directory = dirname(filename)
  if (!configs.has(directory)) configs.set(directory, compilerOptions(filename, root))
  const resolution = ts.resolveModuleName(
    specifier,
    filename,
    configs.get(directory),
    ts.sys,
  ).resolvedModule
  if (isEngine(resolution?.packageId?.name ?? '') && owner.role !== 'node-dsh-adapter')
    return '别名指向 DSH'
  const localPath =
    specifier.startsWith('.') || isAbsolute(specifier) ? resolve(directory, specifier) : null
  const file = resolution?.resolvedFileName ?? localPath
  if (!file) {
    if (named && specifier !== name) return '使用包公开入口'
    if (specifier.startsWith('#') || specifier.startsWith('@/')) return '无法解析项目别名'
    return
  }
  const actual = existsSync(file) ? realpathSync(file) : file
  if (owner.role !== 'node-dsh-adapter' && isInstalledEngineFile(actual)) return '解析目标属于 DSH'
  const target = packages.find((pkg) => within(actual, pkg.dir))
  if (!target) {
    if (within(actual, root) && !relative(root, actual).split('/').includes('node_modules'))
      return '跨包依赖须通过已登记的公开入口'
    return
  }
  const reason = forbiddenLayer(owner.role, target.role)
  if (reason) return reason
  if (
    owner.role === 'platform' &&
    target.role === 'sdk' &&
    !['contract.mjs', 'contract.d.mts', 'openapi.json'].includes(relative(target.dir, actual))
  )
    return '平台只使用对外接口的公开契约'
  if (owner !== target && !publicFiles(target).includes(actual)) return '使用包公开入口'
  const destDomain = domain(actual, target)
  if (destDomain && destDomain !== domain(filename, owner)) {
    const index = join(target.dir, 'src/domains', destDomain, 'index')
    if (!['.ts', '.tsx', '.js', '.mjs'].some((extension) => actual === index + extension))
      return '使用领域公开入口'
  }
}

export const importBoundaries = {
  meta: { type: 'problem', schema: [], messages: { denied: '{{source}}：{{reason}}' } },
  create(context) {
    function check(node) {
      if (!node) return
      let value = node.value
      if (node.type === 'TemplateLiteral' && node.expressions.length === 0)
        value = node.quasis[0].value.cooked
      if (typeof value !== 'string') {
        context.report({
          node,
          messageId: 'denied',
          data: { source: '动态加载', reason: '使用可解析的模块标识' },
        })
        return
      }
      const reason = importProblem(context.physicalFilename, value)
      if (reason) context.report({ node, messageId: 'denied', data: { source: value, reason } })
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source ?? node.argument?.literal),
      TSExternalModuleReference: (node) => check(node.expression),
      CallExpression(node) {
        const callee = node.callee
        if (
          callee.name === 'require' ||
          (callee.object?.name === 'require' && callee.property?.name === 'resolve')
        )
          check(node.arguments[0])
      },
    }
  },
}
