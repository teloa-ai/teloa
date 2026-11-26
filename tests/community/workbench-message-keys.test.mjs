import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import { createServer } from 'vite'

const root = 'packages/teloa/workbench/src/client/'

function fromProvider(declaration) {
  return (
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer &&
    ts.isCallExpression(declaration.initializer) &&
    ts.isIdentifier(declaration.initializer.expression) &&
    declaration.initializer.expression.text === 'useI18n'
  )
}

// Follow the local binding. Composer, shortcut and PDF components also use a function named t
// whose short keys are expanded by their caller before reaching the workbench catalog.
function isWorkbenchTranslator(expression, checker) {
  if (ts.isIdentifier(expression)) {
    return checker
      .getSymbolAtLocation(expression)
      ?.declarations?.some(
        (declaration) =>
          ts.isBindingElement(declaration) &&
          (declaration.propertyName ?? declaration.name).getText() === 't' &&
          fromProvider(declaration.parent.parent),
      )
  }
  if (ts.isPropertyAccessExpression(expression) && expression.name.text === 't') {
    return checker.getSymbolAtLocation(expression.expression)?.declarations?.some(fromProvider)
  }
  return false
}

function literalKeys(argument) {
  if (ts.isStringLiteralLike(argument)) return [argument.text]
  if (ts.isParenthesizedExpression(argument)) return literalKeys(argument.expression)
  if (
    ts.isBinaryExpression(argument) &&
    [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(
      argument.operatorToken.kind,
    )
  )
    return [...literalKeys(argument.left), ...literalKeys(argument.right)]
  if (ts.isConditionalExpression(argument))
    return [...literalKeys(argument.whenTrue), ...literalKeys(argument.whenFalse)]
  return []
}

test('literal message keys in the shipped workbench resolve in the product catalog', async (t) => {
  const inputs = JSON.parse(
    await readFile('packages/teloa/workbench/dist/.teloa-inputs.json', 'utf8'),
  )
  const files = inputs.filter((p) => p.startsWith(root) && /\.tsx?$/.test(p)).map((p) => resolve(p))
  assert.ok(files.length, 'Build the community workbench before checking its message keys')
  const program = ts.createProgram(files, {
    noResolve: true,
    noLib: true,
    types: [],
    jsx: ts.JsxEmit.Preserve,
  })
  const checker = program.getTypeChecker()
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  })
  t.after(() => vite.close())
  const { MESSAGE_KEYS, translateMessage } = await vite.ssrLoadModule(
    '/' + root + 'i18n/messages.ts',
  )
  const known = new Set(MESSAGE_KEYS),
    checked = new Set(),
    missing = []
  for (const file of files) {
    const source = program.getSourceFile(file)
    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        node.arguments[0] &&
        isWorkbenchTranslator(node.expression, checker)
      ) {
        for (const key of literalKeys(node.arguments[0])) {
          checked.add(key)
          if (!known.has(key)) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
            missing.push(relative(resolve(root), file) + ':' + (line + 1) + ' ' + key)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  assert.ok(
    checked.has('navigation.tasks'),
    'Expected to inspect the workbench translation binding',
  )
  assert.deepEqual(missing, [])
  assert.equal(translateMessage('zh-CN', 'status.unknown'), '状态未知')
  assert.equal(translateMessage('fr', 'status.unknown'), 'État inconnu')
  t.diagnostic(checked.size + ' distinct literal keys checked in the built client')
})
