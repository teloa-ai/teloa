import { globSync, lstatSync, readdirSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// tsc leaves old outputs behind when a source file is renamed or removed.
export function pruneTypeScriptOutputs(config) {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    config,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
      },
    },
  )
  const lib = join(dirname(config), 'lib')
  if (
    !parsed ||
    parsed.errors.length ||
    parsed.options.noEmit ||
    parsed.options.outDir !== lib ||
    !lstatSync(lib).isDirectory()
  )
    throw Error('Cannot establish the compiled outputs for ' + config)
  const expected = new Set(
    parsed.fileNames.flatMap((file) =>
      ts.getOutputFileNames(parsed, file, !ts.sys.useCaseSensitiveFileNames),
    ),
  )
  function prune(directory) {
    for (const file of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, file.name)
      if (file.isDirectory()) prune(path)
      else if (file.isFile() && /(\.js|\.d\.ts)(\.map)?$/.test(file.name) && !expected.has(path))
        unlinkSync(path)
    }
  }
  prune(lib)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  for (const config of globSync('packages/teloa/*/tsconfig.build.json', { cwd: root }))
    pruneTypeScriptOutputs(resolve(root, config))
}
