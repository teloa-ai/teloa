import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const hash = await derive(password, salt)
  return ['scrypt-v1', salt.toString('hex'), hash.toString('hex')].join(':')
}

export async function matches(password: string, stored: string) {
  const [algorithm, salt, expected] = stored.split(':')
  if (
    algorithm !== 'scrypt-v1' ||
    !salt ||
    !expected ||
    !/^[a-f0-9]{32}$/.test(salt) ||
    !/^[a-f0-9]{128}$/.test(expected)
  )
    return false
  return timingSafeEqual(
    await derive(password, Buffer.from(salt, 'hex')),
    Buffer.from(expected, 'hex'),
  )
}
