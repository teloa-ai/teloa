import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
export const root = '/api/skill-library',
  preparations = '/api/team-preparations'
export const metadata = {
  id: 'Meter-Notes',
  title: '仪表读数方法',
  version: '1.0.0+sample.1',
  categories: ['读数'],
}
export const method = '核对零点，再读取两项仪表读数。'
export const binary = Buffer.alloc(3005, 255)
export const files = [
  ['SKILL.md', Buffer.from(method)],
  ['empty.txt', Buffer.alloc(0)],
  ['examples/count.bin', binary],
  ['examples/table.md', Buffer.from('🌱'.repeat(4000) + '记录尾数。')],
  ['notes.txt', Buffer.from('配套注释')],
]
export async function saveDirectory(f, version = metadata.version) {
  const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
  const ticket = await f.json('POST', root + '/imports', {
    requestId: randomUUID(),
    metadata: { ...metadata, version },
    files: files.map(([path, b]) => ({
      path,
      bytes: b.length,
      digest: createHash('sha256').update(b).digest('hex'),
    })),
  })
  const res = await fetch(f.base + root + '/imports/' + ticket.id + '/content', {
    method: 'PUT',
    headers: {
      cookie: login.headers.get('set-cookie').split(';')[0],
      'content-type': 'application/octet-stream',
    },
    body: Buffer.concat(files.map(([, b]) => b)),
  })
  assert.equal(res.status, 200)
  return f.json('GET', root + '/' + ticket.id)
}
export const adoption = (edition, teamId) => ({
  source: { kind: 'local-skill', id: edition.id, digest: edition.digest },
  target: { mode: 'add-resources', teamId, selected: [edition.resource] },
})
export async function adopt(f, edition, teamId) {
  const input = adoption(edition, teamId),
    preview = await f.json('POST', preparations + '/preview', input)
  const body = { ...input, requestId: randomUUID(), digest: preview.digest }
  return f.json('POST', preparations, body)
}
export async function readiness(f, teamId, resourceId) {
  return (await f.json('GET', '/api/teams/' + teamId + '/readiness')).resources.find(
    (r) => r.id === resourceId,
  )
}
export function directoryResource(team) {
  return team.resources.find((r) => r.resource.kind === 'skill' && r.resource.definition.directory)
}
