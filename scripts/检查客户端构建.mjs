import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))
const dir = resolve(projectRoot, 'packages/client/ui-workbench')
const manifest = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
const appCode = readFileSync(resolve(dir, 'lib/app.js'), 'utf8')
const chartCode = readFileSync(resolve(dir, 'lib/chart.js'), 'utf8')
const guestCode = readFileSync(resolve(dir, 'lib/guest.js'), 'utf8')
const hostCode = readFileSync(resolve(dir, 'lib/index.js'), 'utf8')
const indexHtml = readFileSync(resolve(dir, 'lib/index.html'), 'utf8')

const requireCheck = (ok, message) => {
  if (!ok) throw Error(message)
}

const legacyScopePrefix = ['@deepseek-ai', '/'].join('')
requireCheck(!manifest.dsh, '工作台 package.json 不得再包含 DSH 元数据。')
requireCheck(!manifest.engines?.dsh, '工作台 package.json 不得再声明 DSH 引擎。')
requireCheck(
  !JSON.stringify(manifest).includes(legacyScopePrefix),
  '工作台 package.json 不得包含遗留作用域依赖。',
)
requireCheck(
  manifest.exports?.['./app']?.default === './lib/app.js',
  '工作台 ./app 出口必须指向 ./lib/app.js。',
)
requireCheck(
  !appCode.includes('window.__ModuleLoader__') && !chartCode.includes('window.__ModuleLoader__'),
  '独立 Solaris 浏览器产物不得包含 window.__ModuleLoader__ 包装。',
)
requireCheck(
  !appCode.includes(legacyScopePrefix) &&
    !guestCode.includes(legacyScopePrefix) &&
    !hostCode.includes(legacyScopePrefix),
  '构建产物不得残留遗留运行时引用。',
)
requireCheck(/createElement\(["'`]style["'`]\)/.test(appCode), 'CSS 未内联到工作台产物 lib/app.js。')
requireCheck(!appCode.includes('node:crypto') && !guestCode.includes('node:crypto'), '浏览器产物不得包含 node:crypto 外部依赖。')
requireCheck(appCode.includes('data:image/svg+xml;base64,'), '品牌资源未内联到 lib/app.js。')
requireCheck(
  indexHtml.includes('<title>Teloa</title>') && indexHtml.includes('/assets/app.js'),
  'lib/index.html 缺少 Teloa 标题或 /assets/app.js 入口脚本。',
)
requireCheck(chartCode.length > 1000, '看板图表分块 lib/chart.js 产物异常。')
requireCheck(guestCode.length > 1000, '访客独立入口 lib/guest.js 产物异常。')

console.log(
  'Solaris 客户端构建检查通过：lib/app.js、lib/chart.js、lib/guest.js、lib/index.js、lib/index.html 均有效，零 DSH / __ModuleLoader__ 残留。',
)
