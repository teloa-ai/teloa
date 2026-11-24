import { hash } from 'fast-sha256'
import {
  skillDirectoryLimits,
  validSkillPath,
  type LocalSkillMetadata,
  type SkillImportReceipt,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'

function selection(files: File[]) {
  if (!files.length || files.length > skillDirectoryLimits.files)
    throw Error('invalid_skill_directory')
  let total = 0
  const seen = new Set<string>()
  const entries = files.map((file) => {
    const path = file.webkitRelativePath || file.name
    if (!validSkillPath(path) || file.size > skillDirectoryLimits.fileBytes || seen.has(path))
      throw Error('invalid_skill_directory')
    seen.add(path)
    total += file.size
    return { path, file }
  })
  if (total > skillDirectoryLimits.totalBytes) throw Error('invalid_skill_directory')
  const methods = entries.filter((e) => e.path.split('/').at(-1) === 'SKILL.md')
  if (methods.length !== 1) throw Error('invalid_skill_directory')
  const method = methods[0]!
  const root = method.path.slice(0, -'SKILL.md'.length)
  if (root.split('/').length > 2 || !entries.every((e) => e.path.startsWith(root)))
    throw Error('invalid_skill_directory')
  return {
    method: method.file,
    entries: entries
      .map((e) => ({ file: e.file, path: e.path.slice(root.length) }))
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
  }
}
export async function suggestSkillMetadata(files: File[]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(
    await selection(files).method.arrayBuffer(),
  )
  if (!text.trim()) throw Error('invalid_skill_entry')
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text)
  const name = block?.[1]
    ?.split(/\r?\n/u)
    .find((line) => /^name:\s*/u.test(line))
    ?.replace(/^name:\s*/u, '')
    .trim()
    .replace(/^(["'])(.*)\1$/u, '$2')
  return name && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/u.test(name)
    ? { id: name, title: name }
    : undefined
}
export async function saveSkillDirectory(
  files: File[],
  metadata: LocalSkillMetadata,
  requestId: string,
) {
  const { entries } = selection(files)
  const inventory = []
  for (const { file, path } of entries) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength !== file.size) throw Error('skill_file_changed')
    inventory.push({
      path,
      bytes: bytes.length,
      digest: Array.from(hash(bytes), (n) => n.toString(16).padStart(2, '0')).join(''),
    })
  }
  const ticket = await teamRequest<SkillImportReceipt>('/api/skill-library/imports', 'POST', {
    requestId,
    metadata,
    files: inventory,
  })
  if (ticket.ready) return ticket
  const response = await fetch('/api/skill-library/imports/' + ticket.id + '/content', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Blob(entries.map((e) => e.file)),
  })
  if (!response.ok)
    throw new TeamRequestError(
      response.status,
      (await response.json().catch(() => ({}))).error ?? 'skill_upload_failed',
    )
  return response.json() as Promise<SkillImportReceipt>
}
