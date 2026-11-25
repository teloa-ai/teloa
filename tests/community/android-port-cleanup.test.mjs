import assert from 'node:assert/strict'
import test from 'node:test'
import { releaseAndroidPort } from './voice/android-ports.mjs'

test('Android cleanup checks where the original reverse mapping went after a lost removal receipt', async () => {
  let online = false,
    active = true,
    removes = 0
  const adb = async (direction, operation, address) => {
    assert.equal(direction, 'reverse')
    if (operation === '--list') {
      if (!online) {
        online = true
        throw Error("device 'emulator-fixture' not found")
      }
      return { stdout: active ? 'host-21 tcp:3011 tcp:3011\n' : 'host-22 tcp:3011 tcp:4721\n' }
    }
    assert.equal(operation, '--remove')
    assert.equal(address, 'tcp:3011')
    removes++
    active = false
    throw Error("adb: error: protocol fault (couldn't read status)")
  }
  await releaseAndroidPort(adb, {
    serial: 'emulator-fixture',
    direction: 'reverse',
    port: 3011,
    target: 'tcp:3011',
  })
  assert.equal(removes, 1)
})
test('Android cleanup preserves another device’s forward and exposes permanent ADB failures', async () => {
  const input = {
    serial: 'emulator-fixture',
    direction: 'forward',
    port: 3011,
    target: 'localabstract:chrome_devtools_remote',
  }
  await releaseAndroidPort(async (direction, operation) => {
    assert.equal(direction, 'forward')
    assert.equal(operation, '--list')
    return {
      stdout:
        'other-device tcp:3011 localabstract:chrome_devtools_remote\nemulator-fixture tcp:3012 localabstract:chrome_devtools_remote\n',
    }
  }, input)
  await assert.rejects(
    releaseAndroidPort(async () => {
      throw Error('unknown host service')
    }, input),
    /unknown host service/,
  )
})
