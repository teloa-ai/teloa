import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { publicKeyText } from '@teloa/protocol/node'
import type { NodeRegistry } from './registry.ts'

/** This operator-provisioned channel exchanges public identities only. Replacing or revoking the enrolled key requires operator action. */
export async function publishDefaultPairing(
  registry: NodeRegistry,
  keyFile: string,
  pairingFile: string,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    let publicKey
    try {
      publicKey = publicKeyText.parse(JSON.parse(await readFile(keyFile, 'utf8')).nodeKey)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (publicKey) {
      const result = await registry.provisionDefault(publicKey)
      if (result === 'revoked') {
        await rm(pairingFile, { force: true })
        return
      }
      if (result !== 'waiting') {
        const tmp = pairingFile + '.' + randomUUID() + '.tmp'
        try {
          await writeFile(tmp, JSON.stringify(result), { mode: 0o600, flag: 'wx' })
          await rename(tmp, pairingFile)
        } finally {
          await rm(tmp, { force: true })
        }
        return
      }
    }
    await delay(500, undefined, { signal }).catch(() => {})
  }
}
