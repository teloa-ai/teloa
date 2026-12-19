import assert from 'node:assert/strict'
import test from 'node:test'
import { renderSolarisWebShellHtml, solarisWebShellAssets } from '../src/web-shell.ts'

test('Solaris Web Shell 输出独立 Teloa HTML，字符集声明在前 1024 字节且内联启动样式', () => {
  const html = renderSolarisWebShellHtml()
  assert.ok(html.includes('<title>Teloa</title>'))
  assert.ok(html.includes('<script type="module" src="/assets/app.js"></script>'))
  assert.ok(!html.includes('DeepSeek Harness'))
  assert.ok(!html.includes('__ModuleLoader__'))
  const charsetIndex = html.indexOf('<meta charset="utf-8">')
  const styleIndex = html.indexOf('<style>')
  assert.ok(charsetIndex >= 0 && charsetIndex < 1024)
  assert.ok(styleIndex > charsetIndex)
})

test('Solaris Web Shell 静态资源提供浅深色 SVG 图标和 PWA 清单', () => {
  const assets = solarisWebShellAssets()
  assert.equal(assets['/favicon.svg']?.contentType, 'image/svg+xml')
  assert.ok(assets['/favicon.svg']?.body.includes('<svg'))
  assert.equal(assets['/favicon-dark.svg']?.contentType, 'image/svg+xml')
  assert.equal(assets['/manifest.webmanifest']?.contentType, 'application/manifest+json')
  const manifest = JSON.parse(assets['/manifest.webmanifest']!.body)
  assert.equal(manifest.name, 'Teloa')
})
