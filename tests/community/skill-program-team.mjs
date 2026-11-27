import { inventoryPackage, recordTeam } from './business-fixture.mjs'

export async function adoptSkillProgram(f, name, digest, applications = []) {
  const pack = inventoryPackage(),
    doc = JSON.parse(pack.document)
  for (const application of applications) {
    doc.resources.push({
      kind: 'application',
      source: doc.source,
      version: doc.version,
      description: application.title,
      dependencies: [],
      ...application,
    })
  }
  doc.resources.push({
    kind: 'skill',
    source: doc.source,
    key: 'reader-skill',
    version: doc.version,
    title: '文件核对',
    description: '团队固定版程序',
    dependencies: [],
    definition: { steps: ['核对选定的文件。'], program: { artifact: 'inventory-reader', digest } },
  })
  for (const [key, title] of [
    ['reader', '盘点员'],
    ['reviewer', '复核员'],
  ]) {
    doc.resources.push({
      kind: 'employee-template',
      source: doc.source,
      key,
      version: doc.version,
      title,
      description: title,
      dependencies: [],
      definition: { duties: '清点合成样本。', scope: '本人获准的样本。', needsModel: true },
    })
  }
  const team = await recordTeam(f.json, name, { ...pack, document: JSON.stringify(doc) })
  const resource = (await f.json('GET', '/api/skill-installations?q=reader-skill')).items.find(
    (r) => r.teamId === team.id,
  ).id
  const path = '/api/teams/' + team.id + '/skills/' + resource + '/program'
  const initial = await f.json('GET', path)
  const artifact = path + '/versions/' + initial.versionId + '/artifacts/' + digest
  return { team: team.id, employees: team.employees, resource, path, initial, artifact }
}
