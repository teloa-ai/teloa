import { randomUUID } from 'node:crypto'

export async function openProjectReportTask(json, project, team, title) {
  const { taskId } = await json('POST', '/api/projects/' + project.id + '/tasks', {
    requestId: randomUUID(),
    expectedRevision: 0,
    employeeId: team.employees[0].id,
    title,
    goal: '提交定稿',
    criteria: '本人逐版验收',
  })
  const path = '/api/teams/' + team.id + '/assignments/' + taskId
  const { brief } = await json('GET', path)
  const command = (cmd) =>
    json('POST', path + '/delivery/commands', { requestId: randomUUID(), ...cmd })
  await command({ action: 'take-over' })
  return {
    taskId,
    command,
    submit: (previous, body, evidence = []) =>
      command({
        action: 'submit',
        expectedVersion: previous,
        report: { title, body, basis: { briefId: brief.id }, gaps: [], evidence },
      }),
  }
}
export const reviewReport = (r, decision) => ({
  requestId: randomUUID(),
  action: 'review',
  decision,
  reportId: r.reportId,
  version: r.version,
  reason: decision === 'accept' ? '依约验收' : '请修订正文',
})
