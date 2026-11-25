import { createHash } from 'node:crypto'
import { crc32, inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'
import { skillDirectoryLimits, validSkillPath } from '../teams/local-skills.ts'
import {
  programManifestFile,
  skillProgramManifest,
  validProgramFilePath,
} from '../teams/skill-program.ts'

const inflate = promisify(inflateRaw)
const utf8 = new TextDecoder('utf-8', { fatal: true })
const invalid = () => new Error('skill_program_manifest_unavailable')
type Entry = {
  name: string
  directory: boolean
  method: number
  size: number
  crc: number
  local: number
  start: number
  end: number
}

/** Enumerate regular files in the fixed archive. No entry is extracted to a host path. */
function directory(bytes: Buffer) {
  let end = bytes.length - 22
  const first = Math.max(0, end - 65535)
  while (
    end >= first &&
    (bytes.readUInt32LE(end) !== 0x06054b50 ||
      end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)
  )
    end--
  if (end < first || bytes.readUInt32LE(end + 4) !== 0) throw invalid()
  const count = bytes.readUInt16LE(end + 10)
  const central = bytes.readUInt32LE(end + 16)
  if (
    !count ||
    count > skillDirectoryLimits.files * 2 ||
    count !== bytes.readUInt16LE(end + 8) ||
    central + bytes.readUInt32LE(end + 12) !== end
  )
    throw invalid()
  let cursor = central,
    total = 0,
    files = 0
  const entries: Entry[] = []
  const names = new Set<string>()
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw invalid()
    const flags = bytes.readUInt16LE(cursor + 8),
      method = bytes.readUInt16LE(cursor + 10)
    const crc = bytes.readUInt32LE(cursor + 16),
      compressed = bytes.readUInt32LE(cursor + 20),
      size = bytes.readUInt32LE(cursor + 24)
    const nameEnd = cursor + 46 + bytes.readUInt16LE(cursor + 28)
    const next = nameEnd + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32)
    if (
      next > end ||
      bytes.readUInt16LE(cursor + 34) !== 0 ||
      flags & ~0x080e ||
      ![0, 8].includes(method)
    )
      throw invalid()
    const raw = bytes.subarray(cursor + 46, nameEnd)
    const label = utf8.decode(raw),
      isDirectory = label.endsWith('/')
    const name = (isDirectory ? label.slice(0, -1) : label).normalize('NFC')
    const mode = (bytes.readUInt32LE(cursor + 38) >>> 16) & 0xf000
    const folded = name.toLowerCase()
    if (
      !validSkillPath(name) ||
      names.has(folded) ||
      (mode && mode !== (isDirectory ? 0x4000 : 0x8000))
    )
      throw invalid()
    names.add(folded)
    if (isDirectory && size !== 0) throw invalid()
    if (!isDirectory) {
      files++
      total += size
      if (
        files > skillDirectoryLimits.files ||
        size > skillDirectoryLimits.fileBytes ||
        total > skillDirectoryLimits.totalBytes
      )
        throw invalid()
    }
    const local = bytes.readUInt32LE(cursor + 42)
    if (
      local + 30 > central ||
      bytes.readUInt32LE(local) !== 0x04034b50 ||
      flags !== bytes.readUInt16LE(local + 6) ||
      method !== bytes.readUInt16LE(local + 8)
    )
      throw invalid()
    const localNameEnd = local + 30 + bytes.readUInt16LE(local + 26)
    const start = localNameEnd + bytes.readUInt16LE(local + 28)
    if (
      start + compressed > central ||
      !raw.equals(bytes.subarray(local + 30, localNameEnd)) ||
      (method === 0 && compressed !== size)
    )
      throw invalid()
    if (
      !(flags & 8) &&
      (bytes.readUInt32LE(local + 14) !== crc ||
        bytes.readUInt32LE(local + 18) !== compressed ||
        bytes.readUInt32LE(local + 22) !== size)
    )
      throw invalid()
    entries.push({
      name,
      directory: isDirectory,
      method,
      size,
      crc,
      local,
      start,
      end: start + compressed,
    })
    cursor = next
  }
  if (cursor !== end) throw invalid()
  const ordered = entries.sort((a, b) => a.local - b.local)
  if (ordered.some((e, i) => i > 0 && ordered[i - 1]!.end > e.local)) throw invalid()
  const regular = new Set(entries.filter((e) => !e.directory).map((e) => e.name.toLowerCase()))
  for (const entry of entries) {
    const parts = entry.name.toLowerCase().split('/')
    while (parts.pop() && parts.length) if (regular.has(parts.join('/'))) throw invalid()
  }
  return entries.filter((entry) => !entry.directory)
}

export async function readSkillArchive(bytes: Buffer, digest: string) {
  if (
    bytes.length < 22 ||
    bytes.length > skillDirectoryLimits.totalBytes ||
    createHash('sha256').update(bytes).digest('hex') !== digest
  )
    throw invalid()
  const entries = directory(bytes)
  const found =
    entries.find((entry) => entry.name === programManifestFile) ??
    entries.find(
      (entry) =>
        entry.name.split('/').length === 2 && entry.name.endsWith('/' + programManifestFile),
    )
  if (!found || found.size > 64 * 1024) throw invalid()
  const root = found.name.slice(0, -programManifestFile.length)
  if (entries.some((entry) => !entry.name.startsWith(root))) throw invalid()
  const files = new Map<string, Buffer>()
  for (const entry of entries) {
    const path = entry.name.slice(root.length)
    if (!validProgramFilePath(path)) throw invalid()
    const compressed = bytes.subarray(entry.start, entry.end)
    const content =
      entry.method === 0
        ? compressed
        : await inflate(compressed, { maxOutputLength: Math.max(1, entry.size) })
    if (content.length !== entry.size || crc32(content) !== entry.crc) throw invalid()
    files.set(path, content)
  }
  if (
    !files.get('SKILL.md')?.length ||
    [...files.keys()].some((name) => name.endsWith('/SKILL.md'))
  )
    throw invalid()
  const manifest = skillProgramManifest.parse(
    JSON.parse(utf8.decode(files.get(programManifestFile)!)),
  )
  if (manifest.scripts.some((script) => !files.has(script.entry))) throw invalid()
  return { manifest, files }
}
