export function schedulePackage(expression, { source = 'calendar-fixture', maxAgeSeconds } = {}) {
  const version = '1.0.0'
  const resource = (kind, key, title, definition, dependencies = []) => ({
    source,
    version,
    kind,
    key,
    title,
    description: title,
    definition,
    dependencies,
  })
  const employee = resource('employee-template', 'editor', '编辑', {
    duties: 'Write a synthetic digest',
    scope: 'This team',
    needsModel: true,
  })
  const template = resource('task-template', 'digest', '当期简报', {
    objective: 'Prepare the scheduled edition',
    steps: ['Identify the scheduled time'],
    deliverables: ['A short digest'],
  })
  const depends = (name, r) => ({
    name,
    required: true,
    resource: { kind: r.kind, key: r.key, version, source },
  })
  const plan = resource(
    'plan',
    'daily',
    '定时简报',
    {
      trigger: 'schedule',
      schedule: expression,
      filters: [],
      employee: 'editor',
      template: 'digest',
      ...(maxAgeSeconds ? { maxAgeSeconds } : {}),
    },
    [depends('editor', employee), depends('digest', template)],
  )
  return {
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source,
      version,
      key: 'newsroom',
      title: '编辑团队',
      description: 'Synthetic recurring work with no external sources',
      resources: [employee, template, plan],
    }),
  }
}
