import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import ts from 'typescript'

// Read immutable objects from Git. Removed or locally edited legacy files cannot alter the baseline.
export function sourceSnapshot(directory, commit, roots) {
  const git = (args, options) =>
    execFileSync('git', ['-C', directory, ...args], { maxBuffer: 96 * 1024 * 1024, ...options })
  const listing = git(['ls-tree', '-rz', commit, '--', ...roots]).toString('utf8')
  const files = new Map()
  for (const record of listing.split('\0').filter(Boolean)) {
    const split = record.indexOf('\t')
    const [, kind, id] = record.slice(0, split).split(' ')
    if (kind === 'blob') files.set(record.slice(split + 1), id)
  }
  const textIds = new Set(
    [...files]
      .filter(([path]) => /(?:\.(?:[cm]?[jt]sx?|css|json|patch)|(?:^|\/)LICENSE)$/.test(path))
      .map(([, id]) => id),
  )
  const bodies = new Map()
  if (textIds.size) {
    const bytes = git(['cat-file', '--batch'], { input: [...textIds].join('\n') + '\n' })
    let cursor = 0
    for (const id of textIds) {
      const end = bytes.indexOf(10, cursor)
      const [returned, kind, size] = bytes.toString('ascii', cursor, end).split(' ')
      if (returned !== id || kind !== 'blob') throw Error('Missing source blob ' + id)
      cursor = end + 1
      bodies.set(id, bytes.toString('utf8', cursor, cursor + Number(size)))
      cursor += Number(size) + 1
    }
  }
  return { files, text: (path) => bodies.get(files.get(path)) }
}

function isTypesOnly(node) {
  if (node.isTypeOnly || node.importClause?.isTypeOnly) return true
  const names = node.importClause?.namedBindings ?? node.exportClause
  return (
    !node.importClause?.name &&
    names?.elements?.length &&
    names.elements.every((entry) => entry.isTypeOnly)
  )
}

function objectField(node, key) {
  const property = node?.properties?.find((item) => item.name?.getText() === key)
  const value = property?.initializer ?? property?.name
  return value && (ts.isStringLiteralLike(value) ? value.text : value.getText())
}

function slotConditions(node) {
  const conditions = []
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent))
      conditions.push((child === parent.elseStatement ? 'else ' : '') + parent.expression.getText())
    if (ts.isConditionalExpression(parent) && child !== parent.condition)
      conditions.push((child === parent.whenFalse ? 'else ' : '') + parent.condition.getText())
    if (
      ts.isBinaryExpression(parent) &&
      child === parent.right &&
      [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(
        parent.operatorToken.kind,
      )
    )
      conditions.push(
        (parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ? 'unless ' : '') +
          parent.left.getText(),
      )
    if (ts.isForOfStatement(parent))
      conditions.push('for ' + parent.initializer.getText() + ' of ' + parent.expression.getText())
    if (
      ts.isCallExpression(parent) &&
      ts.isPropertyAccessExpression(parent.expression) &&
      parent.expression.name.text === 'inject'
    ) {
      const dependency = parent.arguments[0]
      if (
        dependency &&
        (ts.isStringLiteralLike(dependency) || ts.isArrayLiteralExpression(dependency))
      )
        conditions.push(parent.expression.getText() + '(' + dependency.getText() + ')')
    }
  }
  return conditions.reverse()
}

// Registrations in the original host often wrap a component in a local function, or inject
// another view through the options. Bind names in this file without loading the old workspace.
function registrationImports(file, calls) {
  if (!calls.length) return
  const options = {
    noResolve: true,
    noLib: true,
    types: [],
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
  }
  const host = ts.createCompilerHost(options)
  host.getSourceFile = (name) => (name === file.fileName ? file : undefined)
  const checker = ts.createProgram([file.fileName], options, host).getTypeChecker()
  for (const { node, slot } of calls) {
    const modules = new Set()
    const bindings = new Set()
    const renderer = node.arguments[1]
    function collect(value) {
      if (!value || ts.isTypeNode(value)) return
      if (ts.isIdentifier(value)) {
        const symbol = ts.isShorthandPropertyAssignment(value.parent)
          ? checker.getShorthandAssignmentValueSymbol(value.parent)
          : checker.getSymbolAtLocation(value)
        const declaration = symbol?.declarations?.[0]
        const imported = declaration && ts.findAncestor(declaration, ts.isImportDeclaration)
        if (imported) modules.add(imported.moduleSpecifier.text)
        const binding = symbol?.valueDeclaration
        if (binding && !bindings.has(binding)) {
          let referenced
          if (ts.isFunctionDeclaration(binding)) referenced = binding.body
          if (ts.isVariableDeclaration(binding) && binding.initializer) {
            const initializer = binding.initializer
            // Follow local helpers without expanding shared context objects into each slot.
            if (
              value === renderer ||
              ts.isArrowFunction(initializer) ||
              ts.isFunctionExpression(initializer) ||
              ts.isIdentifier(initializer)
            )
              referenced = initializer
          }
          if (referenced) {
            bindings.add(binding)
            collect(referenced)
          }
        }
      }
      ts.forEachChild(value, collect)
    }
    collect(node.arguments[0])
    collect(renderer)
    slot.registrationImports = [...modules].sort()
  }
}

