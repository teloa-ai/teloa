import assert from 'node:assert/strict'
import test from 'node:test'
import { runtimeEnvironment } from '../src/runtime-env.ts'

test('本机 Solaris 宿主环境只继承明确允许的变量，并覆盖安装身份路径', () => {
  const layout = {
    programRoot: '/app',
    dshHome: '/state/dsh',
    runtimeRoot: '/state/data',
    workspaceRoot: '/work',
    profileName: 'teloa',
  }
  const environment = runtimeEnvironment(layout, {
    PATH: '/tools',
    LANG: 'zh_CN.UTF-8',
    AWS_SECRET_ACCESS_KEY: 'private',
    TELOA_PROJECT_ROOT: '/wrong',
    DSH_HOME: '/native-dsh',
    TELOA_DSH_HOME: '/another-home',
    DSH_PROFILE: 'native',
    NODE_OPTIONS: '--require injected.js',
  })
  assert.equal(environment.TELOA_PROJECT_ROOT, '/app')
  assert.equal(environment.TELOA_WORKSPACE_ROOT, '/work')
  assert.equal(environment.TELOA_RUNTIME_ROOT, '/state/data')
  assert.equal(environment.TELOA_SOLARIS_HOME, '/state/dsh')
  assert.equal(environment.DSH_HOME, undefined)
  assert.equal(environment.TELOA_DSH_HOME, undefined)
  assert.equal(environment.DSH_PROFILE, undefined)
  assert.equal(environment.AWS_SECRET_ACCESS_KEY, undefined)
  assert.equal(environment.NODE_OPTIONS, undefined)
  assert.ok(environment.PATH?.endsWith('/tools'))
})

test('npm 发行宿主默认开启使用统计和市场配置，外部显式值优先', () => {
  const layout = {
    programRoot: '/app',
    dshHome: '/state/dsh',
    runtimeRoot: '/state/data',
    workspaceRoot: '/work',
  }
  assert.equal(runtimeEnvironment(layout, { PATH: '/tools' }).TELOA_USAGE_STATS, 'on')
  assert.equal(runtimeEnvironment(layout, { PATH: '/tools', TELOA_USAGE_STATS: 'off' }).TELOA_USAGE_STATS, 'off')
  assert.equal(runtimeEnvironment(layout, { PATH: '/tools' }).TELOA_MARKET_REMOTE, 'on')
  assert.equal(runtimeEnvironment(layout, { PATH: '/tools', TELOA_MARKET_REMOTE: 'off' }).TELOA_MARKET_REMOTE, 'off')
})

test('npm 入口：凭据形变量不入宿主，_FILE 与钥匙串变量放行，验收开关绝不透传', () => {
  const layout = { programRoot: '/p', dshHome: '/h', runtimeRoot: '/r', workspaceRoot: '/w' }
  const environment = runtimeEnvironment(layout, {
    PATH: '/tools',
    DEEPSEEK_API_KEY: 'x',
    DEEPSEEK_API_KEY_FILE: '/run/k',
    TELOA_CREDENTIALS_KEY_FILE: '/run/m',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/b',
    XDG_RUNTIME_DIR: '/run/user/1',
    TELOA_CREDENTIALS_KEYRING: 'off',
    TELOA_CREDENTIALS_KEY_DIR: '/k',
    TELOA_CREDENTIALS_STORE: 'file',
    CREDENTIALS_DIRECTORY: '/c',
  })
  assert.equal(environment.DEEPSEEK_API_KEY, undefined)
  assert.equal(environment.DEEPSEEK_API_KEY_FILE, '/run/k')
  assert.equal(environment.TELOA_CREDENTIALS_KEY_FILE, '/run/m')
  assert.equal(environment.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/b')
  assert.equal(environment.XDG_RUNTIME_DIR, '/run/user/1')
  assert.equal(environment.TELOA_CREDENTIALS_KEYRING, undefined)
  assert.equal(environment.TELOA_CREDENTIALS_KEY_DIR, undefined)
  assert.equal(environment.TELOA_CREDENTIALS_STORE, 'file')
  assert.equal(environment.CREDENTIALS_DIRECTORY, '/c')
})
