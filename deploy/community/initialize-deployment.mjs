import { randomBytes, randomUUID } from 'node:crypto'
import { chmod, chown, link, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// One installation owns these volumes. Create each value atomically, then reconstruct derived files on a retry.
async function install(path, value, uid) {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, value, { flag: 'wx', mode: 0o400 })
    await chown(temporary, uid, uid)
    try {
      await link(temporary, path)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    await chmod(path, 0o400)
    return await readFile(path, 'utf8')
  } finally {
    await rm(temporary, { force: true })
  }
}
async function password(name) {
  const key = await install(join('/bootstrap/database', name), randomBytes(32).toString('hex'), 70)
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Invalid saved database credential')
  return key
}
await password('postgres-password')
const business = await password('business-password')
const temporal = await password('temporal-password')
const url = 'postgresql://teloa_business:' + business + '@database:5432/teloa'
if ((await install('/bootstrap/platform/business-url', url, 1000)) !== url)
  throw new Error('Business database credential differs')
if ((await install('/bootstrap/temporal/password', temporal, 1000)) !== temporal)
  throw new Error('Temporal database credential differs')
