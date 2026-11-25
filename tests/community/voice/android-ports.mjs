import { setTimeout as delay } from 'node:timers/promises'

/** ADB may lose the reply after removing a mapping. Verify the mapping on the selected device. */
export async function releaseAndroidPort(adb, { serial, direction, port, target }) {
  const address = 'tcp:' + port
  const listed = async () => {
    const { stdout } = await adb(direction, '--list')
    return stdout
      .trim()
      .split(/\r?\n/u)
      .some((line) => {
        const [device, from, to] = line.trim().split(/\s+/u)
        return (direction === 'reverse' || device === serial) && from === address && to === target
      })
  }
  let cause
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      if (!(await listed())) return
      await adb(direction, '--remove', address)
      if (!(await listed())) return
    } catch (error) {
      // A disconnected device cannot confirm cleanup. Wait for the selected transport to return.
      if (
        !/protocol fault|couldn.t read|connection (?:reset|closed)|device .*not found|device offline|no devices|listener .*not found|cannot remove listener|transport (?:error|closed)/iu.test(
          error.message,
        )
      )
        throw error
      cause = error
    }
    if (attempt < 6) await delay(200 * (attempt + 1))
  }
  throw new Error('Unable to confirm ADB ' + direction + ' cleanup for ' + address, { cause })
}
