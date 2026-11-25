import { createHash } from 'node:crypto'
import { invalid, programPath, type ProgramFile } from './protocol.ts'

/** 只生成普通文件与目录；不接受 tar、符号链接、设备、宿主路径或调用者指定的属主／模式。 */
export function programArchive(input: ProgramFile[], bootstrap?: string) {
  if (!Array.isArray(input) || !input.length || input.length > 20000) throw invalid()
  const files = new Map<string, Buffer>()
  let total = 0
  for (const item of input) {
    if (
      !item ||
      Object.keys(item).some((key) => key !== 'path' && key !== 'content') ||
      !(item.content instanceof Uint8Array)
    )
      throw invalid()
    const path = programPath(item.path)
    if (files.has(path) || (total += item.content.byteLength) > 128 * 1024 * 1024) throw invalid()
    files.set(path, Buffer.from(item.content))
  }
  const directories = new Set<string>()
  for (const path of files.keys()) {
    const parts = path.split('/')
    parts.pop()
    while (parts.length) {
      const parent = parts.join('/')
      if (files.has(parent)) throw invalid()
      directories.add(parent)
      parts.pop()
    }
  }
  if (bootstrap !== undefined) files.set('.teloa-bootstrap.cjs', Buffer.from(bootstrap))
  const chunks: Buffer[] = [],
    hash = createHash('sha256')
  const add = (path: string, body: Buffer, directory = false) => {
    const header = Buffer.alloc(512),
      split = path.lastIndexOf('/')
    let name = path,
      prefix = ''
    if (Buffer.byteLength(name) > 100) {
      if (split < 0) throw invalid()
      name = path.slice(split + 1)
      prefix = path.slice(0, split)
      if (Buffer.byteLength(name) > 100 || Buffer.byteLength(prefix) > 155) throw invalid()
    }
    header.write(name, 0, 100, 'utf8')
    header.write(prefix, 345, 155, 'utf8')
    const oct = (n: number, at: number, length: number) =>
      header.write(n.toString(8).padStart(length - 1, '0') + '\0', at, length, 'ascii')
    oct(directory ? 0o555 : 0o444, 100, 8)
    oct(1000, 108, 8)
    oct(1000, 116, 8)
    oct(body.length, 124, 12)
    oct(0, 136, 12)
    header.fill(32, 148, 156)
    header[156] = directory ? 53 : 48
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    header.write(
      [...header]
        .reduce((sum, n) => sum + n, 0)
        .toString(8)
        .padStart(6, '0') + '\0 ',
      148,
      8,
      'ascii',
    )
    const padding = Buffer.alloc((512 - (body.length % 512)) % 512)
    chunks.push(header, body, padding)
    hash.update(header).update(body).update(padding)
  }
  for (const path of [...directories].sort()) add(path, Buffer.alloc(0), true)
  for (const [path, body] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    add(path, body)
  chunks.push(Buffer.alloc(1024))
  hash.update(chunks.at(-1)!)
  return { data: Buffer.concat(chunks), digest: hash.digest('hex') }
}
