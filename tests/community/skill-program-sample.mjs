import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const { zipSync, strToU8 } = createRequire(resolve('packages/teloa/workbench/package.json'))(
  'fflate',
)
export const sampleProgramManifest = {
  format: 'teloa.skill-program/v1',
  runtime: 'node',
  scripts: [
    { id: 'total', entry: 'scripts/total.mjs', applications: [] },
    {
      id: 'stock',
      entry: 'scripts/stock.mjs',
      applications: [{ application: 'sample/inventory', operation: 'read' }],
    },
  ],
}

export function sampleProgramArchive({
  root = '',
  level = 6,
  manifest = sampleProgramManifest,
  skillText = '# 盘点\n核对选定的数量。',
  stockProgram = 'export default (input, tools) => tools.callApplication("sample/inventory", "read", input)',
} = {}) {
  const files = {
    'SKILL.md': skillText,
    'teloa.skill-program.json': JSON.stringify(manifest),
    'scripts/total.mjs':
      'const initial = await Promise.resolve(0); export default ({ first, second }) => ({ total: initial + first + second })',
    'scripts/stock.mjs': stockProgram,
    'data/标签.txt': '合成样品',
  }
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([path, value]) => [
          (root ? root + '/' : '') + path,
          strToU8(value),
        ]),
      ),
      { level },
    ),
  )
}
