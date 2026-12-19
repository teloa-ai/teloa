import { posix } from 'node:path'

const fields = ['host', 'launch', 'node', 'helper', 'helperHash', 'workspace', 'mode']

function absolutePath(value, label) {
  if (
    typeof value !== 'string' ||
    !posix.isAbsolute(value) ||
    /[\0\r\n]/.test(value) ||
    value.split('/').some(part => part === '.' || part === '..')
  ) {
    throw new Error(label + ' 必须是无相对路径段的 POSIX 绝对路径。')
  }
  return posix.normalize(value).replace(/\/+$/, '')
}

function deployedPath(value, label, workspace) {
  const path = absolutePath(value, label)
  if (
    !path ||
    path === workspace ||
    path.startsWith(workspace + '/') ||
    ['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders'].some(
      root => path === root || path.startsWith(root + '/'),
    )
  ) {
    throw new Error(label + ' 必须部署在工作区和临时目录之外。')
  }
  return path
}

function digest(value, label) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error(label + ' 必须是已部署文件的小写 SHA-256。')
  }
  return value
}

function helperLaunch(input, workspace) {
  if (Object.hasOwn(input, 'node') && Object.hasOwn(input, 'launch')) {
    throw new Error('node 与 launch 不能同时提供；请明确选择一份部署坐标。')
  }
  const launch = Object.hasOwn(input, 'launch') ? input.launch : { kind: 'node-script', node: input.node }
  if (!launch || typeof launch !== 'object' || Array.isArray(launch)) {
    throw new Error('launch 必须是脚本或可执行文件部署坐标。')
  }
  const allowed =
    launch.kind === 'executable'
      ? ['kind']
      : launch.kind === 'node-script'
        ? ['kind', 'node', 'bootstrapPath', 'bootstrapHash']
        : []
  if (!allowed.length || Object.keys(launch).some(key => !allowed.includes(key))) {
    throw new Error('launch 包含不支持的启动类型或字段。')
  }
  if (launch.kind === 'executable') return { kind: 'executable' }
  const node = deployedPath(launch.node, 'launch.node', workspace)
  const hasPath = Object.hasOwn(launch, 'bootstrapPath')
  const hasHash = Object.hasOwn(launch, 'bootstrapHash')
  if (hasPath !== hasHash) {
    throw new Error('bootstrapPath 与 bootstrapHash 必须成对提供。')
  }
  return {
    kind: 'node-script',
    node,
    ...(hasPath
      ? {
          bootstrapPath: deployedPath(launch.bootstrapPath, 'launch.bootstrapPath', workspace),
          bootstrapHash: digest(launch.bootstrapHash, 'launch.bootstrapHash'),
        }
      : {}),
  }
}

/** 验证 SSH 远端部署坐标并输出 Solaris 原生远端工作区描述文件（零 DSH 依赖）。 */
export function createRemoteProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('SSH 配置必须是对象。')
  }
  if (Object.keys(input).some(key => !fields.includes(key))) {
    throw new Error('SSH 配置包含不支持的字段；不能传入 Web 组合或凭据。')
  }
  if (typeof input.host !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,252}$/.test(input.host)) {
    throw new Error('host 必须是已配置的 OpenSSH 主机别名。')
  }
  const workspace = absolutePath(input.workspace, 'workspace')
  if (!workspace) throw new Error('workspace 不能是根目录。')
  const launch = helperLaunch(input, workspace)
  const helper = deployedPath(input.helper, 'helper', workspace)
  const helperHash = digest(input.helperHash, 'helperHash')
  const mode = input.mode ?? 'workspace-write'
  if (!['read-only', 'workspace-write'].includes(mode)) {
    throw new Error('mode 只支持 read-only 或 workspace-write。')
  }

  return {
    schema: 'teloa.solaris-remote-ssh/v1',
    ssh: { host: input.host, launch, helper, helperHash, workspace },
    sandbox: {
      mode,
      workspaceRoot: workspace,
      approvalPolicy: mode === 'read-only' ? 'deny-writes' : 'always',
    },
    toolGroup: 'remote:ssh',
  }
}