function sourceEdges(path, body) {
  const edges = [],
    slots = []
  if (!body) return { edges, slots }
  if (path.endsWith('.css')) {
    const css = body.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const match of css.matchAll(
      /(?:url\(\s*|@import\s+(?!url\())(?:"([^"]+)"|'([^']+)'|([^'")\s]+))/g,
    )) {
      const ref = match[1] ?? match[2] ?? match[3]
      if (!/^(?:[a-z][a-z0-9+.-]*:|[/#]|var\()/i.test(ref))
        edges.push({ kind: 'style', name: ref.startsWith('.') ? ref : './' + ref })
    }
    return { edges, slots }
  }
  if (!/\.[cm]?[jt]sx?$/.test(path)) return { edges, slots }
  const file = ts.createSourceFile(path, body, ts.ScriptTarget.Latest, true)
  const imports = new Map()
  const registrations = []
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      edges.push({ kind: isTypesOnly(node) ? 'type' : 'import', name: node.moduleSpecifier.text })
      if (node.importClause?.name)
        imports.set(node.importClause.name.text, node.moduleSpecifier.text)
      for (const spec of node.importClause?.namedBindings?.elements ?? [])
        if (!spec.isTypeOnly) imports.set(spec.name.text, node.moduleSpecifier.text)
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      edges.push({ kind: 'type', name: node.argument.literal.text })
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0]
      if (arg)
        edges.push({
          kind: ts.isStringLiteralLike(arg) ? 'lazy' : 'computed',
          name: ts.isStringLiteralLike(arg) ? arg.text : arg.getText(),
        })
    } else if (ts.isNewExpression(node) && node.expression.getText() === 'URL') {
      const [arg, base] = node.arguments ?? []
      if (arg && ts.isStringLiteralLike(arg) && base?.getText() === 'import.meta.url')
        edges.push({ kind: 'asset', name: arg.text })
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const access = node.expression
      const receiver = access.expression
      const slotRegistry =
        (ts.isIdentifier(receiver) && receiver.text === 'slots') ||
        (ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'slots')
      if (access.name.text === 'register' && slotRegistry) {
        const options = node.arguments[0]
        const name = objectField(options, 'name') ?? options?.getText() ?? '(dynamic)'
        const renderer = node.arguments[1]
        const component =
          renderer &&
          (ts.isIdentifier(renderer) || ts.isPropertyAccessExpression(renderer)
            ? renderer.getText()
            : '(inline)')
        const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1
        const slot = {
          path,
          line,
          name,
          key: objectField(options, 'id') ?? objectField(options, 'key'),
          component,
          componentImport: imports.get(component),
          conditions: slotConditions(node),
        }
        slots.push(slot)
        registrations.push({ node, slot })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  registrationImports(file, registrations)
  return { edges, slots }
}

const aliases = new Map([
  ['@teloa/client-ui-kit', 'packages/client/ui-kit/src/index.tsx'],
  ['@teloa/realtime-voice/client', 'packages/realtime-voice/src/client/index.ts'],
  ['@teloa/realtime-voice/microphone', 'packages/realtime-voice/src/client/microphone.ts'],
])
function resolveSource(files, from, name) {
  if (aliases.has(name)) return aliases.get(name)
  if (!name.startsWith('.')) return null
  const target = posix.join(posix.dirname(from), name.split(/[?#]/)[0])
  if (files.has(target)) return target
  const stem = target.replace(/\.[cm]?js[x]?$/, '')
  for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.mjs', '.js', '/index.ts', '/index.tsx'])
    if (files.has(stem + ext)) return stem + ext
  return null
}

export function sourceGraph(snapshot) {
  const parsed = new Map()
  const typeHost = { fileExists: (name) => snapshot.files.has(name), readFile: snapshot.text }
  function scan(path) {
    if (!parsed.has(path)) {
      const source = sourceEdges(path, snapshot.text(path))
      for (const edge of source.edges) {
        if (edge.kind === 'type' && edge.name.startsWith('.')) {
          edge.typeSource = ts.resolveModuleName(
            edge.name,
            path,
            { moduleResolution: ts.ModuleResolutionKind.Bundler },
            typeHost,
          ).resolvedModule?.resolvedFileName
        }
      }
      parsed.set(path, source)
    }
    return parsed.get(path)
  }
  function follow(roots) {
    const paths = new Set(),
      packages = new Set(),
      types = new Set(),
      typeSources = new Set(),
      unresolvedTypeImports = new Set(),
      unresolved = new Set(),
      slots = []
    const queue = [...roots]
    while (queue.length) {
      const path = queue.pop()
      if (paths.has(path)) continue
      if (!snapshot.files.has(path)) throw Error('Missing baseline entry ' + path)
      paths.add(path)
      const scanned = scan(path)
      for (const slot of scanned.slots)
        slots.push({
          ...slot,
          componentSource: slot.componentImport
            ? resolveSource(snapshot.files, path, slot.componentImport)
            : undefined,
          registrationSources: [
            ...new Set(
              slot.registrationImports
                .map((name) => resolveSource(snapshot.files, path, name))
                .filter(Boolean),
            ),
          ].sort(),
        })
      for (const { kind, name, typeSource } of scanned.edges) {
        if (kind === 'type') {
          if (!name.startsWith('.')) types.add(name)
          else if (typeSource) typeSources.add(typeSource)
          else unresolvedTypeImports.add(path + ' → ' + name)
          continue
        }
        if (kind === 'computed') {
          unresolved.add(path + ' → import(' + name + ')')
          continue
        }
        const target = resolveSource(snapshot.files, path, name)
        if (target) queue.push(target)
        else if (name.startsWith('.')) unresolved.add(path + ' → ' + name)
        else packages.add(name)
      }
    }
    return {
      files: [...paths].sort(),
      packages: [...packages].sort(),
      typeImports: [...types].sort(),
      typeSources: [...typeSources].sort(),
      unresolvedTypeImports: [...unresolvedTypeImports].sort(),
      unresolved: [...unresolved].sort(),
      slots,
    }
  }
  return { follow }
}
