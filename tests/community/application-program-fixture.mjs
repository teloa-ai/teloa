import { createHash } from 'node:crypto'
export const preparations = '/api/team-preparations'
export const target = { mode: 'new-team', name: '样品清点' }
export const source = (resources) => ({
  kind: 'file',
  document: JSON.stringify({
    format: 'teloa.team/v1',
    source: 'program-fixtures',
    key: 'samples',
    version: '1.0.0',
    title: target.name,
    description: '清点合成样品',
    resources,
  }),
})

export function application(transport) {
  const stdio = transport === 'mcp'
  const key = stdio ? 'stock-desk' : 'count-items'
  const resource = {
    source: 'program-fixtures',
    kind: 'application',
    key,
    version: '1.0.0',
    title: stdio ? '样品查询台' : '样品计数器',
    description: '读取已登记的样品数量',
    dependencies: [],
    definition: {
      transport,
      ...(stdio ? { mcpTransport: 'stdio' } : {}),
      authentication: 'none',
      tools: stdio ? [] : [{ key: 'count', title: '清点', action: 'read' }],
      program: {
        runtime: 'node',
        package: '@sample-desk/' + key,
        version: '2.3.1',
        integrity: 'sha512-' + createHash('sha512').update(key).digest('base64'),
        bin: 'bin/' + key + '.mjs',
        args: stdio ? ['--stdio'] : ['--format', 'json'],
        dependencyLock: {
          path: 'distribution/lock.json',
          sha256: '',
        },
      },
    },
  }
  const program = resource.definition.program
  program.dependencyLock.sha256 = createHash('sha256').update(lockBytes(program)).digest('hex')
  return resource
}
export function lockDocument(program) {
  const dependency = 'sample-units'
  return {
    name: 'application-installation',
    version: '1.0.0',
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { [program.package]: program.version } },
      ['node_modules/' + program.package]: {
        version: program.version,
        integrity: program.integrity,
        resolved: 'https://registry.npmjs.org/' + program.package + '/-/sample.tgz',
        dependencies: { [dependency]: '^1.0.0' },
      },
      ['node_modules/' + dependency]: {
        version: '1.0.2',
        integrity: 'sha512-' + createHash('sha512').update(dependency).digest('base64'),
        resolved: 'https://registry.npmjs.org/sample-units/-/sample-units-1.0.2.tgz',
      },
    },
  }
}
export function lockBytes(program) {
  return Buffer.from(JSON.stringify(lockDocument(program), null, 2) + '\n')
}

export function countOperation() {
  return {
    args: ['count'],
    parameters: [
      { name: 'label', title: '样品标签', type: 'string', required: true, flag: '--label' },
      { name: 'units', title: '数量', type: 'integer', required: false, flag: '--units' },
      {
        name: 'scope',
        title: '范围',
        type: 'string',
        required: false,
        enum: ['local', 'all'],
        flag: '--scope',
      },
    ],
  }
}
